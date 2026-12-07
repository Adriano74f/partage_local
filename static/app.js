const statut = document.getElementById("statut");
const accueil = document.getElementById("accueil");
const zoneSalon = document.getElementById("salon");
const affichageCode = document.getElementById("code");
const etatSalon = document.getElementById("etat-salon");

const protocole = location.protocol === "https:" ? "wss" : "ws";
const ws = new WebSocket(`${protocole}://${location.host}/ws`);

function envoyer(message) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function afficherPairs(nombre) {
  etatSalon.textContent = nombre >= 2
    ? "✅ Les deux appareils sont connectés."
    : "En attente du deuxième appareil…";
}

ws.addEventListener("open", () => { statut.textContent = "Connecté au serveur."; });
ws.addEventListener("close", () => { statut.textContent = "Connexion au serveur perdue. Rechargez la page."; });

ws.addEventListener("message", (evenement) => {
  const message = JSON.parse(evenement.data);
  switch (message.type) {
    case "salon":
      statut.textContent = "Connecté au serveur.";
      accueil.hidden = true;
      zoneSalon.hidden = false;
      affichageCode.textContent = message.code;
      afficherPairs(message.pairs);
      break;
    case "pair-arrive":
    case "pair-parti":
      afficherPairs(message.pairs);
      break;
    case "erreur":
      statut.textContent = message.message;
      break;
  }
});

document.getElementById("btn-creer").addEventListener("click", () => envoyer({ type: "creer" }));

document.getElementById("form-rejoindre").addEventListener("submit", (e) => {
  e.preventDefault();
  envoyer({ type: "rejoindre", code: document.getElementById("champ-code").value.trim() });
});