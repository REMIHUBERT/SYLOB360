// Réunit les fichiers de src/ en un seul worker.js : node assembler.mjs
import { readFileSync as lire, writeFileSync } from 'node:fs';
const { version } = JSON.parse(lire(new URL('package.json', import.meta.url), 'utf8'));
const f = n => lire(new URL('src/' + n, import.meta.url), 'utf8');
// L'icône d'onglet est le signe du logo, sans le texte
const logo = f('logo.svg').trim();
const icone = logo.replace(/width="180" height="59" viewBox="[^"]+"/, 'viewBox="8 8 250 264"').replace(/<\/style><g>.*?<\/g>/s, '</style>');
const cible = new URL('worker.js', import.meta.url), contenu = `// Fichier assemblé : modifier src/, jamais ce fichier.
${f('erp-fictif.js')}
${f('erp-sylob.js')}
${f('serveur.js')}
/* ---------- Pages ---------- */
const VERSION = ${JSON.stringify(version)};
const LOGO = ${JSON.stringify(logo)};
const ICONE = ${JSON.stringify(icone)};
const APP_HTML = ${JSON.stringify(f('app.html'))};
const APP_CSS = ${JSON.stringify(f('app.css'))};
const APP_JS = ${JSON.stringify(f('app.js').replace('{{VERSION}}', version))};
`;
// Sans changement, on ne réécrit pas : les tests, lancés en parallèle, liraient un fichier à moitié écrit
let ancien; try { ancien = lire(cible, 'utf8'); } catch {}
if (ancien !== contenu) writeFileSync(cible, contenu);
