// LE RAYON DES FAVICONS (Matt, 23/12/2026) · Une icône d'onglet n'est masquée par personne : iOS et
// Android arrondissent l'icône de l'écran d'accueil, le navigateur montre la favicon telle quelle.
// Weather Hub y servait son icône d'écran d'accueil, carrée ; ailleurs les rayons allaient de 20 à 25 %.
//
// La règle : une favicon à fond plein est un carré de bord à bord aux coins arrondis à RAYON (20 %
// du côté, celui de Travel Hub, pris pour modèle), dehors transparent. Une forme découpée sans fond (Appsolutely,
// PunchlineBox) n'a pas de coins : elle n'est pas concernée. L'icône d'écran d'accueil
// (apple-touch-icon, icon-192, icon-512, maskable) reste carrée et pleine : le système l'arrondit.
//
//   node scripts/rayon-favicon.mjs <fichier.svg|png|ico>…   → contrôle (installation.mjs le lance au prebuild)
//
// Copie diffusée par outils/diffuser.mjs : ne jamais la modifier dans une app.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

/** Le rayon des coins, en part du côté. */
export const RAYON = 0.2;
/** L'écart admis : 0,4 % du côté, ou un cinquième de pixel sur une petite image (lissage). */
const tolerance = (cote) => Math.max(0.004, 0.2 / cote);

const estPng = (b) => b.length > 24 && b.readUInt32BE(0) === 0x89504e47;

/** L'opacité (0 à 1) de chaque pixel d'un PNG. */
function alphaPng(b) {
  const l = b.readUInt32BE(16);
  const h = b.readUInt32BE(20);
  const [profondeur, type, , , entrelace] = b.subarray(24, 29);
  if (entrelace) throw new Error("PNG entrelacé, à réenregistrer sans entrelacement");
  const morceaux = [];
  let trns = null;
  for (let i = 8; i < b.length;) {
    const n = b.readUInt32BE(i);
    const nom = b.toString("ascii", i + 4, i + 8);
    if (nom === "IDAT") morceaux.push(b.subarray(i + 8, i + 8 + n));
    if (nom === "tRNS") trns = b.subarray(i + 8, i + 8 + n);
    i += n + 12;
  }
  const a = new Float64Array(l * h).fill(1);
  if (type !== 4 && type !== 6 && !(type === 3 && trns)) return { l, h, a };
  const canaux = { 3: 1, 4: 2, 6: 4 }[type];
  const pas = Math.max(1, (canaux * profondeur) / 8);
  const ligne = Math.ceil((l * canaux * profondeur) / 8);
  const d = inflateSync(Buffer.concat(morceaux));
  let avant = new Uint8Array(ligne);
  for (let y = 0; y < h; y++) {
    const filtre = d[y * (ligne + 1)];
    const r = new Uint8Array(d.subarray(y * (ligne + 1) + 1, (y + 1) * (ligne + 1)));
    for (let x = 0; x < ligne; x++) {
      const g = x >= pas ? r[x - pas] : 0;
      const haut = avant[x];
      const hg = x >= pas ? avant[x - pas] : 0;
      if (filtre === 1) r[x] += g;
      else if (filtre === 2) r[x] += haut;
      else if (filtre === 3) r[x] += (g + haut) >> 1;
      else if (filtre === 4) {
        const p = g + haut - hg;
        const [pg, ph, pd] = [Math.abs(p - g), Math.abs(p - haut), Math.abs(p - hg)];
        r[x] += pg <= ph && pg <= pd ? g : ph <= pd ? haut : hg;
      }
    }
    for (let x = 0; x < l; x++) {
      if (type === 3) {
        const bits = x * profondeur;
        const i = (r[bits >> 3] >> (8 - profondeur - (bits & 7))) & ((1 << profondeur) - 1);
        a[y * l + x] = (trns[i] ?? 255) / 255;
      } else a[y * l + x] = r[(x + 1) * pas - profondeur / 8] / 255;
    }
    avant = r;
  }
  return { l, h, a };
}

/** L'opacité d'une image BMP 32 bits d'un .ico (lignes de bas en haut) ; null si elle n'en a pas. */
function alphaBmp(b) {
  const l = b.readUInt32LE(4);
  const h = b.readUInt32LE(8) / 2;
  if (b.readUInt16LE(14) !== 32) return null;
  const debut = b.readUInt32LE(0);
  const a = new Float64Array(l * h);
  for (let i = 0; i < l * h; i++) a[i] = b[debut + i * 4 + 3] / 255;
  return { l, h, a };
}

/**
 * Le rayon d'une image, en part du côté, lu dans la surface qui manque aux quatre coins :
 * juste même à 16 px, le lissage comptant pour sa part. null : une forme découpée, sans fond.
 */
