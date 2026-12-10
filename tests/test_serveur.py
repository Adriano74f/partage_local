import json

import pytest

from serveur import creer_app


@pytest.fixture
async def client(aiohttp_client):
    return await aiohttp_client(creer_app())


async def recevoir(ws):
    message = await ws.receive(timeout=2)
    return json.loads(message.data)


async def creer_salon(client):
    ws = await client.ws_connect("/ws")
    await ws.send_json({"type": "creer"})
    return ws, await recevoir(ws)


async def test_page_accueil(client):
    reponse = await client.get("/")
    assert reponse.status == 200
    assert "Partage local" in await reponse.text()


async def test_creer_salon(client):
    _, msg = await creer_salon(client)
    assert msg["type"] == "salon"
    assert len(msg["code"]) == 6 and msg["code"].isdigit()
    assert msg["pairs"] == 1
    assert msg["adresse"].startswith("http://")


async def test_rejoindre_previent_le_premier(client):
    a, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    assert (await recevoir(b))["pairs"] == 2
    assert await recevoir(a) == {"type": "pair-arrive", "pairs": 2}


async def test_salon_inexistant(client):
    ws = await client.ws_connect("/ws")
    await ws.send_json({"type": "rejoindre", "code": "000000"})
    msg = await recevoir(ws)
    assert msg["type"] == "erreur"


async def test_salon_limite_a_deux(client):
    _, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    await recevoir(b)
    c = await client.ws_connect("/ws")
    await c.send_json({"type": "rejoindre", "code": msg["code"]})
    assert (await recevoir(c))["message"] == "Ce salon est complet."


async def test_signal_relaye_a_l_autre_appareil(client):
    a, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    await recevoir(b)
    await recevoir(a)                                   # pair-arrive
    offre = {"type": "offre", "sdp": {"type": "offer", "sdp": "v=0"}}
    await a.send_json({"type": "signal", "data": offre})
    assert await recevoir(b) == {"type": "signal", "data": offre}


async def test_depart_previent_l_autre(client):
    a, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    await recevoir(b)
    await recevoir(a)
    await b.close()
    assert await recevoir(a) == {"type": "pair-parti", "pairs": 1}


async def test_message_malforme_ignore(client):
    ws = await client.ws_connect("/ws")
    await ws.send_str("ceci n'est pas du JSON")
    await ws.send_json({"type": "creer"})
    assert (await recevoir(ws))["type"] == "salon"     # le serveur fonctionne toujours


async def test_qr_code(client):
    _, msg = await creer_salon(client)
    reponse = await client.get(f"/qr?salon={msg['code']}")
    assert reponse.status == 200
    assert reponse.content_type == "image/svg+xml"


async def test_qr_code_refuse_un_code_invalide(client):
    reponse = await client.get("/qr?salon=<script>")
    assert reponse.status == 400