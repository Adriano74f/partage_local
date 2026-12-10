// ---------- Éléments de la page ----------
const pastilleServeur = document.getElementById("pastille-serveur");
const texteServeur = document.getElementById("texte-serveur");
const etapes = document.querySelectorAll("#etapes li");
const alerte = document.getElementById("alerte");
const texteAlerte = document.getElementById("texte-alerte");
const boutonFermerAlerte = document.getElementById("btn-fermer-alerte");

const accueil = document.getElementById("accueil");
const boutonCreer = document.getElementById("btn-creer");
const formRejoindre = document.getElementById("form-rejoindre");
const champCode = document.getElementById("champ-code");
const boutonRejoindre = document.getElementById("btn-rejoindre");
const erreurCode = document.getElementById("erreur-code");

const zoneSalon = document.getElementById("salon");
const affichageCode = document.getElementById("code");
const pastilleP2P = document.getElementById("pastille-p2p");
const etatP2P = document.getElementById("etat-p2p");
const boutonCopier = document.getElementById("btn-copier");
const boutonQuitter = document.getElementById("btn-quitter");

const zoneAttente = document.getElementById("zone-attente");
const zoneQr = document.getElementById("zone-qr");
const imageQr = document.getElementById("image-qr");
const titreAttente = document.getElementById("titre-attente");
const consignes = document.getElementById("consignes");
const affichageAdresse = document.getElementById("adresse");
const rappelCode = document.getElementById("code-rappel");
const etatSalon = document.getElementById("etat-salon");

const zoneVerification = document.getElementById("zone-verification");
const affichageVerification = document.getElementById("code-verification");
const actionsVerif = document.getElementById("actions-verif");
const resultatVerif = document.getElementById("verif-resultat");
const boutonVerifOk = document.getElementById("btn-verif-ok");
const boutonVerifKo = document.getElementById("btn-verif-ko");

const zonePartage = document.getElementById("zone-partage");
const zoneFichier = document.getElementById("zone-fichier");
const boutonFichier = document.getElementById("btn-fichier");
const choixFichier = document.getElementById("choix-fichier");
const listeTransferts = document.getElementById("transferts");
const transfertsVide = document.getElementById("transferts-vide");
const listeMessages = document.getElementById("messages");
const formMessage = document.getElementById("form-message");
const champMessage = document.getElementById("champ-message");
const boutonEnvoyerMessage = document.getElementById("btn-envoyer-message");

// STUN aide seulement à découvrir les adresses : aucune donnée ne passe par lui.
// Sans Internet, il est injoignable mais les adresses locales suffisent sur un même réseau.
const CONFIG_RTC = { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };

// États de RTCPeerConnection -> [état de la pastille, texte affiché]
const ETATS = {
  new: ["connexion", "Connexion directe en préparation…"],
  connecting: ["connexion", "Connexion directe en cours…"],
  connected: ["connecte", "Connexion directe établie"],
  disconnected: ["attente", "Connexion directe interrompue…"],
  failed: ["erreur", "Échec de la connexion directe"],
  closed: ["ferme", "Connexion directe fermée"],
};

const TAILLE_MORCEAU = 16 * 1024;     // 16 Kio : taille sûre pour tous les navigateurs
const TAMPON_MAX = 4 * 1024 * 1024;   // au-delà de 4 Mio en attente d'envoi, on patiente
const TAMPON_BAS = 1024 * 1024;       // on reprend quand l'attente redescend sous 1 Mio

let pc = null;                // RTCPeerConnection
let canal = null;             // RTCDataChannel
let candidatsEnAttente = [];  // candidats reçus avant la description distante
let pairsDansSalon = 0;
let adresseSalon = "";
let depart = false;           // vrai quand l'utilisateur quitte volontairement le salon

let envoiEnCours = false;     // la boucle d'envoi de la file tourne déjà
let envoiActuel = null;       // transfert en cours d'envoi
let reception = null;         // transfert en cours de réception
const envois = new Map();     // id -> transferts envoyés en attente de l'accusé de réception
const fileEnvoi = [];         // transferts en attente d'envoi

// Lien du QR code : http://IP:8080/?salon=123456
const salonDansLien = new URLSearchParams(location.search).get("salon");

