// ---------- Code de vérification anti-intrus (empreintes DTLS) ----------
//
// Principe :
// WebRTC chiffre toujours le DataChannel avec DTLS. Chaque navigateur crée son propre
// certificat et annonce son empreinte (un hash SHA-256 du certificat) dans sa description
// SDP, sur une ligne « a=fingerprint:sha-256 AB:CD:... ». Pendant la poignée de main DTLS,
// chaque navigateur vérifie que le certificat présenté par l'autre correspond bien à
// l'empreinte reçue dans la SDP.
//
// Le problème : la SDP passe par le serveur de signalisation. Un serveur malveillant (ou un
// intrus capable de modifier la signalisation) pourrait remplacer chaque empreinte par celle
// de son propre certificat et se placer au milieu (attaque de « l'homme du milieu ») :
// chaque appareil croirait parler à l'autre alors qu'il parle à l'intrus.
//
// La parade : chaque appareil calcule un code court à partir des DEUX empreintes qu'il voit
// (la sienne et celle de l'appareil d'en face). Sans intrus, les deux appareils voient les
// deux mêmes empreintes, donc affichent le même code. Avec un intrus, chaque appareil voit
// l'empreinte de l'intrus à la place de celle de l'autre : les codes sont différents.
// L'utilisateur compare les deux écrans à l'œil : ce contrôle ne passe pas par le serveur,
// l'intrus ne peut donc pas le falsifier.
//
// Les deux empreintes sont triées par ordre alphabétique avant d'être concaténées : chaque
// appareil voit « la mienne » et « celle de l'autre » dans un ordre inversé, le tri garantit
// que les deux appareils hachent exactement la même chaîne.
//
// Limite : le code ne fait que 6 chiffres (1 million de valeurs). Un attaquant capable de
// générer très vite un grand nombre de certificats pourrait, en théorie, en trouver un qui
// produise le même code sur les deux appareils. Les protocoles professionnels (ZRTP, Signal…)
// s'en protègent par un engagement préalable (« commitment ») ou un code plus long. Il s'agit
// donc d'une vérification simplifiée, adaptée à un usage sur un réseau local.
//
// SHA-256 est implémenté ici en JavaScript pur : crypto.subtle n'existe que dans un contexte
// sécurisé (HTTPS ou localhost), or la page est servie en HTTP sur une IP locale.

// Constantes de SHA-256 (FIPS 180-4) : parties fractionnaires des racines cubiques des
// 64 premiers nombres premiers
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotationDroite(x, n) {
  return (x >>> n) | (x << (32 - n));
}

// SHA-256 d'un tableau d'octets (Uint8Array) ; renvoie les 32 octets du hash
function sha256(octets) {
  // Remplissage : un bit 1, des zéros, puis la longueur du message en bits sur 64 bits
  const longueur = octets.length;
  const nbBlocs = Math.ceil((longueur + 9) / 64);
  const message = new Uint8Array(nbBlocs * 64);
  message.set(octets);
  message[longueur] = 0x80;
  const vue = new DataView(message.buffer);
  const bits = longueur * 8;
  vue.setUint32(message.length - 8, Math.floor(bits / 2 ** 32));
  vue.setUint32(message.length - 4, bits >>> 0);

  // Valeurs initiales : parties fractionnaires des racines carrées des 8 premiers nombres premiers
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);   // un Uint32Array ramène automatiquement chaque somme modulo 2^32

  for (let debut = 0; debut < message.length; debut += 64) {
    for (let t = 0; t < 16; t++) w[t] = vue.getUint32(debut + 4 * t);
    for (let t = 16; t < 64; t++) {
      const s0 = rotationDroite(w[t - 15], 7) ^ rotationDroite(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotationDroite(w[t - 2], 17) ^ rotationDroite(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = w[t - 16] + s0 + w[t - 7] + s1;
    }

    let [a, b, c, d, e, f, g, hh] = h;
    for (let t = 0; t < 64; t++) {
      const S1 = rotationDroite(e, 6) ^ rotationDroite(e, 11) ^ rotationDroite(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[t] + w[t]) >>> 0;
      const S0 = rotationDroite(a, 2) ^ rotationDroite(a, 13) ^ rotationDroite(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d;
    h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }

  const resultat = new Uint8Array(32);
  const vueResultat = new DataView(resultat.buffer);
  h.forEach((valeur, i) => vueResultat.setUint32(4 * i, valeur));
  return resultat;
}

// Empreinte SHA-256 du certificat DTLS annoncée dans une description SDP, ou null
function extraireEmpreinte(sdp) {
  if (typeof sdp !== "string") return null;
  const resultat = /^a=fingerprint:sha-256[ \t]+([0-9A-Fa-f:]+)\s*$/m.exec(sdp);
  return resultat ? resultat[1].toUpperCase() : null;
}

// Code à 6 chiffres (« 123 456 ») dérivé des deux empreintes, identique sur les deux appareils
function codeVerification(sdpLocale, sdpDistante) {
  const locale = extraireEmpreinte(sdpLocale);
  const distante = extraireEmpreinte(sdpDistante);
  if (!locale || !distante) return null;
  const empreintes = [locale, distante].sort();          // même ordre sur les deux appareils
  const hash = sha256(new TextEncoder().encode(empreintes.join("|")));
  // 4 premiers octets du hash -> entier sur 32 bits -> 6 derniers chiffres
  // (le léger biais du modulo est négligeable pour un code à comparer à l'œil)
  const nombre = ((hash[0] << 24) | (hash[1] << 16) | (hash[2] << 8) | hash[3]) >>> 0;
  const code = String(nombre % 1000000).padStart(6, "0");
  return `${code.slice(0, 3)} ${code.slice(3)}`;
}
