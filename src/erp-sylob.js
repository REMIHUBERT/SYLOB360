/* =====================================================================
   LECTURE DE SYLOB (API REST « Système d'information »)
   Sert au test de liaison du volet ERP et à l'affichage des commandes.
   Les factures ne sont lues que par le test pour l'instant.

   Secrets attendus dans Cloudflare :
     SYLOB_URL                 adresse de la société, en https
     SYLOB_IDENTIFIANT         identifiant d'API
     SYLOB_SECRET              secret d'API
     SYLOB_REQUETE_COMMANDES   code de la requête, par exemple QRY_00126
     SYLOB_REQUETE_FACTURES    code de la requête (facultatif)
   puis, selon l'accès :
     MyForterro    SYLOB_APPLICATION   identifiant de l'application Sylob appelée
     Cloud         SYLOB_POOL          adresse du pool (oauth2.pool.url)
                   SYLOB_SOCIETE       unité de persistance

   Documentation : https://forterro-fwe.atlassian.net/wiki/spaces/S9KB/pages/31040241
   Accès MyForterro : https://forterro-fwe.atlassian.net/wiki/spaces/S9KB/pages/1167523844
   ===================================================================== */
const COLONNES = {
  commandes: ['NumeroCommande', 'NumeroLigne', 'ReferenceAchat', 'CodeArticle', 'Designation', 'Quantite', 'PrixUnitaireHT', 'DateLivraison', 'Etat'],
  factures: ['NumeroFacture', 'NumeroCommande', 'DateFacture', 'DateEcheance', 'TotalHT', 'TotalTTC', 'Reglee'],
};
const PAGES_MAX = 5, DELAI = 15000;

function manquesSylob(env) {
  const l = ['SYLOB_URL', 'SYLOB_IDENTIFIANT', 'SYLOB_SECRET', 'SYLOB_REQUETE_COMMANDES'].filter(k => !env[k]);
  if (!env.SYLOB_APPLICATION && !(env.SYLOB_POOL && env.SYLOB_SOCIETE)) l.push('SYLOB_APPLICATION (MyForterro), ou SYLOB_POOL et SYLOB_SOCIETE (Cloud)');
  return l;
}
function adresse(v, nom) {
  let u;
  // Le fichier fourni par Sylob écrit « https\:// »
  try { u = new URL(v.trim().replaceAll('\\', '')); } catch { throw new Refus(`${nom} n’est pas une adresse valide.`); }
  if (u.protocol !== 'https:' && u.hostname !== '127.0.0.1') throw new Refus(`${nom} doit commencer par https://.`);
  return u.href.replace(/\/+$/, '');
}
async function joindre(url, options, quoi) {
  try { return await fetch(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(DELAI) }); }
  catch (e) { throw new Refus(e.name === 'TimeoutError' ? `${quoi} ne répond pas après 15 secondes.` : `${quoi} est injoignable. Vérifiez l’adresse.`, 502); }
}

let jeton = null;
async function jetonSylob(brut) {
  // Un espace ou un retour à la ligne collé avec la valeur suffit à la faire refuser
  const env = Object.fromEntries(['SYLOB_POOL', 'SYLOB_APPLICATION', 'SYLOB_SOCIETE', 'SYLOB_IDENTIFIANT', 'SYLOB_SECRET'].map(k => [k, brut[k]?.trim()]));
  const cle = [env.SYLOB_POOL, env.SYLOB_APPLICATION, env.SYLOB_SOCIETE, env.SYLOB_IDENTIFIANT, env.SYLOB_SECRET].join('\n');
  if (jeton?.cle === cle && jeton.fin > Date.now()) return jeton.valeur;
  const corps = new URLSearchParams({ grant_type: 'client_credentials' }), headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (env.SYLOB_APPLICATION) {
    corps.set('client_id', env.SYLOB_IDENTIFIANT); corps.set('client_secret', env.SYLOB_SECRET); corps.set('application', env.SYLOB_APPLICATION);
  } else {
    corps.set('scope', `ClientExterne/rest_read ERP/${env.SYLOB_SOCIETE}`);
    headers.authorization = 'Basic ' + btoa(`${env.SYLOB_IDENTIFIANT}:${env.SYLOB_SECRET}`);
  }
  const url = env.SYLOB_POOL ? adresse(env.SYLOB_POOL, 'SYLOB_POOL') : 'https://core.myforterro.com/connect/token';
  const r = await joindre(url, { method: 'POST', headers, body: corps.toString() }, 'Le service d’authentification');
  const d = await r.json().catch(() => ({}));
  // Le motif est un mot-clé OAuth (invalid_client…), jamais une valeur saisie
  const motif = /^[a-z_]{1,40}$/.test(d.error) ? `, ${d.error}` : '';
  if (!r.ok || !d.access_token) throw new Refus(`${env.SYLOB_APPLICATION ? 'MyForterro' : 'Le service d’authentification'} refuse la connexion (code ${r.status}${motif}). Vérifiez l’identifiant, le secret et ${env.SYLOB_APPLICATION ? 'l’application appelée' : 'l’unité de persistance'}.`, 502);
  jeton = { cle, valeur: d.access_token, fin: Date.now() + Math.max(60, (d.expires_in || 3600) - 300) * 1000 };
  return jeton.valeur;
}

