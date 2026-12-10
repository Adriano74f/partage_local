// ---------- Éléments de la page ----------
const statut = document.getElementById("statut");
const accueil = document.getElementById("accueil");
const zoneSalon = document.getElementById("salon");
const affichageCode = document.getElementById("code");
const zoneQr = document.getElementById("zone-qr");
const imageQr = document.getElementById("image-qr");
const affichageAdresse = document.getElementById("adresse");
const etatSalon = document.getElementById("etat-salon");
const etatP2P = document.getElementById("etat-p2p");
const zoneChat = document.getElementById("chat");
const listeMessages = document.getElementById("messages");
const formMessage = document.getElementById("form-message");
const champMessage = document.getElementById("champ-message");
const zoneFichier = document.getElementById("zone-fichier");
const boutonFichier = document.getElementById("btn-fichier");
const choixFichier = document.getElementById("choix-fichier");
const listeTransferts = document.getElementById("transferts");

// STUN aide seulement à découvrir les adresses : aucune donnée ne passe par lui
const CONFIG_RTC = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

const ETATS = {
  new: "nouvelle", connecting: "en cours…", connected: "établie",
  disconnected: "interrompue", failed: "échec", closed: "fermée",
};

const TAILLE_MORCEAU = 16 * 1024;     // 16 Kio : taille sûre pour tous les navigateurs
const TAMPON_MAX = 4 * 1024 * 1024;   // au-delà de 4 Mio en attente d'envoi, on patiente
const TAMPON_BAS = 1024 * 1024;       // on reprend quand l'attente redescend sous 1 Mio

let pc = null;                // RTCPeerConnection
let canal = null;             // RTCDataChannel
let candidatsEnAttente = [];  // candidats reçus avant la description distante
let envoiEnCours = false;
let reception = null;         // fichier en cours de réception
const envois = new Map();     // id -> affichage des fichiers envoyés (pour l'accusé de réception)
const fileEnvoi = [];         // fichiers en attente d'envoi : { fichier, ui }

// Lien du QR code : http://IP:8080/?salon=123456
const salonDansLien = new URLSearchParams(location.search).get("salon");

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
  zoneQr.hidden = nombre >= 2;      // le QR code ne sert plus une fois l'autre appareil arrivé
}

ws.addEventListener("open", () => {
  statut.textContent = "Connecté au serveur.";
  if (salonDansLien) {
    envoyer({ type: "rejoindre", code: salonDansLien });
    history.replaceState(null, "", location.pathname);   // un rechargement ne rejoindra pas un salon fermé
  }
});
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
        imageQr.src = `/qr?salon=${encodeURIComponent(message.code)}`;
        affichageAdresse.textContent = message.adresse;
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
  canal.binaryType = "arraybuffer";           // les morceaux de fichier arrivent en binaire
  canal.bufferedAmountLowThreshold = TAMPON_BAS;

  canal.addEventListener("open", () => {
    zoneChat.hidden = false;
    champMessage.disabled = false;
    boutonFichier.disabled = false;
    ajouterMessage("Connexion directe établie : les messages ne passent plus par le serveur.", "systeme");
  });
  canal.addEventListener("close", () => {
    champMessage.disabled = true;
    boutonFichier.disabled = true;
    if (reception) {
      reception.ui.texte.textContent = "❌ Réception interrompue : connexion fermée.";
      reception = null;
    }
    for (const { ui } of fileEnvoi) {
      ui.texte.textContent = "❌ Annulé : connexion fermée.";
    }
    fileEnvoi.length = 0;
    ajouterMessage("Connexion directe fermée.", "systeme");
  });
  canal.addEventListener("message", (e) => {
    if (typeof e.data === "string") {
      traiterControle(e.data);      // JSON : texte, début ou fin de fichier, accusé
    } else {
      recevoirMorceau(e.data);      // binaire : un morceau du fichier en cours
    }
  });
}

