/* =====================================================================
   LECTURE DE SYLOB (API REST « Système d'information »)
   Pour l'instant, sert au test de liaison du volet ERP. Les écrans utilisent
   encore les données fictives.

   Secrets attendus dans Cloudflare :
     SYLOB_URL                 adresse de la société, en https
     SYLOB_IDENTIFIANT         identifiant d'API
     SYLOB_SECRET              secret d'API
     SYLOB_REQUETE_COMMANDES   code de la requête, par exemple QRY_00126
     SYLOB_REQUETE_FACTURES    code de la requête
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
  const l = ['SYLOB_URL', 'SYLOB_IDENTIFIANT', 'SYLOB_SECRET', 'SYLOB_REQUETE_COMMANDES', 'SYLOB_REQUETE_FACTURES'].filter(k => !env[k]);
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
async function jetonSylob(env) {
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
  if (!r.ok || !d.access_token) throw new Refus(`Authentification refusée (code ${r.status}). Vérifiez l’identifiant, le secret et ${env.SYLOB_APPLICATION ? 'l’application appelée' : 'l’unité de persistance'}.`, 502);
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
const propre = l => Object.fromEntries(Object.entries(l).map(([k, v]) => [k.replace(/^[@$_]+/, ''), v]));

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
    if (r.status === 401) { jeton = null; throw new Refus('Sylob refuse l’accès (code 401). Vérifiez que SYLOB_URL et l’application appelée désignent la même société.', 502); }
    if (r.status === 403) throw new Refus('Accès interdit (code 403). L’application doit avoir un rôle qui permet d’exécuter la requête. Si c’est le cas, vérifiez aussi la licence API.', 502);
    if (!r.ok) throw new Refus(`Sylob répond une erreur (code ${r.status}). Vérifiez le code de la requête.`, 502);
    let d; try { d = await r.json(); } catch { throw new Refus('La réponse de Sylob n’est pas au format attendu (JSON).', 502); }
    lignes.push(...lignesSylob(d).map(propre));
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
  for (const [nom, code] of [['commandes', env.SYLOB_REQUETE_COMMANDES], ['factures', env.SYLOB_REQUETE_FACTURES]]) {
    try {
      const { lignes, suite } = await requeteSylob(env, code.trim());
      const recues = [...new Set(lignes.flatMap(Object.keys))];
      tests[nom] = {
        nombre: lignes.length, suite, recues,
        manquantes: lignes.length ? COLONNES[nom].filter(c => !recues.includes(c)) : [],
        etats: nom === 'commandes' ? [...new Set(lignes.map(l => String(l.Etat ?? '')).filter(Boolean))].slice(0, 20) : undefined,
        exemple: lignes[0],
      };
    } catch (e) { if (!(e instanceof Refus)) throw e; tests[nom] = { erreur: e.message }; }
  }
  return { tests };
}