// La documentation ne montre pas la réponse JSON : on cherche la liste où qu'elle soit
function lignesSylob(d) {
  if (Array.isArray(d)) return d;
  if (!d || typeof d !== 'object') return [];
  if ('resultatQueryWS' in d) return [d.resultatQueryWS].flat().filter(Boolean);
  for (const v of Object.values(d)) if (v && typeof v === 'object') { const l = lignesSylob(v); if (l.length) return l; }
  return [];
}
// Sylob emballe chaque ligne : { "ligneResultatWS": { … } }
const deballer = l => {
  if (!l || typeof l !== 'object') return [];
  const v = Object.values(l);
  return v.length === 1 && v[0] && typeof v[0] === 'object' ? [v[0]].flat().flatMap(deballer) : [l];
};
const propre = l => {
  const o = Object.fromEntries(Object.entries(l).map(([k, v]) => [k.replace(/^[@$_]+/, ''), v && typeof v === 'object' ? '' : v]));
  if ('LigneCommande' in o && !('NumeroLigne' in o)) o.NumeroLigne = o.LigneCommande;
  return o;
};

async function requeteSylob(env, code) {
  if (!/^[\w-]+$/.test(code)) throw new Refus('Le code de requête ne doit contenir que des lettres, chiffres, tirets et soulignés.');
  const base = adresse(env.SYLOB_URL, 'SYLOB_URL'), lignes = [];
  let page = '', suite = false;
  for (let i = 0; i < PAGES_MAX; i++) {
    const u = new URL(`${base}/rest/query/${code}/resultat`);
    u.searchParams.set('structureDonnee', '2');
    if (page) u.searchParams.set('pagingToken', page);
    const r = await joindre(u, { headers: { accept: 'application/json', authorization: 'Bearer ' + await jetonSylob(env) } }, 'Sylob');
    if (r.status === 429) throw new Refus(`Sylob limite le nombre d’appels. Réessayez dans ${parseInt(r.headers.get('retry-after')) || 60} secondes.`, 502);
    if (r.status >= 300 && r.status < 400) throw new Refus('Sylob renvoie vers une autre page. Vérifiez SYLOB_URL.', 502);
    if (r.status === 401) { jeton = null; throw new Refus('MyForterro accepte la connexion, mais Sylob la refuse (code 401). Vérifiez que SYLOB_URL et SYLOB_APPLICATION viennent de la même carte dans MyForterro, et que votre application a une autorisation sur cette société.', 502); }
    if (r.status === 403) throw new Refus('Accès interdit (code 403). L’application doit avoir un rôle qui permet d’exécuter la requête. Si c’est le cas, vérifiez aussi la licence API.', 502);
    if (!r.ok) throw new Refus(`Sylob répond une erreur (code ${r.status}). Vérifiez le code de la requête.`, 502);
    let d; try { d = await r.json(); } catch { throw new Refus('La réponse de Sylob n’est pas au format attendu (JSON).', 502); }
    lignes.push(...lignesSylob(d).flatMap(deballer).map(propre));
    page = r.headers.get('paging-token'); suite = r.headers.get('paging-status') === 'IN_PROGRESS' && !!page;
    if (!suite) break;
  }
  return { lignes, suite };
}

