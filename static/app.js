// ---------- Éléments de la page ----------
const statut = document.getElementById("statut");
const accueil = document.getElementById("accueil");
const zoneSalon = document.getElementById("salon");
const affichageCode = document.getElementById("code");
const etatSalon = document.getElementById("etat-salon");
const etatP2P = document.getElementById("etat-p2p");
const zoneChat = document.getElementById("chat");
const listeMessages = document.getElementById("messages");
const formMessage = document.getElementById("form-message");
const champMessage = document.getElementById("champ-message");

// STUN aide seulement à découvrir les adresses : aucune donnée ne passe par lui
const CONFIG_RTC = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

const ETATS = {
  new: "nouvelle", connecting: "en cours…", connected: "établie",
  disconnected: "interrompue", failed: "échec", closed: "fermée",
};

let pc = null;                // RTCPeerConnection
let canal = null;             // RTCDataChannel
let candidatsEnAttente = [];  // candidats reçus avant la description distante

// ---------- Signalisation (WebSocket) ----------
const protocole = location.protocol === "https:" ? "wss" : "ws";
const ws = new WebSocket(`${protocole}://${location.host}/ws`);

function envoyer(message) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function envoyerSignal(data) {
  envoyer({ type: "signal", data });
}

function afficherPairs(nombre) {
  etatSalon.textContent = nombre >= 2
    ? "✅ Les deux appareils sont connectés au salon."
    : "En attente du deuxième appareil…";
}

ws.addEventListener("open", () => { statut.textContent = "Connecté au serveur."; });
ws.addEventListener("close", () => { statut.textContent = "Connexion au serveur perdue. Rechargez la page."; });

ws.addEventListener("message", async (evenement) => {
  const message = JSON.parse(evenement.data);
  try {
    switch (message.type) {
      case "salon":
        statut.textContent = "Connecté au serveur.";
        accueil.hidden = true;
        zoneSalon.hidden = false;
        affichageCode.textContent = message.code;
        afficherPairs(message.pairs);
        break;
      case "pair-arrive":           // je suis déjà là : je lance la connexion
        afficherPairs(message.pairs);
        await demarrerConnexion();
        break;
      case "pair-parti":
        afficherPairs(message.pairs);
        fermerConnexion();
        break;
      case "signal":
        await traiterSignal(message.data);
        break;
      case "erreur":
        statut.textContent = message.message;
        break;
    }
  } catch (erreur) {
    console.error(erreur);
    statut.textContent = `Erreur : ${erreur.message}`;
  }
});

// ---------- WebRTC ----------
function creerConnexion() {
  pc = new RTCPeerConnection(CONFIG_RTC);

  pc.addEventListener("icecandidate", (e) => {
    if (e.candidate) {
      envoyerSignal({ type: "candidat", candidat: e.candidate.toJSON() });
    }
  });

  pc.addEventListener("connectionstatechange", async () => {
    let texte = `Connexion directe : ${ETATS[pc.connectionState] ?? pc.connectionState}`;
    if (pc.connectionState === "connected") {
      texte += ` (${await typeDeConnexion()})`;
    }
    etatP2P.textContent = texte;
  });

  // Côté de l'appareil qui arrive : le canal est créé par l'autre
  pc.addEventListener("datachannel", (e) => brancherCanal(e.channel));
}

async function demarrerConnexion() {
  fermerConnexion();
  creerConnexion();
  brancherCanal(pc.createDataChannel("partage"));
  const offre = await pc.createOffer();
  await pc.setLocalDescription(offre);
  envoyerSignal({ type: "offre", sdp: pc.localDescription.toJSON() });
}

async function traiterSignal(data) {
  if (data.type === "offre") {
    fermerConnexion();
    creerConnexion();
    await pc.setRemoteDescription(data.sdp);
    await ajouterCandidatsEnAttente();
    const reponse = await pc.createAnswer();
    await pc.setLocalDescription(reponse);
    envoyerSignal({ type: "reponse", sdp: pc.localDescription.toJSON() });
  } else if (data.type === "reponse" && pc) {
    await pc.setRemoteDescription(data.sdp);
    await ajouterCandidatsEnAttente();
  } else if (data.type === "candidat") {
    // Un candidat peut arriver avant la description distante : on le garde de côté
    if (pc && pc.remoteDescription) {
      await pc.addIceCandidate(data.candidat);
    } else {
      candidatsEnAttente.push(data.candidat);
    }
  }
}

async function ajouterCandidatsEnAttente() {
  const candidats = candidatsEnAttente;
  candidatsEnAttente = [];
  for (const candidat of candidats) {
    await pc.addIceCandidate(candidat);
  }
}

function brancherCanal(nouveauCanal) {
  canal = nouveauCanal;
  canal.addEventListener("open", () => {
    zoneChat.hidden = false;
    champMessage.disabled = false;
    ajouterMessage("Connexion directe établie : les messages ne passent plus par le serveur.", "systeme");
  });
  canal.addEventListener("close", () => {
    champMessage.disabled = true;
    ajouterMessage("Connexion directe fermée.", "systeme");
  });
  canal.addEventListener("message", (e) => ajouterMessage(e.data, "autre"));
}

function fermerConnexion() {
  if (canal) canal.close();
  if (pc) pc.close();
  canal = null;
  pc = null;
  candidatsEnAttente = [];
  champMessage.disabled = true;
  etatP2P.textContent = "Pas de connexion directe.";
}

// Quel chemin WebRTC a-t-il choisi ? (host = adresse locale, srflx = découverte par STUN)
async function typeDeConnexion() {
  const stats = await pc.getStats();
  let paire = null;
  stats.forEach((r) => {
    if (r.type === "transport" && r.selectedCandidatePairId) paire = stats.get(r.selectedCandidatePairId);
  });
  if (!paire) {
    stats.forEach((r) => {
      if (r.type === "candidate-pair" && (r.selected || r.nominated) && r.state === "succeeded") paire = r;
    });
  }
  if (!paire) return "chemin inconnu";
  const local = stats.get(paire.localCandidateId);
  const distant = stats.get(paire.remoteCandidateId);
  return `${local.candidateType} ↔ ${distant.candidateType}, ${local.protocol}`;
}

// ---------- Discussion ----------
function ajouterMessage(texte, auteur) {
  const li = document.createElement("li");
  li.className = auteur;
  if (auteur !== "systeme") {
    const nom = document.createElement("span");
    nom.className = "auteur";
    nom.textContent = auteur === "moi" ? "Moi" : "Autre appareil";
    li.append(nom);
  }
  li.append(texte);              // texte brut : jamais interprété comme du HTML
  listeMessages.append(li);
  listeMessages.scrollTop = listeMessages.scrollHeight;
}

formMessage.addEventListener("submit", (e) => {
  e.preventDefault();
  const texte = champMessage.value.trim();
  if (!texte || !canal || canal.readyState !== "open") return;
  canal.send(texte);
  ajouterMessage(texte, "moi");
  champMessage.value = "";
});

// ---------- Accueil ----------
document.getElementById("btn-creer").addEventListener("click", () => envoyer({ type: "creer" }));

document.getElementById("form-rejoindre").addEventListener("submit", (e) => {
  e.preventDefault();
  envoyer({ type: "rejoindre", code: document.getElementById("champ-code").value.trim() });
});