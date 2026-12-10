# Partage local

Application web qui permet à deux appareils **du même réseau local** (PC, Android, iPhone) de s'échanger des fichiers **directement, de navigateur à navigateur**, sans installation et sans que les fichiers passent par un serveur ou par Internet.

> Projet PPE — Bachelor 3, blocs de compétences réseaux et développement.

![Interface](docs/captures/interface.png)

## Fonctionnalités

- **Salons** protégés par un code à 6 chiffres (2 appareils maximum).
- **QR code** : le téléphone scanne le code affiché sur le PC et rejoint le salon automatiquement.
- **Connexion pair-à-pair WebRTC** : les données passent directement d'un appareil à l'autre, chiffrées par DTLS.
- **Transfert de fichiers** de toute taille raisonnable, découpés en morceaux de 16 Kio, avec barre de progression, débit et accusé de réception.
- **Plusieurs fichiers** à la suite et **glisser-déposer**.
- **Messages texte** entre les deux appareils.
- **10 tests automatiques** du serveur (`pytest`).

## Fonctionnement

Le serveur Python ne sert **qu'à la mise en relation** (la signalisation). Les fichiers ne passent **jamais** par lui.

```mermaid
sequenceDiagram
    participant A as Navigateur A (PC)
    participant S as Serveur Python (signalisation)
    participant B as Navigateur B (téléphone)
    A->>S: Créer un salon
    S-->>A: Code du salon + QR code
    B->>S: Rejoindre le salon (scan du QR code)
    S-->>A: Un appareil est arrivé
    A->>S: Offre SDP
    S->>B: Offre SDP
    B->>S: Réponse SDP
    S->>A: Réponse SDP
    A-->>B: Candidats ICE (relayés par le serveur)
    A->>B: Connexion directe (DataChannel chiffré DTLS)
    A->>B: Fichier découpé en morceaux de 16 Kio
```

1. Le premier appareil crée un salon ; le serveur lui attribue un code aléatoire.
2. Le second appareil rejoint le salon (code ou QR code).
3. Les navigateurs échangent par le serveur leur **offre** et leur **réponse SDP**, puis leurs **candidats ICE** (les chemins réseau possibles).
4. WebRTC établit une **connexion directe** et ouvre un **DataChannel** (SCTP sur DTLS sur UDP).
5. Les fichiers sont envoyés par ce canal, avec un **contrôle du débit** (`bufferedAmount`) pour ne pas saturer la mémoire.

## Prérequis

- Python 3.11 ou plus récent
- Deux appareils sur le **même réseau** (Wi-Fi de la maison ou partage de connexion d'un téléphone)
- Un navigateur récent (Chrome, Edge, Firefox, Safari, Samsung Internet)

## Installation

```powershell
git clone https://github.com/TON_PSEUDO/partage-local.git
cd partage-local
python -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
```

## Utilisation

Double-cliquez sur `lancer.bat`, ou :

```powershell
.venv\Scripts\activate
python serveur.py
```

Le terminal affiche deux adresses :

```
Sur ce PC        : http://localhost:8080
Sur le téléphone : http://192.168.1.23:8080
```

1. Sur le PC, ouvrez `http://localhost:8080` et cliquez sur **Créer un salon**.
2. Sur le téléphone, **scannez le QR code** (ou ouvrez l'adresse affichée et tapez le code).
3. Une fois « Connexion directe : établie » affiché, envoyez vos fichiers avec le bouton ou par glisser-déposer.

### Accès depuis le téléphone : réglages réseau

- **Pare-feu Windows** : autoriser le port 8080 en entrée, de préférence uniquement sur les réseaux privés (PowerShell administrateur) :
  ```powershell
  New-NetFirewallRule -DisplayName "Partage local 8080" -Direction Inbound -Protocol TCP -LocalPort 8080 -Action Allow -Profile Private
  ```
  et mettre le Wi-Fi de la maison en profil **Privé**.
- **Wi-Fi publics** (école, gare, hôtel) : ils activent souvent l'**isolation des clients**, qui empêche les appareils de communiquer entre eux. Utilisez alors le **partage de connexion** du téléphone.

## Structure du projet

```
partage-local/
├── serveur.py           # serveur aiohttp : page web, signalisation WebSocket, QR code
├── static/
│   ├── index.html       # interface
│   ├── style.css
│   └── app.js           # WebSocket, WebRTC, envoi et réception des fichiers
├── tests/
│   └── test_serveur.py  # 10 tests automatiques du serveur
├── docs/captures/       # captures d'écran
├── lancer.bat           # lancement par double-clic
├── pytest.ini
└── requirements.txt
```

## Tests

```powershell
python -m pytest -v
```

Les tests vérifient le serveur sans navigateur : page d'accueil, création et adhésion aux salons, limite de 2 appareils, relais de la signalisation, déconnexion, message malformé ignoré, QR code et refus d'un code invalide.

## Sécurité

| Point | Mesure |
|---|---|
| Confidentialité des fichiers | DataChannel **chiffré par DTLS** (obligatoire en WebRTC) ; le serveur ne voit que la signalisation |
| Accès aux salons | Code aléatoire tiré avec `secrets` (générateur cryptographique), 2 appareils maximum |
| Entrées du serveur | Messages non JSON ignorés ; route `/qr` limitée à un code de 6 chiffres |
| Affichage | Messages et noms de fichiers affichés comme texte brut (protection XSS) |
| Fichiers reçus | Type neutre `application/octet-stream` : proposés au téléchargement, jamais ouverts par la page ; envoi rejeté s'il dépasse la taille annoncée |

## Limites connues

- Fonctionne uniquement sur un **même réseau local** (pas de serveur TURN pour traverser Internet).
- Le destinataire garde le fichier **en mémoire** jusqu'à la fin : adapté jusqu'à quelques centaines de Mo, pas à plusieurs Go.
- Pas de reprise d'un transfert interrompu.
- Pas d'authentification forte : une personne du même réseau qui devinerait le code pourrait rejoindre un salon vide.
- Page servie en HTTP (pas de HTTPS sur le réseau local).

## Pistes d'amélioration

- Vérification d'un code affiché sur les deux appareils avant le transfert (protection contre un intrus).
- Écriture du fichier reçu directement sur le disque (File System Access API) pour les très gros fichiers.
- Reprise des transferts interrompus.
- HTTPS local et installation en application (PWA).
- Salons à plus de deux appareils.