async function testerSylob(env) {
  const reglages = manquesSylob(env);
  // Les noms seulement, jamais les valeurs : aide à repérer une faute de frappe
  if (reglages.length) return { reglages, vus: Object.keys(env).filter(k => /sylob/i.test(k)).sort() };
  try { await jetonSylob(env); } catch (e) { if (!(e instanceof Refus)) throw e; return { acces: e.message }; }
  const tests = {};
  if (!env.SYLOB_REQUETE_FACTURES) tests.factures = { absente: true };
  for (const [nom, code] of [['commandes', env.SYLOB_REQUETE_COMMANDES], ['factures', env.SYLOB_REQUETE_FACTURES]]) {
    if (!code) continue;
    try {
      const { lignes, suite } = await requeteSylob(env, code.trim());
      const recues = [...new Set(lignes.flatMap(Object.keys))];
      tests[nom] = {
        nombre: lignes.length, suite, recues,
        manquantes: lignes.length ? COLONNES[nom].filter(c => !recues.includes(c) && !(c === 'Etat' && ETATS_SEPARES.every(e => recues.includes(e)))) : [],
        etats: nom === 'commandes' ? [...new Map(lignes.map(etatLigne).filter(e => e.etat).map(e => [e.etat, e.st]))].slice(0, 20) : undefined,
        exemple: lignes[0],
      };
    } catch (e) { if (!(e instanceof Refus)) throw e; tests[nom] = { erreur: e.message }; }
  }
  return { tests };
}