function rayonPixels({ l, h, a }) {
  const en = (x, y) => a[y * l + x];
  const [mx, my] = [l >> 1, h >> 1];
  const bords = [en(mx, 0), en(mx, h - 1), en(0, my), en(l - 1, my)];
  if (bords.some((v) => v < 0.9)) return null;
  let manque = 0;
  for (const v of a) manque += 1 - v;
  return { rayon: Math.sqrt(manque / (4 - Math.PI)) / Math.min(l, h), cote: Math.min(l, h) };
}

/** Le rayon d'un SVG : son fond (un rect de la taille de la vue), sinon l'image qu'il contient. */
function rayonSvg(texte) {
  const vue = /viewBox=["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)/.exec(texte);
  if (!vue) return null;
  const cote = Number(vue[1]);
  const visible = texte.replace(/<(defs|mask|clipPath)\b[\s\S]*?<\/\1>/g, "");
  // Le fond, puis, s'il est sans arrondi, la découpe (clipPath) qui lui donne ses coins.
  const decoupes = (texte.match(/<clipPath\b[\s\S]*?<\/clipPath>/g) || []).join("");
  let fond = null;
  for (const [rect] of (visible + decoupes).matchAll(/<rect\b[^>]*>/g)) {
    const lu = (n) => new RegExp(`\\s${n}=["']([^"']*)["']`).exec(rect)?.[1];
    const largeur = lu("width");
    if (largeur !== "100%" && Number(largeur) !== cote) continue;
    const rayon = Number(lu("rx") ?? lu("ry") ?? 0) / cote;
    fond = { rayon, cote: Infinity };
    if (rayon) return fond;
  }
  if (fond) return fond;
  const image = /href=["']data:image\/png;base64,([^"']+)/.exec(visible);
  return image ? rayonPixels(alphaPng(Buffer.from(image[1], "base64"))) : null;
}

/** Les rayons d'un fichier (un .ico en contient plusieurs), avec le côté lu ; null pour une forme découpée. */
export function rayons(chemin) {
  const b = readFileSync(chemin);
  if (/\.svg$/i.test(chemin)) return [rayonSvg(b.toString("utf8"))];
  if (estPng(b)) return [rayonPixels(alphaPng(b))];
  if (b.length > 6 && b.readUInt32LE(0) === 0x00010000)
    return Array.from({ length: b.readUInt16LE(4) }, (_, i) => {
      const debut = b.readUInt32LE(6 + i * 16 + 12);
      const image = b.subarray(debut, debut + b.readUInt32LE(6 + i * 16 + 8));
      const pixels = estPng(image) ? alphaPng(image) : alphaBmp(image);
      return pixels ? rayonPixels(pixels) : { rayon: 0, cote: 1 };
    });
  throw new Error("format non lu (svg, png ou ico)");
}

const pourcent = (v) => `${(v * 100).toFixed(1).replace(".", ",")} %`;

/** Le défaut d'une favicon, en une phrase ; null si elle est juste. */
export function defautFavicon(chemin, nom = chemin) {
  let lus;
  try {
    lus = rayons(chemin);
  } catch (e) {
    return `favicon ${nom} : ${e.message}`;
  }
  const ecart = lus.find((r) => r && Math.abs(r.rayon - RAYON) > tolerance(r.cote));
  if (!ecart) return null;
  const faux = ecart.rayon;
  return faux < 0.01
    ? `favicon ${nom} : coins carrés, attendu un rayon de ${pourcent(RAYON)} du côté`
    : `favicon ${nom} : rayon de ${pourcent(faux)} du côté, attendu ${pourcent(RAYON)}`;
}

/** Toutes les favicons d'un dossier public : favicon*, et celles que les têtes nomment. */
export function defautsFavicons(dossier, tetes = []) {
  const noms = new Set(
    existsSync(dossier)
      ? readdirSync(dossier).filter((f) => /^favicon.*\.(svg|png|ico)$/i.test(f))
      : [],
  );
  const defauts = [];
  for (const texte of tetes)
    for (const [lien] of texte.matchAll(/<link\b[^>]*\brel=["'](?:shortcut )?icon["'][^>]*>/gi)) {
      const href = /\bhref=["']\/?([^"'?#:${}]+)[?#"']/.exec(lien)?.[1];
      if (!href) continue;
      if (existsSync(join(dossier, href))) noms.add(href);
      else defauts.push(`favicon ${href} : nommée dans la tête, absente du dossier public`);
    }
  for (const nom of [...noms].sort()) {
    const d = defautFavicon(join(dossier, nom), nom);
    if (d) defauts.push(d);
  }
  return defauts;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const defauts = process.argv
    .slice(2)
    .map((f) => defautFavicon(f))
    .filter(Boolean);
  for (const d of defauts) console.error(`✗ ${d}`);
  if (defauts.length) process.exit(1);
  console.log(`✓ Favicons : rayon de ${pourcent(RAYON)} du côté.`);
}