function fermerConnexion() {
  if (canal) canal.close();
  if (pc) pc.close();
  canal = null;
  pc = null;
  candidatsEnAttente = [];
  champMessage.disabled = true;
  boutonFichier.disabled = true;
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

// ---------- Messages de contrôle (JSON) ----------
function traiterControle(texte) {
  let msg;
  try {
    msg = JSON.parse(texte);
  } catch {
    return;                         // message malformé : ignoré
  }
  if (msg.type === "texte" && typeof msg.contenu === "string") {
    ajouterMessage(msg.contenu, "autre");
  } else if (msg.type === "debut-fichier") {
    commencerReception(msg);
  } else if (msg.type === "fin-fichier") {
    terminerReception(msg);
  } else if (msg.type === "fichier-recu") {
    confirmerEnvoi(msg);
  }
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
  canal.send(JSON.stringify({ type: "texte", contenu: texte }));
  ajouterMessage(texte, "moi");
  champMessage.value = "";
});

// ---------- Transfert de fichiers : affichage ----------
function formatTaille(octets) {
  const unites = ["o", "Ko", "Mo", "Go"];
  let valeur = octets;
  let i = 0;
  while (valeur >= 1024 && i < unites.length - 1) {
    valeur /= 1024;
    i++;
  }
  return `${valeur.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ${unites[i]}`;
}

function creerLigneTransfert(sens, nom, taille) {
  const li = document.createElement("li");
  const titre = document.createElement("p");
  titre.className = "nom-fichier";
  titre.textContent = `${sens === "envoi" ? "⬆ Envoi" : "⬇ Réception"} : ${nom} (${formatTaille(taille)})`;
  const barre = document.createElement("progress");
  barre.max = taille || 1;
  barre.value = 0;
  const texte = document.createElement("p");
  texte.className = "infos-transfert";
  texte.textContent = "0 %";
  li.append(titre, barre, texte);
  listeTransferts.prepend(li);
  return { li, barre, texte, derniereMaj: 0 };
}

function majProgression(ui, fait, total, debut, forcer = false) {
  const maintenant = performance.now();
  if (!forcer && maintenant - ui.derniereMaj < 100) return;   // 10 mises à jour par seconde maximum
  ui.derniereMaj = maintenant;
  const secondes = (maintenant - debut) / 1000;
  const debit = secondes > 0 ? fait / secondes : 0;
  const pourcent = total ? Math.floor((100 * fait) / total) : 100;
  ui.barre.value = total ? fait : 1;
  ui.texte.textContent =
    `${pourcent} % · ${formatTaille(fait)} / ${formatTaille(total)} · ${formatTaille(debit)}/s`;
}

// ---------- Transfert de fichiers : file d'attente ----------
function ajouterFichiers(fichiers) {
  for (const fichier of fichiers) {
    const ui = creerLigneTransfert("envoi", fichier.name, fichier.size);
    ui.texte.textContent = "En attente…";
    fileEnvoi.push({ fichier, ui });
  }
  traiterFile();
}

async function traiterFile() {
  if (envoiEnCours) return;         // la boucle déjà lancée prendra les nouveaux fichiers
  while (fileEnvoi.length > 0 && canal && canal.readyState === "open") {
    const { fichier, ui } = fileEnvoi.shift();
    await envoyerFichier(fichier, ui);
  }
}

// ---------- Transfert de fichiers : envoi ----------
function attendreTampon(c) {
  // Contrôle du débit : si trop de données attendent d'être envoyées, on patiente
  if (c.bufferedAmount <= TAMPON_MAX) return Promise.resolve();
  return new Promise((resolve) => {
    const reprendre = () => {
      c.removeEventListener("bufferedamountlow", reprendre);
      c.removeEventListener("close", reprendre);
      resolve();
    };
    c.addEventListener("bufferedamountlow", reprendre);
    c.addEventListener("close", reprendre);
  });
}

async function envoyerFichier(fichier, ui) {
  const c = canal;
  if (!c || c.readyState !== "open") return;
  envoiEnCours = true;

  const id = `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;
  envois.set(id, ui);
  const debut = performance.now();
  let envoye = 0;

  try {
    c.send(JSON.stringify({ type: "debut-fichier", id, nom: fichier.name, taille: fichier.size }));
    while (envoye < fichier.size) {
      const morceau = await fichier.slice(envoye, envoye + TAILLE_MORCEAU).arrayBuffer();
      await attendreTampon(c);
      if (c.readyState !== "open") throw new Error("connexion fermée pendant l'envoi");
      c.send(morceau);
      envoye += morceau.byteLength;
      majProgression(ui, envoye, fichier.size, debut);
    }
    c.send(JSON.stringify({ type: "fin-fichier", id }));
    majProgression(ui, envoye, fichier.size, debut, true);
    ui.texte.textContent += " · envoyé, en attente de confirmation…";
  } catch (erreur) {
    ui.texte.textContent = `❌ Échec de l'envoi : ${erreur.message}`;
    envois.delete(id);
  } finally {
    envoiEnCours = false;
  }
}