// ---------- Affichage : étapes, pastilles, alertes ----------
function definirEtape(numero) {
  etapes.forEach((li) => {
    const n = Number(li.dataset.etape);
    li.classList.toggle("faite", n < numero);
    if (n === numero) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
}

function definirPastille(pastille, zoneTexte, etat, texte) {
  pastille.dataset.etat = etat;
  zoneTexte.textContent = texte;
}

function afficherAlerte(texte, type = "erreur") {
  texteAlerte.textContent = texte;
  alerte.dataset.type = type;
  alerte.hidden = false;
}

function masquerAlerte() {
  alerte.hidden = true;
}

boutonFermerAlerte.addEventListener("click", masquerAlerte);

function afficherErreurCode(texte) {
  erreurCode.textContent = texte;
  erreurCode.hidden = false;
  champCode.setAttribute("aria-invalid", "true");
}

function effacerErreurCode() {
  erreurCode.hidden = true;
  champCode.removeAttribute("aria-invalid");
}

function canalOuvert() {
  return canal !== null && canal.readyState === "open";
}

// Met la vue du salon en accord avec l'état : attente de l'autre appareil, connexion, connecté
function majVueSalon() {
  const connecte = canalOuvert();
  const deuxAppareils = pairsDansSalon >= 2;

  zoneAttente.hidden = connecte;
  zoneVerification.hidden = !connecte;
  zoneQr.hidden = deuxAppareils;           // le QR code ne sert plus une fois l'autre appareil arrivé
  consignes.hidden = deuxAppareils;
  if (deuxAppareils) {
    titreAttente.textContent = "Connexion directe en cours…";
    etatSalon.textContent = "Les deux appareils sont dans le salon. Établissement de la connexion directe…";
  } else {
    titreAttente.textContent = "Associez le deuxième appareil";
    etatSalon.textContent = "En attente du deuxième appareil…";
  }

  champMessage.disabled = !connecte;
  boutonEnvoyerMessage.disabled = !connecte;
  boutonFichier.disabled = !connecte;
  zoneFichier.classList.toggle("inactive", !connecte);
  definirEtape(connecte ? 3 : 2);
}

// Message laissé par la page précédente (après « Quitter le salon »)
try {
  const info = sessionStorage.getItem("partage-info");
  if (info) {
    afficherAlerte(info, "attention");
    sessionStorage.removeItem("partage-info");
  }
} catch {
  // stockage indisponible (navigation privée stricte) : rien à afficher
}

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

ws.addEventListener("open", () => {
  definirPastille(pastilleServeur, texteServeur, "connecte", "Serveur connecté");
  boutonCreer.disabled = false;
  boutonRejoindre.disabled = false;
  if (salonDansLien) {
    champCode.value = salonDansLien.replace(/\D/g, "").slice(0, 6);
    envoyer({ type: "rejoindre", code: salonDansLien });
    history.replaceState(null, "", location.pathname);   // un rechargement ne rejoindra pas un salon fermé
  }
});

ws.addEventListener("close", () => {
  if (depart) return;
  definirPastille(pastilleServeur, texteServeur, "erreur", "Serveur déconnecté");
  boutonCreer.disabled = true;
  boutonRejoindre.disabled = true;
  afficherAlerte(canalOuvert()
    ? "Connexion au serveur perdue. La connexion directe continue ; rechargez la page pour un nouveau salon."
    : "Connexion au serveur perdue. Vérifiez que le serveur est lancé, puis rechargez la page.");
});

ws.addEventListener("message", async (evenement) => {
  let message;
  try {
    message = JSON.parse(evenement.data);
  } catch {
    return;
  }
  try {
    switch (message.type) {
      case "salon":
        masquerAlerte();
        accueil.hidden = true;
        zoneSalon.hidden = false;
        affichageCode.textContent = message.code;
        rappelCode.textContent = message.code;
        imageQr.src = `/qr?salon=${encodeURIComponent(message.code)}`;
        adresseSalon = message.adresse;
        affichageAdresse.textContent = message.adresse;
        pairsDansSalon = message.pairs;
        definirPastille(pastilleP2P, etatP2P, "attente",
          message.pairs >= 2 ? "Connexion directe en préparation…" : "En attente de l'autre appareil");
        majVueSalon();
        break;
      case "pair-arrive":           // je suis déjà là : je lance la connexion
        pairsDansSalon = message.pairs;
        majVueSalon();
        await demarrerConnexion();
        break;
      case "pair-parti":
        pairsDansSalon = message.pairs;
        fermerConnexion();
        if (!zonePartage.hidden) ajouterMessage("L'autre appareil a quitté le salon.", "systeme");
        definirPastille(pastilleP2P, etatP2P, "attente", "En attente de l'autre appareil");
        majVueSalon();
        break;
      case "signal":
        await traiterSignal(message.data);
        break;
      case "erreur":
        if (!accueil.hidden) {
          let texte = message.message;
          if (Number.isInteger(message.essais_restants) && message.essais_restants > 0) {
            texte += ` Encore ${message.essais_restants} essai${message.essais_restants > 1 ? "s" : ""}.`;
          }
          afficherErreurCode(texte);
        } else {
          afficherAlerte(message.message);
        }
        break;
    }
  } catch (erreur) {
    console.error(erreur);
    afficherAlerte(`Erreur : ${erreur.message}`);
  }
});

// ---------- WebRTC ----------
function creerConnexion() {
  pc = new RTCPeerConnection(CONFIG_RTC);
  const cettePc = pc;

  pc.addEventListener("icecandidate", (e) => {
    if (e.candidate) {
      envoyerSignal({ type: "candidat", candidat: e.candidate.toJSON() });
    }
  });

  pc.addEventListener("connectionstatechange", async () => {
    if (pc !== cettePc) return;               // ancienne connexion : on l'ignore
    const etat = cettePc.connectionState;
    const [pastille, texte] = ETATS[etat] ?? ["ferme", etat];
    definirPastille(pastilleP2P, etatP2P, pastille, texte);
    if (etat === "connected") {
      try {
        pastilleP2P.title = `Chemin réseau : ${await typeDeConnexion(cettePc)}`;
      } catch {
        // connexion refermée entre-temps : pas de détail à afficher
      }
    } else if (etat === "failed") {
      afficherAlerte("La connexion directe a échoué. Vérifiez que les deux appareils sont sur le même réseau "
        + "(les Wi-Fi publics isolent souvent les appareils : utilisez alors un partage de connexion).");
    }
  });

  // Côté de l'appareil qui arrive : le canal est créé par l'autre
  pc.addEventListener("datachannel", (e) => brancherCanal(e.channel));
}

async function demarrerConnexion() {
  fermerConnexion();
  creerConnexion();
  definirPastille(pastilleP2P, etatP2P, "connexion", "Connexion directe en cours…");
  brancherCanal(pc.createDataChannel("partage"));
  const offre = await pc.createOffer();
  await pc.setLocalDescription(offre);
  envoyerSignal({ type: "offre", sdp: pc.localDescription.toJSON() });
}

async function traiterSignal(data) {
  if (!data || typeof data !== "object") return;
  if (data.type === "offre") {
    fermerConnexion();
    creerConnexion();
    definirPastille(pastilleP2P, etatP2P, "connexion", "Connexion directe en cours…");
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

  nouveauCanal.addEventListener("open", () => {
    if (canal !== nouveauCanal) return;
    zonePartage.hidden = false;
    afficherCodeVerification();
    majVueSalon();
    ajouterMessage("Connexion directe établie : les messages ne passent plus par le serveur.", "systeme");
  });
  nouveauCanal.addEventListener("close", () => {
    // Fermeture venue de l'autre côté ou du réseau (sinon fermerConnexion a déjà tout nettoyé)
    if (canal !== nouveauCanal) return;
    canal = null;
    interrompreTransferts();
    ajouterMessage("Connexion directe fermée.", "systeme");
    majVueSalon();
  });
  nouveauCanal.addEventListener("message", (e) => {
    if (typeof e.data === "string") {
      traiterControle(e.data);      // JSON : texte, début, fin ou annulation de fichier, accusé
    } else {
      recevoirMorceau(e.data);      // binaire : un morceau du fichier en cours
    }
  });
}

function fermerConnexion() {
  const ancienCanal = canal;
  const anciennePc = pc;
  canal = null;
  pc = null;
  candidatsEnAttente = [];
  if (ancienCanal) {
    const etaitOuvert = ancienCanal.readyState === "open";
    interrompreTransferts();
    ancienCanal.close();
    if (etaitOuvert) ajouterMessage("Connexion directe fermée.", "systeme");
  }
  if (anciennePc) anciennePc.close();
  pastilleP2P.removeAttribute("title");
  majVueSalon();
}

// Quel chemin WebRTC a-t-il choisi ? (host = adresse locale, srflx = découverte par STUN)
async function typeDeConnexion(connexion) {
  const stats = await connexion.getStats();
  let paire = null;
  stats.forEach((r) => {
    if (r.type === "transport" && r.selectedCandidatePairId) paire = stats.get(r.selectedCandidatePairId);
  });
  if (!paire) {
    stats.forEach((r) => {
      if (r.type === "candidate-pair" && (r.selected || r.nominated) && r.state === "succeeded") paire = r;
    });
  }
  if (!paire) return "inconnu";
  const local = stats.get(paire.localCandidateId);
  const distant = stats.get(paire.remoteCandidateId);
  return `${local.candidateType} ↔ ${distant.candidateType}, ${local.protocol}`;
}

// ---------- Code de vérification (voir verification.js pour le principe) ----------
function afficherCodeVerification() {
  // Les deux descriptions sont forcément connues quand le canal s'ouvre
  const code = pc ? codeVerification(pc.localDescription?.sdp, pc.remoteDescription?.sdp) : null;
  affichageVerification.textContent = code ?? "Indisponible";
  zoneVerification.dataset.etat = "a-verifier";
  actionsVerif.hidden = !code;
  resultatVerif.hidden = true;
}

boutonVerifOk.addEventListener("click", () => {
  zoneVerification.dataset.etat = "verifie";
  actionsVerif.hidden = true;
  resultatVerif.hidden = false;
});

boutonVerifKo.addEventListener("click", () => {
  quitterSalon("Connexion coupée : les codes de vérification étaient différents. "
    + "Un intrus a pu s'interposer. Créez un nouveau salon, si possible sur un autre réseau.", true);
});

// ---------- Messages de contrôle (JSON) ----------
function envoyerControle(message) {
  if (canalOuvert()) canal.send(JSON.stringify(message));
}

function traiterControle(texte) {
  let msg;
  try {
    msg = JSON.parse(texte);
  } catch {
    return;                         // message malformé : ignoré
  }
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "texte" && typeof msg.contenu === "string") {
    ajouterMessage(msg.contenu, "autre");
  } else if (msg.type === "debut-fichier") {
    commencerReception(msg);
  } else if (msg.type === "fin-fichier") {
    terminerReception(msg);
  } else if (msg.type === "fichier-recu") {
    confirmerEnvoi(msg);
  } else if (msg.type === "annuler" && typeof msg.id === "string") {
    annulationRecue(msg.id);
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
  if (!texte || !canalOuvert()) return;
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

function formatDuree(secondes) {
  if (secondes < 10) return `${Math.max(0.1, secondes).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} s`;
  if (secondes < 60) return `${Math.round(secondes)} s`;
  const minutes = Math.floor(secondes / 60);
  if (minutes < 60) return `${minutes} min ${String(Math.round(secondes % 60)).padStart(2, "0")} s`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

// Catégorie du fichier d'après son extension (pour l'icône de la carte)
const CATEGORIES = {
  image: ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "heic", "heif", "avif", "tif", "tiff"],
  video: ["mp4", "mov", "avi", "mkv", "webm", "m4v", "3gp"],
  audio: ["mp3", "wav", "ogg", "flac", "m4a", "aac", "opus"],
  pdf: ["pdf"],
  archive: ["zip", "rar", "7z", "tar", "gz", "bz2", "xz"],
  texte: ["txt", "md", "doc", "docx", "odt", "rtf"],
  tableur: ["xls", "xlsx", "ods", "csv"],
  presentation: ["ppt", "pptx", "odp", "key"],
  code: ["py", "js", "html", "css", "json", "c", "cpp", "h", "java", "sh", "sql", "xml"],
};

// Aperçu limité aux formats d'image matricielle courants (le SVG est exclu par prudence)
const EXTENSIONS_APERCU = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "avif"];
const TAILLE_MAX_APERCU = 30 * 1024 * 1024;

function extensionDe(nom) {
  const point = nom.lastIndexOf(".");
  return point > 0 ? nom.slice(point + 1).toLowerCase() : "";
}

function categorieDe(extension) {
  for (const [categorie, extensions] of Object.entries(CATEGORIES)) {
    if (extensions.includes(extension)) return categorie;
  }
  return "autre";
}

function libelleEtat(t) {
  switch (t.etat) {
    case "attente": return "En attente";
    case "envoi": return "Envoi…";
    case "reception": return "Réception…";
    case "confirmation": return "Envoyé";
    case "termine": return t.sens === "envoi" ? "Reçu ✓" : "Terminé ✓";
    case "annulation": return "Annulation…";
    case "annule": return "Annulé";
    default: return "Échec";
  }
}

function creerTransfert(sens, nom, taille) {
  const extension = extensionDe(nom);
  const li = document.createElement("li");
  li.className = "transfert";
  li.dataset.sens = sens;

  const icone = document.createElement("div");
  icone.className = "icone-fichier";
  icone.dataset.categorie = categorieDe(extension);
  icone.setAttribute("aria-hidden", "true");
  icone.textContent = (extension || "fich").slice(0, 4).toUpperCase();

  const corps = document.createElement("div");
  corps.className = "transfert-corps";
  const entete = document.createElement("div");
  entete.className = "transfert-entete";
  const nomFichier = document.createElement("p");
  nomFichier.className = "transfert-nom";
  nomFichier.textContent = nom;                // texte brut : jamais interprété comme du HTML
  nomFichier.title = nom;
  const badge = document.createElement("span");
  badge.className = "badge-etat";
  entete.append(nomFichier, badge);

  const meta = document.createElement("p");
  meta.className = "transfert-meta";
  meta.textContent = `${sens === "envoi" ? "↑ Envoi" : "↓ Réception"} · ${formatTaille(taille)}`;

  const barre = document.createElement("progress");
  barre.className = "transfert-barre";
  barre.max = taille || 1;
  barre.value = 0;
  barre.setAttribute("aria-label", `Progression : ${nom}`);

  const details = document.createElement("p");
  details.className = "transfert-details";

  const actions = document.createElement("div");
  actions.className = "transfert-actions";
  const boutonAnnuler = document.createElement("button");
  boutonAnnuler.type = "button";
  boutonAnnuler.className = "btn btn-discret btn-danger btn-petit";
  boutonAnnuler.textContent = "Annuler";
  boutonAnnuler.setAttribute("aria-label", `Annuler le transfert de ${nom}`);
  actions.append(boutonAnnuler);

  corps.append(entete, meta, barre, details, actions);
  li.append(icone, corps);
  listeTransferts.prepend(li);
  transfertsVide.hidden = true;

  const t = {
    id: null, sens, nom, taille, etat: null,
    fait: 0, debut: 0, duree: 0, derniereMaj: 0,
    annule: false, annuleParAutre: false, debloquer: null,
    fichier: null, morceaux: null,
    ui: { li, icone, badge, barre, details, actions, boutonAnnuler },
  };
  boutonAnnuler.addEventListener("click", () => annulerTransfert(t));
  return t;
}

function definirEtat(t, etat, details) {
  t.etat = etat;
  t.ui.li.dataset.etat = etat;
  t.ui.badge.textContent = libelleEtat(t);
  if (details !== undefined) t.ui.details.textContent = details;
  // Le bouton « Annuler » n'existe que tant que le transfert peut encore être arrêté
  if (["attente", "envoi", "reception"].includes(etat)) {
    t.ui.boutonAnnuler.hidden = false;
  } else {
    t.ui.boutonAnnuler.remove();
  }
}

function majProgression(t, forcer = false) {
  const maintenant = performance.now();
  if (!forcer && maintenant - t.derniereMaj < 100) return;   // 10 mises à jour par seconde maximum
  t.derniereMaj = maintenant;
  const secondes = (maintenant - t.debut) / 1000;
  const debit = secondes > 0 ? t.fait / secondes : 0;
  const pourcent = t.taille ? Math.floor((100 * t.fait) / t.taille) : 100;
  t.ui.barre.value = t.taille ? t.fait : 1;
  const parties = [`${pourcent} %`, `${formatTaille(t.fait)} / ${formatTaille(t.taille)}`];
  if (debit > 0) parties.push(`${formatTaille(debit)}/s`);
  // Temps restant estimé : ce qui reste divisé par le débit moyen depuis le début
  if (debit > 0 && t.fait < t.taille && secondes >= 0.5) {
    parties.push(`reste ~${formatDuree((t.taille - t.fait) / debit)}`);
  }
  t.ui.details.textContent = parties.join(" · ");
}

function resume(t) {
  const debit = t.duree > 0 ? t.taille / t.duree : 0;
  return `${formatTaille(t.taille)} en ${formatDuree(t.duree)} · ${formatTaille(debit)}/s`;
}

// ---------- Transfert de fichiers : file d'attente ----------
function nouvelId() {
  // Identifiant de transfert (pas besoin d'aléa cryptographique : il ne protège rien)
  return `${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

function ajouterFichiers(fichiers) {
  for (const fichier of fichiers) {
    const t = creerTransfert("envoi", fichier.name, fichier.size);
    t.id = nouvelId();
    t.fichier = fichier;
    definirEtat(t, "attente", "En file d'attente…");
    fileEnvoi.push(t);
  }
  traiterFile();
}

async function traiterFile() {
  if (envoiEnCours) return;         // la boucle déjà lancée prendra les nouveaux fichiers
  envoiEnCours = true;
  try {
    while (fileEnvoi.length > 0 && canalOuvert()) {
      await envoyerFichier(fileEnvoi.shift());     // après une annulation, on passe au suivant
    }
  } finally {
    envoiEnCours = false;
  }
}

// ---------- Transfert de fichiers : envoi ----------
function attendreTampon(c, t) {
  // Contrôle du débit : si trop de données attendent d'être envoyées, on patiente
  if (c.bufferedAmount <= TAMPON_MAX) return Promise.resolve();
  return new Promise((resolve) => {
    const reprendre = () => {
      c.removeEventListener("bufferedamountlow", reprendre);
      c.removeEventListener("close", reprendre);
      t.debloquer = null;
      resolve();
    };
    c.addEventListener("bufferedamountlow", reprendre);
    c.addEventListener("close", reprendre);
    t.debloquer = reprendre;        // une annulation réveille l'envoi sans attendre le tampon
  });
}

async function envoyerFichier(t) {
  const c = canal;
  if (!c || c.readyState !== "open") return;
  envoiActuel = t;
  const fichier = t.fichier;
  t.debut = performance.now();
  definirEtat(t, "envoi", "0 %");

  try {
    c.send(JSON.stringify({ type: "debut-fichier", id: t.id, nom: fichier.name, taille: fichier.size }));
    while (t.fait < fichier.size && !t.annule) {
      const morceau = await fichier.slice(t.fait, t.fait + TAILLE_MORCEAU).arrayBuffer();
      await attendreTampon(c, t);
      if (t.annule) break;
      if (c.readyState !== "open") throw new Error("connexion fermée pendant l'envoi");
      c.send(morceau);
      t.fait += morceau.byteLength;
      majProgression(t);
    }

    if (t.annule) {
      // Le canal est ordonné : l'autre recevra ce message après les derniers morceaux déjà partis
      if (!t.annuleParAutre && c.readyState === "open") {
        c.send(JSON.stringify({ type: "annuler", id: t.id }));
      }
      definirEtat(t, "annule", t.annuleParAutre
        ? "Annulé par l'autre appareil."
        : `Vous avez annulé l'envoi (${formatTaille(t.fait)} envoyés).`);
      return;
    }

    c.send(JSON.stringify({ type: "fin-fichier", id: t.id }));
    t.duree = (performance.now() - t.debut) / 1000;
    majProgression(t, true);
    envois.set(t.id, t);
    definirEtat(t, "confirmation", `${resume(t)} · en attente de confirmation…`);
  } catch (erreur) {
    // Fichier illisible ou connexion coupée : on prévient l'autre s'il écoute encore
    if (c.readyState === "open") c.send(JSON.stringify({ type: "annuler", id: t.id }));
    definirEtat(t, "erreur", `Échec de l'envoi : ${erreur.message}`);
  } finally {
    envoiActuel = null;
    t.fichier = null;
  }
}

function confirmerEnvoi(msg) {
  const t = envois.get(msg.id);
  if (!t) return;
  envois.delete(msg.id);
  definirEtat(t, "termine", `${resume(t)} · reçu par l'autre appareil`);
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
  if (typeof msg.id !== "string" || msg.id.length > 64) return;
  if (typeof msg.nom !== "string" || !Number.isSafeInteger(msg.taille) || msg.taille < 0) return;
  if (reception) {
    reception.morceaux = null;
    definirEtat(reception, "erreur", "Réception interrompue par un nouvel envoi.");
  }
  const t = creerTransfert("reception", msg.nom, msg.taille);
  t.id = msg.id;
  t.morceaux = [];
  t.debut = performance.now();
  definirEtat(t, "reception", "0 %");
  reception = t;
}

function recevoirMorceau(donnees) {
  // Aucun fichier en cours (ou réception annulée) : le morceau est jeté
  if (!reception) return;
  const t = reception;
  t.morceaux.push(donnees);
  t.fait += donnees.byteLength;
  if (t.fait > t.taille) {
    reception = null;
    t.morceaux = null;
    definirEtat(t, "erreur", "Fichier rejeté : plus de données que la taille annoncée.");
    envoyerControle({ type: "annuler", id: t.id });     // l'expéditeur arrête d'envoyer
    return;
  }
  majProgression(t);
}

function terminerReception(msg) {
  if (!reception || msg.id !== reception.id) return;
  const t = reception;
  reception = null;
  t.duree = (performance.now() - t.debut) / 1000;
  majProgression(t, true);

  if (t.fait !== t.taille) {
    t.morceaux = null;
    definirEtat(t, "erreur", `Fichier incomplet : ${formatTaille(t.fait)} reçus sur ${formatTaille(t.taille)}.`);
    return;
  }

  // Type neutre : le fichier est toujours téléchargé, jamais ouvert ou exécuté par la page
  const blob = new Blob(t.morceaux, { type: "application/octet-stream" });
  t.morceaux = null;
  const url = URL.createObjectURL(blob);
  const lien = document.createElement("a");
  lien.className = "btn btn-principal btn-petit";
  lien.href = url;
  lien.download = t.nom;
  lien.textContent = "Télécharger";
  lien.setAttribute("aria-label", `Télécharger ${t.nom}`);
  t.ui.actions.append(lien);
  ajouterApercu(t, url);
  definirEtat(t, "termine", resume(t));

  envoyerControle({ type: "fichier-recu", id: t.id, taille: t.fait });
  // Petite vibration sur téléphone, si le navigateur le permet
  if (typeof navigator.vibrate === "function") {
    try { navigator.vibrate(200); } catch { /* non pris en charge : sans importance */ }
  }
}

// Miniature des images reçues. Une image affichée par une balise <img> est seulement décodée,
// jamais exécutée ; le blob reste en application/octet-stream (le navigateur reconnaît
// l'image à son contenu). Si ce n'est pas une vraie image, la miniature est retirée.
function ajouterApercu(t, url) {
  if (!EXTENSIONS_APERCU.includes(extensionDe(t.nom)) || t.taille > TAILLE_MAX_APERCU) return;
  const icone = t.ui.icone;
  const texteIcone = icone.textContent;
  const image = document.createElement("img");
  image.className = "apercu";
  image.alt = "";                     // décoratif : le nom du fichier est déjà affiché à côté
  image.decoding = "async";
  image.addEventListener("load", () => {
    icone.textContent = "";
    icone.append(image);
    icone.classList.add("avec-apercu");
  });
  image.addEventListener("error", () => {
    image.remove();
    icone.classList.remove("avec-apercu");
    icone.textContent = texteIcone;
  });
  image.src = url;
}

// ---------- Annulation ----------
// Annulation demandée par l'utilisateur sur cet appareil
function annulerTransfert(t) {
  if (t.sens === "envoi") {
    const position = fileEnvoi.indexOf(t);
    if (position !== -1) {
      // Encore en file d'attente : l'autre appareil n'en a jamais entendu parler
      fileEnvoi.splice(position, 1);
      t.fichier = null;
      definirEtat(t, "annule", "Annulé avant l'envoi.");
    } else if (t === envoiActuel) {
      // En cours : la boucle d'envoi s'arrête et prévient l'autre appareil
      t.annule = true;
      definirEtat(t, "annulation");
      if (t.debloquer) t.debloquer();
    }
  } else if (t === reception) {
    // Les morceaux encore en route seront jetés (reception vaut null)
    reception = null;
    t.morceaux = null;
    envoyerControle({ type: "annuler", id: t.id });
    definirEtat(t, "annule", `Vous avez annulé la réception (${formatTaille(t.fait)} reçus, supprimés).`);
  }
}

// Annulation demandée par l'autre appareil
function annulationRecue(id) {
  if (reception && reception.id === id) {
    const t = reception;
    reception = null;
    t.morceaux = null;                          // les morceaux déjà reçus sont jetés
    definirEtat(t, "annule", "L'autre appareil a annulé l'envoi.");
  } else if (envoiActuel && envoiActuel.id === id) {
    envoiActuel.annule = true;
    envoiActuel.annuleParAutre = true;
    if (envoiActuel.debloquer) envoiActuel.debloquer();
  } else if (envois.has(id)) {
    // Fichier déjà entièrement parti, mais refusé ou annulé à l'arrivée
    const t = envois.get(id);
    envois.delete(id);
    definirEtat(t, "annule", "L'autre appareil a annulé ou refusé la réception.");
  }
}

// Connexion fermée : tout ce qui n'est pas terminé est arrêté
function interrompreTransferts() {
  if (reception) {
    reception.morceaux = null;
    definirEtat(reception, "erreur", "Réception interrompue : connexion fermée.");
    reception = null;
  }
  for (const t of fileEnvoi) {
    t.fichier = null;
    definirEtat(t, "annule", "Non envoyé : connexion fermée.");
  }
  fileEnvoi.length = 0;
  for (const t of envois.values()) {
    definirEtat(t, "erreur", "Connexion fermée avant l'accusé de réception.");
  }
  envois.clear();
  // L'envoi en cours voit le canal fermé et s'arrête de lui-même
  if (envoiActuel && envoiActuel.debloquer) envoiActuel.debloquer();
}

// ---------- Salon : copier le lien, quitter ----------
async function copierTexte(texte) {
  // navigator.clipboard n'existe qu'en contexte sécurisé (HTTPS ou localhost)
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(texte);
      return true;
    } catch {
      // on essaie la méthode de repli
    }
  }
  // Repli pour une page en HTTP : zone de texte temporaire et execCommand
  const zone = document.createElement("textarea");
  zone.value = texte;
  zone.setAttribute("readonly", "");
  zone.style.position = "fixed";
  zone.style.opacity = "0";
  document.body.append(zone);
  zone.select();
  zone.setSelectionRange(0, texte.length);    // nécessaire sur iPhone
  let reussi = false;
  try {
    reussi = document.execCommand("copy");
  } catch {
    reussi = false;
  }
  zone.remove();
  return reussi;
}