/* ---------- Commandes Sylob, au format des écrans ---------- */
const FRAICHEUR = 10000, COMMANDES_MAX = 200;
const sansAccent = v => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
// Range un libellé d'état Sylob dans les quatre étapes. null : libellé inconnu, affiché tel quel.
// L'ordre compte : « partiellement livrée » ou « à facturer » avant « livrée » et « facturée ».
const REGLES_ETAT = [
  [/annul/, null], [/partiel|a livrer|non livr|a expedier/, 1], [/a facturer|non factur/, 2],
  [/factur/, 3], [/livr|expedi/, 2], [/produc|lanc|en cours|fabric/, 1], [/sais|cree|enregistr|valid|confirm|attente|ferme/, 0],
];
const classerEtat = v => { const t = sansAccent(v), r = REGLES_ETAT.find(([m]) => m.test(t)); return t && r ? r[1] : null; };
// La requête peut aussi donner trois colonnes : production (Vrai : terminée), livraison et facturation.
// Le début de la production vient de ProductionLancee si la requête la donne, sinon de RevueCommande.
const ETATS_SEPARES = ['EtatProduction', 'EtatLivraison', 'EtatFacturation'];
// 0 : pas commencé, 1 : en partie, 2 : terminé, null : valeur inconnue
const REGLES_AVANCEMENT = [[/partiel|cours/, 1], [/^$|^non|^pas|faux|aucun/, 0], [/termin|total|complet|sold|vrai/, 2], [/commenc/, 1]];
const avancement = v => REGLES_AVANCEMENT.find(([m]) => m.test(sansAccent(v)))?.[1] ?? null;
function etatLigne(l) {
  if (l.Etat || !ETATS_SEPARES.some(e => e in l)) return { etat: String(l.Etat ?? ''), st: classerEtat(l.Etat) };
  const [production, livraison, facturation] = ETATS_SEPARES.map(e => avancement(l[e]));
  const lancee = avancement(l.ProductionLancee ?? l.RevueCommande);
  const etat = `${'ProductionLancee' in l ? 'Production lancée : ' + (l.ProductionLancee || '-') : 'Revue : ' + (l.RevueCommande || '-')}, production terminée : ${l.EtatProduction || '-'}, livraison : ${l.EtatLivraison || '-'}, facturation : ${l.EtatFacturation || '-'}`;
  if ([lancee, production, livraison, facturation].includes(null)) return { etat, st: null };
  // Une ligne facturée avant d'être livrée reste affichée selon sa livraison
  return { etat, st: livraison === 2 ? (facturation === 2 ? 3 : 2) : livraison || production || lancee ? 1 : 0 };
}
const nombreSylob = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
function dateSylob(v) {
  if (v === null || v === undefined || v === '') return null;
  const t = String(v); let m;
  if ((m = t.match(/^(\d{4})-(\d\d)-(\d\d)/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = t.match(/^(\d\d)\/(\d\d)\/(\d{4})/))) return `${m[3]}-${m[2]}-${m[1]}`;
  return /^\d{12,13}$/.test(t) ? new Date(+t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }) : null;
}
function commandesSylob(lignes) {
  const par = new Map();
  for (const l of lignes) {
    const id = String(l.NumeroCommande ?? '').trim();
    if (!id) continue;
    if (!par.has(id)) par.set(id, []);
    par.get(id).push({
      n: String(l.NumeroLigne ?? ''), po: String(l.ReferenceAchat ?? ''), ref: String(l.CodeArticle ?? ''), des: String(l.Designation ?? '') || String(l.CodeArticle ?? '') || 'Article',
      qty: nombreSylob(l.Quantite), price: nombreSylob(l.PrixUnitaireHT), due: dateSylob(l.DateLivraison), ...etatLigne(l),
    });
  }
  return [...par].map(([id, ls]) => {
    const etapes = ls.map(l => l.st), connu = etapes.every(e => e !== null), min = Math.min(...etapes), max = Math.max(...etapes);
    // Une commande n'est livrée que si toutes ses lignes le sont
    const st = !connu ? null : min === 0 && max > 0 ? 1 : min;
    const dates = ls.filter(l => l.due && (st > 1 || !(l.st > 1))).map(l => l.due).sort();
    return {
      id, po: ls[0].po, ref: ls.map(l => l.ref).join(' '), st, etat: [...new Set(ls.map(l => l.etat).filter(Boolean))].join(', '),
      des: ls[0].des + (ls.length > 1 ? ` et ${ls.length - 1} autre${ls.length > 2 ? 's' : ''} ligne${ls.length > 2 ? 's' : ''}` : ''),
      qty: ls.length === 1 ? ls[0].qty : null, due: (st > 1 ? dates.at(-1) : dates[0]) || null,
      total: ls.every(l => l.qty !== null && l.price !== null) ? Math.round(ls.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100 : null,
      lignes: ls, docs: [],
    };
  }).sort((a, b) => b.id.localeCompare(a.id, 'fr', { numeric: true })).slice(0, COMMANDES_MAX);
}

// Relit Sylob au plus toutes les 10 secondes, tous écrans confondus : l'API est limitée en nombre d'appels
async function rafraichirSylob(env) {
  const db = env.DB, t = Date.now();
  await db.prepare('INSERT OR IGNORE INTO sylob (id, lu, bon) VALUES (1, 0, 0)').run();
  const l = await db.prepare('SELECT * FROM sylob WHERE id = 1').first();
  if (t - l.lu < FRAICHEUR) return;
  // Un seul écran à la fois obtient le droit de relire
  const pris = await db.prepare('UPDATE sylob SET lu = ? WHERE id = 1 AND lu = ?').bind(t, l.lu).run();
  if (pris.meta.changes !== 1) return;
  let donnees = l.donnees, erreur = null, bon = l.bon;
  try {
    const m = manquesSylob(env);
    if (m.length) throw new Refus('Des réglages Sylob manquent dans Cloudflare.');
    donnees = JSON.stringify(commandesSylob((await requeteSylob(env, env.SYLOB_REQUETE_COMMANDES.trim())).lignes));
    bon = Date.now();
  } catch (e) {
    if (!(e instanceof Refus)) console.error(e);
    erreur = e instanceof Refus ? e.message : 'La lecture de Sylob a échoué.';
  }
  const ecrits = [db.prepare('UPDATE sylob SET donnees = ?, erreur = ?, bon = ? WHERE id = 1').bind(donnees, erreur, bon)];
  if (donnees !== l.donnees || erreur !== l.erreur) ecrits.push(db.prepare('UPDATE etat SET version = version + 1 WHERE id = 1'));
  await db.batch(ecrits);
}
async function lireEtat(env) {
  const erp = connecteur(env), r = await erp.lire();
  if (r.S.source !== 'sylob') return r;
  await rafraichirSylob(env);
  // Lus ensemble, pour que la version annoncée corresponde bien aux commandes envoyées
  const [e, c] = await env.DB.batch([env.DB.prepare('SELECT * FROM etat WHERE id = 1'), env.DB.prepare('SELECT * FROM sylob WHERE id = 1')]);
  const { version } = e.results[0], S = JSON.parse(e.results[0].donnees), l = c.results[0] || {};
  if (S.source !== 'sylob') return { version, S };
  const quand = l.bon ? ` Dernière lecture réussie le ${new Date(l.bon).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })}.` : '';
  return { version, S: { ...S, orders: JSON.parse(l.donnees || '[]'), invoices: [], quotes: [], alerte: l.erreur ? l.erreur + quand : l.donnees ? null : 'Première lecture de Sylob en cours.' } };
}