function confirmerEnvoi(msg) {
  const ui = envois.get(msg.id);
  if (!ui) return;
  envois.delete(msg.id);
  ui.texte.textContent = ui.texte.textContent.replace(
    " · envoyé, en attente de confirmation…",
    ` · ✅ reçu par l'autre appareil (${formatTaille(msg.taille)})`,
  );
}

boutonFichier.addEventListener("click", () => choixFichier.click());

choixFichier.addEventListener("change", () => {
  const fichiers = [...choixFichier.files];   // copie avant de vider le champ
  choixFichier.value = "";                    // permet de renvoyer les mêmes fichiers ensuite
  ajouterFichiers(fichiers);
});

// ---------- Glisser-déposer ----------
["dragenter", "dragover"].forEach((nom) => {
  zoneFichier.addEventListener(nom, (e) => {
    e.preventDefault();
    if (!boutonFichier.disabled) zoneFichier.classList.add("survol");
  });
});
["dragleave", "drop"].forEach((nom) => {
  zoneFichier.addEventListener(nom, () => zoneFichier.classList.remove("survol"));
});
zoneFichier.addEventListener("drop", (e) => {
  e.preventDefault();
  if (!boutonFichier.disabled) ajouterFichiers([...e.dataTransfer.files]);
});
// Un fichier lâché à côté de la zone ne doit pas remplacer la page
window.addEventListener("dragover", (e) => e.preventDefault());
window.addEventListener("drop", (e) => e.preventDefault());

// ---------- Transfert de fichiers : réception ----------
function commencerReception(msg) {
  if (typeof msg.nom !== "string" || !Number.isSafeInteger(msg.taille) || msg.taille < 0) return;
  reception = {
    id: msg.id,
    nom: msg.nom,
    taille: msg.taille,
    morceaux: [],
    recu: 0,
    debut: performance.now(),
    ui: creerLigneTransfert("reception", msg.nom, msg.taille),
  };
}

function recevoirMorceau(donnees) {
  if (!reception) return;
  reception.morceaux.push(donnees);
  reception.recu += donnees.byteLength;
  if (reception.recu > reception.taille) {
    reception.ui.texte.textContent = "❌ Fichier rejeté : plus de données que la taille annoncée.";
    reception = null;
    return;
  }
  majProgression(reception.ui, reception.recu, reception.taille, reception.debut);
}

function terminerReception(msg) {
  if (!reception || msg.id !== reception.id) return;
  const r = reception;
  reception = null;
  majProgression(r.ui, r.recu, r.taille, r.debut, true);

  if (r.recu !== r.taille) {
    r.ui.texte.textContent += ` · ❌ incomplet (${formatTaille(r.recu)} reçus)`;
    return;
  }

  // Type neutre : le fichier est toujours téléchargé, jamais ouvert ou exécuté par la page
  const blob = new Blob(r.morceaux, { type: "application/octet-stream" });
  const lien = document.createElement("a");
  lien.href = URL.createObjectURL(blob);
  lien.download = r.nom;
  lien.textContent = "⬇ Télécharger le fichier";
  r.ui.li.append(lien);
  r.ui.texte.textContent += " · ✅ reçu complet";

  canal.send(JSON.stringify({ type: "fichier-recu", id: r.id, taille: r.recu }));
}

// ---------- Accueil ----------
document.getElementById("btn-creer").addEventListener("click", () => envoyer({ type: "creer" }));

document.getElementById("form-rejoindre").addEventListener("submit", (e) => {
  e.preventDefault();
  envoyer({ type: "rejoindre", code: document.getElementById("champ-code").value.trim() });
});