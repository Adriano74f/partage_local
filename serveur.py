import io
import json
import math
import secrets
import socket
import time
from pathlib import Path

import qrcode
import qrcode.image.svg
from aiohttp import WSMsgType, web

DOSSIER_STATIC = Path(__file__).parent / "static"
PORT = 8080
TAILLE_MAX_SALON = 2
MAX_ESSAIS_RATES = 5      # codes faux autorisés par adresse IP...
DUREE_BLOCAGE = 60        # ... sur une fenêtre glissante de 60 secondes
SALONS = web.AppKey("salons", dict)
ESSAIS = web.AppKey("essais", dict)     # adresse IP -> instants des codes faux récents


def ip_locale():
    """Adresse IP du PC sur le réseau local (aucun paquet n'est réellement envoyé)."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


def adresse_salon(code):
    """Lien qui ouvre la page et rejoint directement le salon."""
    return f"http://{ip_locale()}:{PORT}/?salon={code}"


def qr_svg(texte):
    """QR code au format SVG (aucune bibliothèque d'images nécessaire)."""
    image = qrcode.make(texte, image_factory=qrcode.image.svg.SvgPathImage, box_size=10)
    tampon = io.BytesIO()
    image.save(tampon)
    return tampon.getvalue()


def nouveau_code(salons):
    """Code de salon à 6 chiffres, tiré par un générateur cryptographique."""
    while True:
        code = "".join(secrets.choice("0123456789") for _ in range(6))
        if code not in salons:
            return code


def secondes_de_blocage(essais, ip, maintenant):
    """Secondes à attendre avant de pouvoir retenter un code (0 si l'adresse n'est pas bloquée).

    Protection contre la force brute : sans limite, un script pourrait essayer
    les 1 000 000 codes possibles en quelques minutes. On compte les codes faux
    par adresse IP (et non par connexion, sinon il suffirait de se reconnecter).
    """
    recents = [t for t in essais.get(ip, []) if maintenant - t < DUREE_BLOCAGE]
    if recents:
        essais[ip] = recents
    else:
        essais.pop(ip, None)                  # on ne garde pas les adresses inactives
    if len(recents) < MAX_ESSAIS_RATES:
        return 0
    return max(1, math.ceil(DUREE_BLOCAGE - (maintenant - recents[0])))


async def envoyer(ws, message):
    if not ws.closed:
        await ws.send_str(json.dumps(message))


async def prevenir_les_autres(salon, expediteur, message):
    for ws in salon:
        if ws is not expediteur:
            await envoyer(ws, message)


async def page_accueil(request):
    return web.FileResponse(DOSSIER_STATIC / "index.html")


async def qr_code(request):
    code = request.query.get("salon", "")
    if not (len(code) == 6 and code.isdigit()):
        raise web.HTTPBadRequest(text="Code de salon invalide")
    return web.Response(body=qr_svg(adresse_salon(code)), content_type="image/svg+xml")


async def signalisation(request):
    salons = request.app[SALONS]
    essais = request.app[ESSAIS]
    ip = request.remote or "inconnue"
    ws = web.WebSocketResponse(heartbeat=20)
    await ws.prepare(request)
    code_actuel = None

    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                continue
            try:
                data = json.loads(msg.data)
            except json.JSONDecodeError:
                continue                      # message malformé : ignoré
            if not isinstance(data, dict):
                continue
            type_msg = data.get("type")

            if type_msg == "creer" and code_actuel is None:
                code_actuel = nouveau_code(salons)
                salons[code_actuel] = {ws}
                await envoyer(ws, {"type": "salon", "code": code_actuel, "pairs": 1,
                                   "adresse": adresse_salon(code_actuel)})

            elif type_msg == "rejoindre" and code_actuel is None:
                attente = secondes_de_blocage(essais, ip, time.monotonic())
                if attente:
                    await envoyer(ws, {"type": "erreur", "bloque": True,
                                       "message": f"Trop de codes incorrects. Réessayez dans {attente} s."})
                    continue
                code = str(data.get("code", "")).strip()
                salon = salons.get(code)
                if salon is None:
                    essais.setdefault(ip, []).append(time.monotonic())
                    restants = MAX_ESSAIS_RATES - len(essais[ip])
                    await envoyer(ws, {"type": "erreur", "message": "Ce salon n'existe pas.",
                                       "essais_restants": restants})
                elif len(salon) >= TAILLE_MAX_SALON:
                    await envoyer(ws, {"type": "erreur", "message": "Ce salon est complet."})
                else:
                    salon.add(ws)
                    code_actuel = code
                    await envoyer(ws, {"type": "salon", "code": code, "pairs": len(salon),
                                       "adresse": adresse_salon(code)})
                    await prevenir_les_autres(salon, ws, {"type": "pair-arrive", "pairs": len(salon)})

            elif type_msg == "signal" and code_actuel in salons:
                # Offre, réponse ou candidat ICE : transmis tel quel à l'autre appareil
                contenu = data.get("data")
                if isinstance(contenu, dict):
                    print(f"[salon {code_actuel}] relais : {contenu.get('type')}")
                    await prevenir_les_autres(salons[code_actuel], ws, {"type": "signal", "data": contenu})
    finally:
        # Déconnexion : on quitte le salon et on prévient l'autre appareil
        if code_actuel in salons:
            salon = salons[code_actuel]
            salon.discard(ws)
            if salon:
                await prevenir_les_autres(salon, ws, {"type": "pair-parti", "pairs": len(salon)})
            else:
                del salons[code_actuel]
    return ws


def creer_app():
    app = web.Application()
    app[SALONS] = {}
    app[ESSAIS] = {}
    app.router.add_get("/", page_accueil)
    app.router.add_get("/ws", signalisation)
    app.router.add_get("/qr", qr_code)
    app.router.add_static("/static", DOSSIER_STATIC)
    return app


if __name__ == "__main__":
    print(f"Sur ce PC        : http://localhost:{PORT}")
    print(f"Sur le téléphone : http://{ip_locale()}:{PORT}")
    web.run_app(creer_app(), host="0.0.0.0", port=PORT, print=None)