boutonCopier.addEventListener("click", async () => {
  if (!adresseSalon) return;
  if (await copierTexte(adresseSalon)) {
    boutonCopier.textContent = "Lien copié ✓";
    setTimeout(() => { boutonCopier.textContent = "Copier le lien"; }, 2000);
  } else {
    afficherAlerte(`Copie impossible. Lien du salon : ${adresseSalon}`, "info");
  }
});

function quitterSalon(info = "", sansConfirmation = false) {
  const transfertsActifs = envoiActuel || reception || fileEnvoi.length > 0;
  if (!sansConfirmation && transfertsActifs
      && !confirm("Des transferts sont en cours. Quitter le salon quand même ?")) {
    return;
  }
  if (info) {
    try { sessionStorage.setItem("partage-info", info); } catch { /* sans importance */ }
  }
  depart = true;
  fermerConnexion();
  ws.close();                       // le serveur prévient l'autre appareil
  location.replace(location.pathname);
}

boutonQuitter.addEventListener("click", () => quitterSalon());

// ---------- Accueil ----------
boutonCreer.addEventListener("click", () => {
  effacerErreurCode();
  envoyer({ type: "creer" });
});

champCode.addEventListener("input", () => {
  champCode.value = champCode.value.replace(/\D/g, "").slice(0, 6);   // chiffres uniquement
  effacerErreurCode();
});

formRejoindre.addEventListener("submit", (e) => {
  e.preventDefault();
  const code = champCode.value.trim();
  if (!/^\d{6}$/.test(code)) {
    afficherErreurCode("Le code doit contenir exactement 6 chiffres.");
    champCode.focus();
    return;
  }
  effacerErreurCode();
  envoyer({ type: "rejoindre", code });
});
