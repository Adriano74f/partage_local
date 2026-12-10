import json

import pytest

from serveur import DUREE_BLOCAGE, ESSAIS, MAX_ESSAIS_RATES, creer_app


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


async def essayer_codes_faux(ws, nombre):
    for _ in range(nombre):
        await ws.send_json({"type": "rejoindre", "code": "000000"})
        await recevoir(ws)


async def test_essais_restants_diminuent(client):
    ws = await client.ws_connect("/ws")
    await ws.send_json({"type": "rejoindre", "code": "000000"})
    assert (await recevoir(ws))["essais_restants"] == MAX_ESSAIS_RATES - 1
    await ws.send_json({"type": "rejoindre", "code": "000000"})
    assert (await recevoir(ws))["essais_restants"] == MAX_ESSAIS_RATES - 2


async def test_bon_code_accepte_avant_la_limite(client):
    _, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await essayer_codes_faux(b, MAX_ESSAIS_RATES - 1)
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    assert (await recevoir(b))["type"] == "salon"


async def test_trop_de_codes_faux_bloque_meme_le_bon_code(client):
    _, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await essayer_codes_faux(b, MAX_ESSAIS_RATES)
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    reponse = await recevoir(b)
    assert reponse["type"] == "erreur"
    assert reponse["bloque"] is True
    assert "Trop de codes incorrects" in reponse["message"]


async def test_blocage_survit_a_une_reconnexion(client):
    a = await client.ws_connect("/ws")
    await essayer_codes_faux(a, MAX_ESSAIS_RATES)
    await a.close()
    b = await client.ws_connect("/ws")               # même adresse IP, nouvelle connexion
    await b.send_json({"type": "rejoindre", "code": "000000"})
    assert (await recevoir(b)).get("bloque") is True


async def test_blocage_expire_apres_le_delai(client):
    _, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await essayer_codes_faux(b, MAX_ESSAIS_RATES)
    # On vieillit les essais enregistrés au lieu d'attendre réellement une minute
    essais = client.server.app[ESSAIS]
    for ip in essais:
        essais[ip] = [t - DUREE_BLOCAGE - 1 for t in essais[ip]]
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    assert (await recevoir(b))["type"] == "salon"


async def test_salon_complet_ne_compte_pas_comme_essai_rate(client):
    _, msg = await creer_salon(client)
    b = await client.ws_connect("/ws")
    await b.send_json({"type": "rejoindre", "code": msg["code"]})
    await recevoir(b)
    c = await client.ws_connect("/ws")
    await c.send_json({"type": "rejoindre", "code": msg["code"]})
    await recevoir(c)
    assert client.server.app[ESSAIS] == {}
