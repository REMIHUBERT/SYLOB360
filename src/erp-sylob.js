/* =====================================================================
   LIAISON AVEC SYLOB
   Lecture (API REST « Système d'information ») : test de liaison, commandes, livraisons, factures
   et liste des documents.
   API REST « Actions » : commentaire général d'une commande, téléchargement et dépôt de documents.

   Secrets attendus dans Cloudflare :
     SYLOB_URL                 adresse de la société, en https
     SYLOB_IDENTIFIANT         identifiant d'API
     SYLOB_SECRET              secret d'API
     SYLOB_REQUETE_COMMANDES   code de la requête, par exemple QRY_00126
     SYLOB_REQUETE_LIVRAISONS  code de la requête (facultatif) : quantités et dates livrées
     SYLOB_REQUETE_FACTURES    code de la requête (facultatif)
     SYLOB_ACTION_COMMENTAIRE  code de l'action (facultatif), par exemple Sylob_Action_049. Sans lui, commentaire non modifiable.
     SYLOB_REQUETE_DOCUMENTS   code de la requête (facultatif) : documents des commandes, livraisons et factures
     SYLOB_ACTION_TELECHARGER  code de l'action (facultatif) : télécharger un document de la GED
     SYLOB_ACTION_TELEVERSER   code de l'action (facultatif) : déposer un document sur une commande
     SYLOB_NATURE_DOCUMENT     identifiant de la nature donnée aux documents déposés (facultatif)
   Les codes SYLOB_REQUETE_… et SYLOB_ACTION_… se choisissent aussi dans l'onglet Liaison. Ce choix, gardé
   dans la base D1, passe avant le secret Cloudflare.
   puis, selon l'accès :
     MyForterro    SYLOB_APPLICATION   identifiant de l'application Sylob appelée
     Cloud         SYLOB_POOL          adresse du pool (oauth2.pool.url)
                   SYLOB_SOCIETE       unité de persistance

   Documentation : https://forterro-fwe.atlassian.net/wiki/spaces/S9KB/pages/31040241
   Accès MyForterro : https://forterro-fwe.atlassian.net/wiki/spaces/S9KB/pages/1167523844
   ===================================================================== */
const COLONNES = {
  commandes: ['NumeroCommande', 'NumeroLigne', 'ReferenceAchat', 'CodeArticle', 'Designation', 'Quantite', 'PrixUnitaireHT', 'DateLivraison', 'Etat'],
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
async function joindre(url, options, quoi, delai = DELAI) {
  try { return await fetch(url, { ...options, redirect: 'manual', signal: AbortSignal.timeout(delai) }); }
  catch (e) { throw new Refus(e.name === 'TimeoutError' ? `${quoi} ne répond pas après ${delai / 1000} secondes.` : `${quoi} est injoignable. Vérifiez l’adresse.`, 502); }
}

let jetons = {};
async function jetonSylob(brut, droit = 'rest_read') {
  // Un espace ou un retour à la ligne collé avec la valeur suffit à la faire refuser
  const env = Object.fromEntries(['SYLOB_POOL', 'SYLOB_APPLICATION', 'SYLOB_SOCIETE', 'SYLOB_IDENTIFIANT', 'SYLOB_SECRET'].map(k => [k, brut[k]?.trim()]));
  const cle = [env.SYLOB_POOL, env.SYLOB_APPLICATION, env.SYLOB_SOCIETE, env.SYLOB_IDENTIFIANT, env.SYLOB_SECRET].join('\n');
  // Seul l'accès Cloud demande un droit d'écriture à part
  if (env.SYLOB_APPLICATION) droit = 'rest_read';
  const garde = jetons[droit];
  if (garde?.cle === cle && garde.fin > Date.now()) return garde.valeur;
  const corps = new URLSearchParams({ grant_type: 'client_credentials' }), headers = { 'content-type': 'application/x-www-form-urlencoded' };
  if (env.SYLOB_APPLICATION) {
    corps.set('client_id', env.SYLOB_IDENTIFIANT); corps.set('client_secret', env.SYLOB_SECRET); corps.set('application', env.SYLOB_APPLICATION);
  } else {
    corps.set('scope', `ClientExterne/${droit} ERP/${env.SYLOB_SOCIETE}`);
    headers.authorization = 'Basic ' + btoa(`${env.SYLOB_IDENTIFIANT}:${env.SYLOB_SECRET}`);
  }
  const url = env.SYLOB_POOL ? adresse(env.SYLOB_POOL, 'SYLOB_POOL') : 'https://core.myforterro.com/connect/token';
  const r = await joindre(url, { method: 'POST', headers, body: corps.toString() }, 'Le service d’authentification');
  const d = await r.json().catch(() => ({}));
  // Le motif est un mot-clé OAuth (invalid_client…), jamais une valeur saisie
  const motif = /^[a-z_]{1,40}$/.test(d.error) ? `, ${d.error}` : '';
  if (!r.ok || !d.access_token) throw new Refus(`${env.SYLOB_APPLICATION ? 'MyForterro' : 'Le service d’authentification'} refuse la connexion (code ${r.status}${motif}). Vérifiez l’identifiant, le secret et ${env.SYLOB_APPLICATION ? 'l’application appelée' : 'l’unité de persistance'}.`, 502);
  jetons[droit] = { cle, valeur: d.access_token, fin: Date.now() + Math.max(60, (d.expires_in || 3600) - 300) * 1000 };
  return d.access_token;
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
    if (r.status === 401) { jetons = {}; throw new Refus('MyForterro accepte la connexion, mais Sylob la refuse (code 401). Vérifiez que SYLOB_URL et SYLOB_APPLICATION viennent de la même carte dans MyForterro, et que votre application a une autorisation sur cette société.', 502); }
    if (r.status === 403) throw new Refus('Accès interdit (code 403). L’application doit avoir un rôle qui permet d’exécuter la requête. Si c’est le cas, vérifiez aussi la licence API.', 502);
    if (!r.ok) throw new Refus(`Sylob répond une erreur (code ${r.status}). Vérifiez le code de la requête.`, 502);
    let d; try { d = await r.json(); } catch { throw new Refus('La réponse de Sylob n’est pas au format attendu (JSON).', 502); }
    lignes.push(...lignesSylob(d).flatMap(deballer).map(propre));
    page = r.headers.get('paging-token'); suite = r.headers.get('paging-status') === 'IN_PROGRESS' && !!page;
    if (!suite) break;
  }
  return { lignes, suite };
}

/* ---------- Livraisons, rattachées aux lignes de commande ---------- */
// Une livraison peut être partielle, même à la ligne. Le lien entre les deux requêtes est
// l'identifiant interne de la ligne de commande. Les autres colonnes sont reconnues par leur nom.
const nomSimple = k => sansAccent(k).replace(/[^a-z0-9]/g, '');
const trouver = (lignes, ...regles) => {
  const noms = [...new Set(lignes.flatMap(Object.keys))];
  for (const [oui, non] of regles) { const k = noms.find(n => oui.test(nomSimple(n)) && !non?.test(nomSimple(n))); if (k) return k; }
  return null;
};
const colonneLien = lignes => trouver(lignes, [/^id.*interne.*ligne.*(commande|cde)/], [/^id.*interne.*ligne/, /livr|bl$/], [/^id.*ligne.*(commande|cde)/]);
const colonnesLivraison = lignes => ({
  lien: colonneLien(lignes),
  quantite: trouver(lignes, [/^(quantite|qte|qt).*livr/, /reste|alivrer|nonlivr/], [/^(quantite|qte)$/]),
  date: trouver(lignes, [/^date.*(livr|exped|bl$)/, /prev|demand|souhait/], [/^date/, /prev|demand|souhait|commande/]),
  numero: trouver(lignes, [/^(numero|num|n|code|reference).*(livraison|bl|bonlivr)/, /ligne|commande/], [/^(numero|num)($|.*(exped|bon))/, /ligne|commande|cde/]),
  ligne: trouver(lignes, [/^id.*ligne.*(livr|bl)/], [/^id.*(livr|bl)/, /commande|cde/]),
});
const ATTENDUES = { lien: 'IdentifiantInterneLigne', quantite: 'QuantiteLivree', date: 'DateLivraison' };
// Identifiant de ligne de commande → livraisons de cette ligne, de la plus ancienne à la plus récente
function livraisonsParLigne(lignes) {
  const c = colonnesLivraison(lignes), par = new Map();
  for (const l of lignes) {
    const id = String(l[c.lien] ?? '').trim();
    if (!id) continue;
    if (!par.has(id)) par.set(id, []);
    par.get(id).push({ id: String(l[c.ligne] ?? '').trim(), qty: nombreSylob(l[c.quantite]), date: dateSylob(l[c.date]), num: String(l[c.numero] ?? '') });
  }
  for (const v of par.values()) v.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  return par;
}
// Renvoie { livraisons, souci } : sans livraisons lisibles, les commandes restent affichées avec l'état donné par Sylob
async function lireLivraisons(env, commandes) {
  if (!env.SYLOB_REQUETE_LIVRAISONS) return { livraisons: null, souci: null };
  try {
    const { lignes, suite } = await requeteSylob(env, env.SYLOB_REQUETE_LIVRAISONS.trim());
    if (!lignes.length) return { livraisons: new Map(), souci: null, lignes };
    const c = colonnesLivraison(lignes), manque = Object.keys(ATTENDUES).filter(k => !c[k]).map(k => ATTENDUES[k]);
    if (manque.length) throw new Refus(`il manque la colonne ${manque.join(', ')} dans leur requête.`);
    if (commandes.length && !colonneLien(commandes)) throw new Refus('il manque la colonne IdentifiantInterneLigne dans la requête des commandes.');
    // Une lecture coupée donnerait des quantités livrées fausses
    if (suite) throw new Refus('leur requête renvoie trop de lignes. Limitez-la, par exemple aux derniers mois.');
    return { livraisons: livraisonsParLigne(lignes), souci: null, lignes };
  } catch (e) {
    if (!(e instanceof Refus)) throw e;
    return { livraisons: null, souci: 'Quantités livrées non affichées : ' + e.message };
  }
}

/* ---------- Factures, rattachées aux lignes de livraison ---------- */
const codeFactures = env => env.SYLOB_REQUETE_FACTURES || env[Object.keys(env).find(k => /^SYLOB_REQUETE.*FACT/i.test(k))];
const colonnesFacture = lignes => ({
  lien: trouver(lignes, [/^id.*ligne.*(livr|bl)/], [/^id.*(livr|bl)/, /commande|cde|fact/], [/^id.*interne.*ligne/, /fact|commande|cde/]),
  numero: trouver(lignes, [/^(numero|num|n|code|reference)?(de|dela)?fact/, /ligne|regl/]),
  date: trouver(lignes, [/^date.*fact/, /echeance|regl/], [/^date/, /echeance|regl|pai|livr|commande/]),
  echeance: trouver(lignes, [/^date.*echeance|^echeance/]),
  ht: trouver(lignes, [/(total|montant|net).*ht/, /unitaire|prix|regl|reste/]),
  ttc: trouver(lignes, [/ttc/, /unitaire|prix|regl|reste/]),
  regle: trouver(lignes, [/regl|pay|sold|acquit/, /montant|reste|date|mode|condition|delai|echeance|type|total/]),
  commande: trouver(lignes, [/^(numero|num|n|code).*(commande|cde)/, /ligne/]),
});
const manquesFacture = c => [[c.lien, 'IdentifiantLigneLivraison'], [c.numero, 'NumeroFacture'], [c.date, 'DateFacture'], [c.ht || c.ttc, 'TotalHT ou TotalTTC'], [c.regle, 'Reglee']].filter(([v]) => !v).map(([, n]) => n);
// 0 : à régler, 1 : réglée en partie, 2 : réglée, null : valeur inconnue, affichée telle quelle
const REGLES_REGLEMENT = [[/partiel|cours/, 1], [/^non|^pas|faux|aucun|attente|^a |impay|^0$/, 0], [/termin|total|complet|sold|vrai|oui|regl|pay|acquit|^1$/, 2]];
const reglement = v => REGLES_REGLEMENT.find(([m]) => m.test(sansAccent(v)))?.[1] ?? null;
// La requête donne une ligne par ligne de facture : le montant est soit celui de la ligne, à additionner,
// soit le total de la facture, répété. Un total répété est identique sur toutes les lignes d'une même facture.
function montantAdditionne(groupes, col) {
  if (!col) return false;
  return /ligne/.test(nomSimple(col)) || groupes.some(g => new Set(g.map(l => String(l[col]))).size > 1);
}
function facturesSylob(lignes) {
  const c = colonnesFacture(lignes), par = new Map(), parLivraison = c.lien ? new Map() : null;
  for (const l of lignes) {
    const id = String(l[c.numero] ?? '').trim();
    if (id) par.has(id) ? par.get(id).push(l) : par.set(id, [l]);
  }
  const groupes = [...par.values()], somme = { ht: montantAdditionne(groupes, c.ht), ttc: montantAdditionne(groupes, c.ttc) };
  const montant = (g, k) => {
    const v = c[k] ? g.map(l => nombreSylob(l[c[k]])) : [null];
    return somme[k] ? (v.includes(null) ? null : Math.round(v.reduce((a, x) => a + x, 0) * 100) / 100) : v[0];
  };
  const liste = [...par].map(([id, g]) => {
    const r = g.map(l => reglement(l[c.regle])), textes = [...new Set(g.map(l => String(l[c.regle] ?? '')).filter(Boolean))];
    const f = { id, date: dateSylob(g[0][c.date]), due: dateSylob(g[0][c.echeance]), ht: montant(g, 'ht'), ttc: montant(g, 'ttc'),
      reg: r.includes(null) ? null : r.every(x => x === r[0]) ? r[0] : 1, regTxt: textes.join(', '),
      cdes: [...new Set(g.map(l => String(l[c.commande] ?? '').trim()).filter(Boolean))] };
    if (parLivraison) for (const l of g) {
      const lien = String(l[c.lien] ?? '').trim();
      if (!lien) continue;
      if (!parLivraison.has(lien)) parLivraison.set(lien, []);
      if (!parLivraison.get(lien).includes(f)) parLivraison.get(lien).push(f);
    }
    return f;
  }).sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.id.localeCompare(a.id, 'fr', { numeric: true }));
  return { liste, parLivraison, somme };
}
// Renvoie { liste, parLivraison, souci }. Sans facturation lisible, on ne dit jamais « non facturée »
async function lireFactures(env) {
  const code = codeFactures(env);
  if (!code) return { liste: null, parLivraison: null, souci: null };
  try {
    const { lignes, suite } = await requeteSylob(env, code.trim());
    if (!lignes.length) return { liste: [], parLivraison: new Map(), souci: null, lignes };
    const c = colonnesFacture(lignes);
    if (!c.numero) throw new Refus('il manque la colonne NumeroFacture dans leur requête.');
    const { liste, parLivraison } = facturesSylob(lignes);
    if (suite) return { liste, parLivraison: null, lignes, souci: 'Factures incomplètes : leur requête renvoie trop de lignes. Limitez-la, par exemple aux derniers mois.' };
    return { liste, parLivraison, lignes, souci: parLivraison ? null : 'Facturation par livraison non affichée : il manque la colonne IdentifiantLigneLivraison dans la requête des factures.' };
  } catch (e) {
    if (!(e instanceof Refus)) throw e;
    return { liste: null, parLivraison: null, souci: 'Factures non affichées : ' + e.message };
  }
}

/* ---------- Écriture du commentaire général d'une commande ---------- */
const COMMENTAIRE_MAX = 2000, ECRITURES_PAR_MINUTE = 10;
const colonneCommentaire = lignes => trouver(lignes, [/comment.*general|general.*comment/], [/comment/, /ligne|intern|livr|article|fact/], [/^(note|observation)s?(generale?s?)?$/]);
const colonneIdCommande = lignes => trouver(lignes, [/^id.*(commande|cde)/, /ligne|client|article|livr|fact/], [/^id(entifiant)?(interne|technique|unique)?$/], [/^id.*(doc|piece|unique)/, /ligne/]);
const texteSimple = v => String(v ?? '').replace(/\r\n?/g, '\n').trim();
const lignesDe = (lignes, id) => lignes.filter(l => String(l.NumeroCommande ?? '').trim() === id);
// La requête répète le commentaire sur chaque ligne de la commande
const commentaireDe = (lignes, col, id) => lignesDe(lignes, id).map(l => texteSimple(l[col])).find(Boolean) || '';

async function appelerAction(env, nom, operation, corps, delai) {
  const code = env[nom].trim();
  if (!/^[\w-]+$/.test(code)) throw new Refus(nom + ' ne doit contenir que des lettres, chiffres, tirets et soulignés.');
  // Sylob refuse d'envoyer un fichier (code 406) à un appel qui n'accepte que du JSON
  const headers = { accept: operation === 'executeDownload' ? '*/*' : 'application/json', authorization: 'Bearer ' + await jetonSylob(env, 'rest_write') };
  if (corps) headers['content-type'] = 'application/json';
  const r = await joindre(`${adresse(env.SYLOB_URL, 'SYLOB_URL')}/rest/v2/action/${code}/${operation}`, { method: corps ? 'POST' : 'GET', headers, body: corps && JSON.stringify(corps) }, 'Sylob', delai);
  if (operation === 'executeDownload' && r.ok && !/json/.test(r.headers.get('content-type') || '')) return r;
  const texte = await r.text().catch(() => ''); let d = null; try { d = JSON.parse(texte); } catch { /* réponse qui n'est pas du JSON */ }
  const dit = [d?.errors, d?.status?.warnings, d?.status?.messages].flat().map(x => x?.message ?? x).filter(x => typeof x === 'string').join(' ').slice(0, 400);
  if (r.status === 429) throw new Refus('Sylob limite le nombre d’appels. Réessayez dans une minute.', 502);
  if (r.status === 401 || r.status === 403) { jetons = {}; throw new Refus(`Sylob refuse l’accès aux actions (code ${r.status}). Vérifiez que l’application a une licence de type « API » et un rôle qui permet l’écriture. ${dit}`.trim(), 502); }
  if (r.status === 404) throw new Refus(`Sylob ne connaît pas l’action ${code}, ou l’élément à modifier (code 404). ${dit}`.trim(), 502);
  if (!r.ok) {
    const e = new Refus(`Sylob répond une erreur (code ${r.status}). ${dit}`.trim(), 502);
    // La réponse complète, montrée seulement au présentateur : c'est elle qui dit ce que Sylob n'a pas trouvé
    e.detail = `Appel : ${code}/${operation}\nRéponse de Sylob (code ${r.status}) : ${texte.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 2000) || '(vide)'}`;
    throw e;
  }
  // Une donnée verrouillée par un utilisateur de Sylob revient en 200, avec success à false
  // La description d'une action de téléchargement ne porte pas de statut
  if (d?.status?.success !== true && !(operation === 'describe' && d?.schema && d.status?.success !== false)) throw new Refus(`Sylob n’a pas exécuté l’action. ${dit}`.trim(), 502);
  return d;
}
const actionSylob = (env, operation, corps) => appelerAction(env, 'SYLOB_ACTION_COMMENTAIRE', operation, corps);
// L'action décrit elle-même les champs qu'elle modifie : on y cherche le commentaire, sans supposer son nom
async function champCommentaire(env) {
  const d = await actionSylob(env, 'describe'), a = d.action || {}, champs = d.schema?.properties?.listeInstance?.items?.properties;
  if (!champs?.identifiant || (a.type && a.type !== 'ModificationDonnee')) throw new Refus('Cette action n’est pas de type « Modification de données ».', 502);
  if (!/commande/i.test(a.entity || '') || /achat|fourn/i.test(a.entity)) throw new Refus(`Cette action ne porte pas sur les commandes client (entité : ${a.entity || 'inconnue'}).`, 502);
  const l = Object.entries(champs).filter(([k, v]) => k !== 'identifiant' && /comment/.test(nomSimple(k) + ' ' + nomSimple(v?.title)));
  const general = l.filter(([k, v]) => /general/.test(nomSimple(k) + ' ' + nomSimple(v?.title))), choix = general.length ? general : l;
  if (choix.length !== 1) throw new Refus(`${choix.length ? 'Plusieurs champs « commentaire » possibles' : 'Aucun champ « commentaire »'} dans cette action. Champs modifiables : ${Object.entries(champs).filter(([k]) => k !== 'identifiant').map(([k, v]) => v?.title ? `${v.title} (${k})` : k).join(', ') || 'aucun'}.`, 502);
  const [cle, v] = choix[0];
  if (v?.type && v.type !== 'string') throw new Refus(`Le champ ${cle} n’est pas un texte.`, 502);
  return { cle, titre: v?.title || cle, entite: a.entity, identifiant: champs.identifiant.title || '', max: Math.min(v?.maxLength || COMMENTAIRE_MAX, COMMENTAIRE_MAX) };
}
// Lit la description de l'action, sans rien écrire
async function testerEcriture(env, commandes) {
  if (!env.SYLOB_ACTION_COMMENTAIRE) return { absente: true };
  const lignes = commandes?.exemple ? [Object.fromEntries(commandes.recues.map(k => [k, '']))] : [];
  const { results } = await env.DB.prepare('SELECT quand, commande, avant, apres, role, resultat FROM commentaires ORDER BY id DESC LIMIT 10').all();
  const r = { colonne: colonneCommentaire(lignes), id: colonneIdCommande(lignes) || 'NumeroCommande', historique: results };
  try { return { ...r, ...await champCommentaire(env) }; }
  catch (e) { if (!(e instanceof Refus)) throw e; return { ...r, erreur: e.message }; }
}

async function ecrireCommentaire(env, id, b, role) {
  if (!env.SYLOB_ACTION_COMMENTAIRE) throw new Refus('La modification du commentaire n’est pas activée.', 409);
  if (typeof b.texte !== 'string' || typeof b.avant !== 'string') throw new Refus('Format refusé.');
  const db = env.DB, texte = texteSimple(b.texte).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ');
  if (texte.length > COMMENTAIRE_MAX) throw new Refus(`Le commentaire est limité à ${COMMENTAIRE_MAX} caractères.`);
  // Seulement une commande affichée dans l'espace client, et pas encore livrée
  const { S } = await lireEtat(env), o = S.orders.find(x => String(x.id) === id);
  if (S.source !== 'sylob' || !o) throw new Refus('Commande introuvable.', 404);
  if (o.st !== 0 && o.st !== 1) throw new Refus('Le commentaire n’est plus modifiable : la commande est livrée, ou son état est inconnu.', 409);
  const recents = await db.prepare('SELECT COUNT(*) AS n FROM commentaires WHERE quand > ?').bind(Date.now() - 60000).first();
  if (recents.n >= ECRITURES_PAR_MINUTE) throw new Refus('Trop de modifications en peu de temps. Réessayez dans une minute.', 429);
  // Relu dans Sylob juste avant d'écrire, pour ne pas écraser un texte changé entre-temps
  const { lignes } = await requeteSylob(env, env.SYLOB_REQUETE_COMMANDES.trim()), col = colonneCommentaire(lignes), siennes = lignesDe(lignes, id);
  if (!siennes.length) throw new Refus('Commande introuvable.', 404);
  if (!col) throw new Refus('Il manque la colonne CommentaireGeneral dans la requête des commandes.', 409);
  const avant = commentaireDe(lignes, col, id);
  if (avant !== texteSimple(b.avant)) { await garderCommentaire(db, id, avant); throw new Refus('Le commentaire vient de changer dans Sylob. Relisez-le, puis enregistrez à nouveau.', 409); }
  if (/<\/?[a-z][^>]*>/i.test(avant)) throw new Refus('Ce commentaire est mis en forme dans Sylob. Le modifier ici effacerait sa mise en forme.', 409);
  if (avant === texte) return { change: false };
  const champ = await champCommentaire(env);
  if (texte.length > champ.max) throw new Refus(`Le commentaire est limité à ${champ.max} caractères.`);
  const identifiant = String(siennes[0][colonneIdCommande(lignes)] ?? '').trim() || id;
  // Noté avant l'envoi : une écriture dont la réponse se perd laisse quand même une trace
  const { id: trace } = await db.prepare("INSERT INTO commentaires (quand, commande, avant, apres, role, resultat) VALUES (?, ?, ?, ?, ?, 'réponse inconnue') RETURNING id").bind(Date.now(), id, avant, texte, role).first();
  const conclure = v => db.prepare('UPDATE commentaires SET resultat = ? WHERE id = ?').bind(v, trace).run();
  try { await actionSylob(env, 'execute', { listeInstance: [{ identifiant, [champ.cle]: texte }] }); }
  catch (e) {
    if (e instanceof Refus && !/ne répond pas|injoignable/.test(e.message)) await conclure('refusé : ' + e.message);
    else if (e instanceof Refus) e.message = 'Sylob n’a pas répondu à temps. Le commentaire a peut-être été enregistré : vérifiez dans quelques secondes.';
    throw e;
  }
  await conclure('enregistré');
  await garderCommentaire(db, id, texte);
  return { change: true, avant, apres: texte, champ: champ.cle, identifiant };
}
// Affiche aussitôt le commentaire connu. La lecture suivante de Sylob fait foi.
async function garderCommentaire(db, id, com) {
  const l = await db.prepare('SELECT donnees FROM sylob WHERE id = 1').first(), d = JSON.parse(l?.donnees || '{}'), o = d.orders?.find(x => x.id === id);
  if (!o || o.com === com) return;
  o.com = com;
  await db.batch([db.prepare('UPDATE sylob SET donnees = ? WHERE id = 1 AND donnees = ?').bind(JSON.stringify(d), l.donnees), db.prepare('UPDATE etat SET version = version + 1 WHERE id = 1')]);
}

/* ---------- Documents de la GED ---------- */
// Un document peut être lié à une commande, une livraison ou une facture. On reconnaît la colonne du lien
// à ses valeurs (celles des identifiants lus dans les trois autres requêtes), pas à son nom.
const valeurs = (l, col) => String(l[col] ?? '').trim();
function reperes({ commandes = [], livraisons = [], factures = [] }) {
  const ids = new Map(), numeros = new Map(), colonnes = { c: [], b: [], f: [] };
  const noter = (m, v, t, id) => { if (!v || !id) return; const l = m.get(v) || m.set(v, []).get(v); if (!l.some(x => x.t === t && x.id === id)) l.push({ t, id }); };
  const lb = colonnesLivraison(livraisons), lf = colonnesFacture(factures);
  // Une livraison peut aussi citer sa commande, et une facture sa livraison : ces colonnes-là ne la désignent pas.
  // On les écarte par leur nom, puis par leurs valeurs, déjà connues pour une autre pièce.
  for (const [t, lignes, num, lien, non, oui] of [
    ['c', commandes, 'NumeroCommande', null, /livr|fact/, /commande|cde/],
    ['b', livraisons, lb.numero, lb.lien, /commande|cde|fact/, /livr|bl|exped/],
    ['f', factures, lf.numero, lf.lien, /commande|cde|livr|bl/, /fact/],
  ]) {
    const cols = [...new Set(lignes.flatMap(Object.keys))].filter(k => /^id/.test(nomSimple(k)) && k !== lien && (oui.test(nomSimple(k)) || !non.test(nomSimple(k))) && !lignes.some(l => ids.get(valeurs(l, k))?.some(x => x.t !== t)));
    colonnes[t] = cols;
    for (const l of lignes) {
      const id = valeurs(l, num);
      for (const k of cols) if (valeurs(l, k).length > 3) noter(ids, valeurs(l, k), t, id);
      noter(numeros, id, t, id);
    }
  }
  return { ids, numeros, colonnes };
}
function colonnesDocument(lignes, rep) {
  const noms = [...new Set(lignes.flatMap(Object.keys))];
  let table = rep.ids, liens = noms.filter(k => lignes.some(l => table.has(valeurs(l, k))));
  if (!liens.length) { table = rep.numeros; liens = noms.filter(k => /^(num|n$|code|ref)/.test(nomSimple(k)) && lignes.some(l => table.has(valeurs(l, k)))); }
  const reste = lignes.map(l => Object.fromEntries(Object.entries(l).filter(([k]) => !liens.includes(k))));
  const fichier = trouver(reste, [/^id.*(ged|fichier)/], [/^id.*(doc|piece)/, /nature|type/], [/^id/, /nature|type|commande|cde|livr|bl|fact|client|ligne/]);
  return { table, liens, fichier,
    nom: trouver(reste, [/nom.*(doc|fichier)|(doc|fichier).*nom|^nom$/, /^id|nature|type/], [/^(fichier|document|libelle|titre|designation|intitule)/, /nature|type/]),
    nature: trouver(reste, [/nature|type|categorie/, /^id/]), date: trouver(reste, [/^date/]) };
}
const DOCUMENTS_MAX = 1000;
// { c: { numéro de commande: [documents] }, b: { bon }, f: { facture } }
function documentsSylob(lignes, rep) {
  const c = colonnesDocument(lignes, rep), docs = { c: {}, b: {}, f: {} };
  let rattaches = 0, perdu = null;
  for (const l of lignes) {
    const f = valeurs(l, c.fichier), cibles = c.liens.flatMap(k => c.table.get(valeurs(l, k)) || []);
    if (!f || !cibles.length || rattaches >= DOCUMENTS_MAX) { perdu ||= l; continue; }
    rattaches++;
    const d = { f, nom: valeurs(l, c.nom) || 'Document', nature: valeurs(l, c.nature), date: dateSylob(l[c.date]) };
    for (const { t, id } of cibles) { const x = docs[t][id] ||= []; if (!x.some(y => y.f === f)) x.push(d); }
  }
  return { docs, rattaches, c, perdu };
}
async function lireDocuments(env, brut) {
  if (!env.SYLOB_REQUETE_DOCUMENTS) return { docs: null, souci: null };
  try {
    const { lignes, suite } = await requeteSylob(env, env.SYLOB_REQUETE_DOCUMENTS.trim()), { docs, c } = documentsSylob(lignes, reperes(brut));
    if (lignes.length && !c.fichier) throw new Refus('il manque la colonne IdentifiantDocument dans leur requête.');
    return { docs, souci: suite ? 'Documents incomplets : leur requête renvoie trop de lignes. Limitez-la, par exemple aux derniers mois.' : null };
  } catch (e) {
    if (!(e instanceof Refus)) throw e;
    return { docs: null, souci: 'Documents non affichés : ' + e.message };
  }
}
async function testerDocuments(env, brut) {
  if (!env.SYLOB_REQUETE_DOCUMENTS) return { absente: true };
  try {
    const { lignes, suite } = await requeteSylob(env, env.SYLOB_REQUETE_DOCUMENTS.trim()), rep = reperes(brut), { docs, rattaches, c, perdu } = documentsSylob(lignes, rep);
    const nb = t => Object.values(docs[t]).reduce((a, l) => a + l.length, 0);
    return { nombre: lignes.length, suite, recues: [...new Set(lignes.flatMap(Object.keys))], exemple: lignes[0],
      manquantes: lignes.length ? [[c.fichier, 'IdentifiantDocument'], [c.nom, 'NomDocument']].filter(([v]) => !v).map(([, n]) => n) : [],
      utilisees: [...c.liens, c.fichier, c.nom, c.nature, c.date].filter(Boolean), documents: { rattaches, perdus: lignes.length - rattaches, perdu, colonnes: rep.colonnes, liens: c.liens, c: nb('c'), b: nb('b'), f: nb('f') } };
  } catch (e) { if (!(e instanceof Refus)) throw e; return { erreur: e.message }; }
}
// Décrit les deux actions, sans rien écrire
async function testerFichiers(env, brut) {
  const essai = async fn => { try { return await fn(); } catch (e) { if (!(e instanceof Refus)) throw e; return { erreur: e.message }; } };
  const { results } = await env.DB.prepare('SELECT quand, commande, nom, taille, role, resultat FROM depots ORDER BY id DESC LIMIT 10').all();
  return {
    telecharger: env.SYLOB_ACTION_TELECHARGER ? await essai(async () => { await decrireTelechargement(env); return { bon: true }; }) : null,
    televerser: env.SYLOB_ACTION_TELEVERSER ? await essai(async () => { const { entite } = await decrireDepot(env); return { bon: true, entite, id: colonneIdCommande(brut.commandes || []) }; }) : null,
    historique: results,
  };
}
async function decrireTelechargement(env) {
  const d = await appelerAction(env, 'SYLOB_ACTION_TELECHARGER', 'describe');
  if (!d.schema?.properties?.idDocument) throw new Refus('Cette action n’est pas de type « Téléchargement d’un document de la GED ».', 502);
}
async function decrireDepot(env) {
  const d = await appelerAction(env, 'SYLOB_ACTION_TELEVERSER', 'describe'), a = d.action || {}, champs = d.schema?.properties || {}, requis = d.schema?.required || [];
  if (!champs.file) throw new Refus('Cette action n’est pas de type « Téléversement de document ».', 502);
  const entite = a.entity || champs.idInstanceEntite?.entity || '';
  if (!champs.idInstanceEntite || !/commande/i.test(entite) || /achat|fourn/i.test(entite)) throw new Refus(`Cette action ne dépose pas sur une commande client (entité : ${entite || 'aucune'}).`, 502);
  if (requis.includes('idNatureDocument') && !env.SYLOB_NATURE_DOCUMENT) throw new Refus('Cette action exige une nature de document. Ajoutez son identifiant dans SYLOB_NATURE_DOCUMENT.', 502);
  return { entite, nature: !!champs.idNatureDocument };
}

const TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', txt: 'text/plain', csv: 'text/csv',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', odt: 'application/vnd.oasis.opendocument.text', ods: 'application/vnd.oasis.opendocument.spreadsheet',
  ...Object.fromEntries(['dxf', 'dwg', 'stp', 'step', 'igs', 'iges', 'stl'].map(x => [x, 'application/octet-stream'])) };
const FICHIER_MAX = 10 * 1024 * 1024, DEPOTS_PAR_MINUTE = 10, DELAI_FICHIER = 60000;
const extension = n => (n.match(/\.([a-z0-9]{1,5})$/i)?.[1] || '').toLowerCase();
const nomPropre = v => String(v ?? '').normalize('NFC').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069;,:*?"<>|%#]/g, ' ').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');

// Seulement un document déjà affiché dans l'espace client : un identifiant deviné ne donne rien
function fichierJson(d) {
  const url = d.body?.file ?? d.file, i = typeof url === 'string' ? url.indexOf('base64,') : -1;
  if (i < 0) throw new Refus('La réponse ne contient pas de fichier.', 502);
  const tete = url.slice(0, i), t = atob(url.slice(i + 7)), octets = new Uint8Array(t.length);
  for (let k = 0; k < t.length; k++) octets[k] = t.charCodeAt(k);
  const nom = tete.match(/filename=([^;]+)/i)?.[1]?.replace(/[^\x20-\x7e]/g, '_');
  return new Response(octets, { headers: { 'content-type': tete.match(/^data:([\w.+-]+\/[\w.+-]+)/)?.[1] || 'application/octet-stream', ...(nom && { 'content-disposition': `attachment; filename="${nom}"` }) } });
}
async function telechargerDocument(env, f) {
  const { S } = await lireEtat(env), d = S.docs && Object.values(S.docs).flatMap(t => Object.values(t)).flat().find(x => x.f === f);
  if (S.source !== 'sylob' || !d || !env.SYLOB_ACTION_TELECHARGER) throw new Refus('Document introuvable.', 404);
  const r = await appelerAction(env, 'SYLOB_ACTION_TELECHARGER', 'executeDownload', { idDocument: f }, DELAI_FICHIER).catch(async e => {
    if (e.detail) {
      // Seconde voie de la documentation : le même fichier, en base64 dans du JSON
      try { return fichierJson(await appelerAction(env, 'SYLOB_ACTION_TELECHARGER', 'execute', { idDocument: f }, DELAI_FICHIER)); }
      catch (e2) { if (!(e2 instanceof Refus)) throw e2; e.detail += '\n\nSecond essai\n' + (e2.detail || e2.message) + '\n'; }
      const l = await requeteSylob(env, env.SYLOB_REQUETE_DOCUMENTS.trim()).then(x => x.lignes.find(l => Object.values(l).some(v => String(v ?? '').trim() === f))).catch(() => null);
      e.detail += `\nIdentifiant envoyé (idDocument) : ${f}${l ? `, lu dans la colonne ${Object.keys(l).filter(k => valeurs(l, k) === f).join(', ')}\nLigne de la requête des documents : ${JSON.stringify(l)}` : ''}`;
    }
    throw e;
  });
  if (!(r instanceof Response)) throw new Refus('Sylob n’a pas renvoyé de fichier.', 502);
  // Le nom donné par la requête peut ne pas avoir d'extension
  let nom = nomPropre(d.nom) || 'document';
  if (!(extension(nom) in TYPES)) {
    const type = (r.headers.get('content-type') || '').split(';')[0].trim(), autre = nomPropre((r.headers.get('content-disposition') || '').match(/filename="?([^";]+)/i)?.[1]);
    const ext = extension(autre) || Object.keys(TYPES).find(k => TYPES[k] === type && type !== 'application/octet-stream');
    if (ext && ext !== extension(nom)) nom += '.' + ext;
  }
  return { flux: r.body, nom, type: TYPES[extension(nom)] || 'application/octet-stream' };
}

function base64(octets) {
  if (octets.toBase64) return octets.toBase64();
  let t = ''; for (let i = 0; i < octets.length; i += 32766) t += btoa(String.fromCharCode(...octets.subarray(i, i + 32766)));
  return t;
}
// Le serveur Sylob refuse un nom de fichier accentué (InvalidPathException) : on n'envoie que des caractères simples
const nomSansAccent = v => nomPropre(v.replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/æ/g, 'ae').replace(/Æ/g, 'AE').replace(/ß/g, 'ss').replace(/[’‘]/g, "'").replace(/[–—]/g, '-').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '_'));
async function deposerDocument(env, id, req, role) {
  if (!env.SYLOB_ACTION_TELEVERSER) throw new Refus('Le dépôt de documents n’est pas activé.', 409);
  let nom; try { nom = nomPropre(decodeURIComponent(req.headers.get('x-nom') || '')); } catch { throw new Refus('Nom de fichier refusé.'); }
  const ext = extension(nom);
  if (!nom || nom.length > 120) throw new Refus('Le nom du fichier est vide ou trop long.');
  if (!TYPES[ext]) throw new Refus(`Ce type de fichier n’est pas accepté. Types possibles : ${Object.keys(TYPES).join(', ')}.`);
  const trop = () => { throw new Refus('Le fichier dépasse 10 Mo.', 413); };
  if (+req.headers.get('content-length') > FICHIER_MAX) trop();
  const db = env.DB, { S } = await lireEtat(env);
  if (S.source !== 'sylob' || !S.orders.some(x => String(x.id) === id)) throw new Refus('Commande introuvable.', 404);
  if ((await db.prepare('SELECT COUNT(*) AS n FROM depots WHERE quand > ?').bind(Date.now() - 60000).first()).n >= DEPOTS_PAR_MINUTE) throw new Refus('Trop de dépôts en peu de temps. Réessayez dans une minute.', 429);
  const octets = new Uint8Array(await req.arrayBuffer());
  if (octets.length > FICHIER_MAX) trop();
  if (!octets.length) throw new Refus('Ce fichier est vide.');
  const [{ lignes }, depot] = await Promise.all([requeteSylob(env, env.SYLOB_REQUETE_COMMANDES.trim()), decrireDepot(env)]);
  const siennes = lignesDe(lignes, id), interne = siennes.length && valeurs(siennes[0], colonneIdCommande(lignes));
  if (!siennes.length) throw new Refus('Commande introuvable.', 404);
  if (!interne) throw new Refus('Il manque la colonne IdentifiantCommande dans la requête des commandes.', 502);
  // Sylob refuse deux documents du même nom, toutes commandes confondues : le numéro de commande les distingue
  const complet = nomSansAccent(nom.startsWith(id) ? nom : `${id}_${nom}`);
  const corps = { idInstanceEntite: interne, ...(depot.nature && env.SYLOB_NATURE_DOCUMENT && { idNatureDocument: env.SYLOB_NATURE_DOCUMENT.trim() }), file: `data:${TYPES[ext]};charset=UTF-8;filename=${complet};base64,${base64(octets)}` };
  const { id: trace } = await db.prepare("INSERT INTO depots (quand, commande, nom, taille, role, resultat) VALUES (?, ?, ?, ?, ?, 'réponse inconnue') RETURNING id").bind(Date.now(), id, complet, octets.length, role).first();
  const conclure = v => db.prepare('UPDATE depots SET resultat = ? WHERE id = ?').bind(v, trace).run();
  try { await appelerAction(env, 'SYLOB_ACTION_TELEVERSER', 'execute', corps, DELAI_FICHIER); }
  catch (e) {
    if (e instanceof Refus && /ne répond pas|injoignable/.test(e.message)) { e.message = 'Sylob n’a pas répondu à temps. Le document a peut-être été déposé : vérifiez dans quelques secondes.'; throw e; }
    if (e instanceof Refus) await conclure('refusé : ' + e.message);
    if (e.detail) e.detail += `\nIdentifiant de commande envoyé (idInstanceEntite) : ${interne}, lu dans la colonne ${colonneIdCommande(lignes)}\nEntité de l’action : ${depot.entite}\nNature de document : ${corps.idNatureDocument || (depot.nature ? 'acceptée par l’action, non envoyée' : 'non demandée')}\nFichier : ${complet}, ${TYPES[ext]}, ${octets.length} octets`;
    if (/existe d[ée]j/i.test(e.message)) throw new Refus(`Un document nommé « ${complet} » existe déjà. Renommez votre fichier, puis déposez-le à nouveau.`, 409);
    throw e;
  }
  await conclure('déposé');
  // Relit Sylob sans attendre les 10 secondes, pour montrer le document
  await db.prepare('UPDATE sylob SET lu = 0 WHERE id = 1').run();
  return { nom: complet, interne };
}

async function testerSylob(env) {
  const reglages = manquesSylob(env);
  // Les noms seulement, jamais les valeurs : aide à repérer une faute de frappe
  if (reglages.length) return { reglages, vus: Object.keys(env).filter(k => /sylob/i.test(k)).sort() };
  try { await jetonSylob(env); } catch (e) { if (!(e instanceof Refus)) throw e; return { acces: e.message }; }
  const tests = {}, brut = {};
  let lienCommandes = null, idsCommandes = new Set(), lienLivraisons = null, idsLivraisons = new Set();
  for (const [nom, code] of [['commandes', env.SYLOB_REQUETE_COMMANDES], ['livraisons', env.SYLOB_REQUETE_LIVRAISONS], ['factures', codeFactures(env)]]) {
    if (!code) { tests[nom] = { absente: true }; continue; }
    try {
      const { lignes, suite } = await requeteSylob(env, code.trim());
      const recues = [...new Set(lignes.flatMap(Object.keys))];
      brut[nom] = lignes;
      if (nom === 'livraisons') {
        const c = colonnesLivraison(lignes);
        if (lienLivraisons = c.ligne) idsLivraisons = new Set(lignes.map(l => String(l[c.ligne] ?? '').trim()).filter(Boolean));
        tests[nom] = {
          nombre: lignes.length, suite, recues, exemple: lignes[0],
          manquantes: lignes.length ? Object.keys(ATTENDUES).filter(k => !c[k]).map(k => ATTENDUES[k]) : [],
          utilisees: Object.values(c).filter(Boolean), lien: lienCommandes ? null : 'IdentifiantInterneLigne dans la requête des commandes', a: 'commande',
          rattachees: lignes.filter(l => idsCommandes.has(String(l[c.lien] ?? '').trim())).length,
        };
        continue;
      }
      if (nom === 'factures') {
        const c = colonnesFacture(lignes), { somme } = facturesSylob(lignes);
        tests[nom] = {
          nombre: lignes.length, suite, recues, exemple: lignes[0], manquantes: lignes.length ? manquesFacture(c) : [],
          utilisees: Object.values(c).filter(Boolean), lien: lienLivraisons ? null : 'l’identifiant de ligne de livraison dans la requête des livraisons', a: 'livraison',
          rattachees: lignes.filter(l => idsLivraisons.has(String(l[c.lien] ?? '').trim())).length,
          somme: !!(c.ttc ? somme.ttc : somme.ht),
          reglements: c.regle ? [...new Set(lignes.map(l => String(l[c.regle] ?? '')))].slice(0, 20).map(v => [v, reglement(v)]) : [],
        };
        continue;
      }
      if (nom === 'commandes' && (lienCommandes = colonneLien(lignes))) idsCommandes = new Set(lignes.map(l => String(l[lienCommandes] ?? '').trim()).filter(Boolean));
      tests[nom] = {
        nombre: lignes.length, suite, recues,
        manquantes: lignes.length ? COLONNES[nom].filter(c => !recues.includes(c) && !(c === 'Etat' && ETATS_SEPARES.every(e => recues.includes(e)))) : [],
        etats: nom === 'commandes' ? [...new Map(lignes.map(etatLigne).filter(e => e.etat).map(e => [e.etat, e.partiel ? 'p' : e.st]))].slice(0, 20) : undefined,
        exemple: lignes[0],
      };
    } catch (e) { if (!(e instanceof Refus)) throw e; tests[nom] = { erreur: e.message }; }
  }
  tests.documents = await testerDocuments(env, brut);
  return { tests, ecriture: await testerEcriture(env, tests.commandes), fichiers: await testerFichiers(env, brut) };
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
  if (l.Etat || !ETATS_SEPARES.some(e => e in l)) {
    const st = classerEtat(l.Etat);
    return { etat: String(l.Etat ?? ''), st, partiel: st === 1 && /partiel.*livr|livr.*partiel/.test(sansAccent(l.Etat)) };
  }
  const [production, livraison, facturation] = ETATS_SEPARES.map(e => avancement(l[e]));
  const lancee = avancement(l.ProductionLancee ?? l.RevueCommande);
  const etat = `${'ProductionLancee' in l ? 'Production lancée : ' + (l.ProductionLancee || '-') : 'Revue : ' + (l.RevueCommande || '-')}, production terminée : ${l.EtatProduction || '-'}, livraison : ${l.EtatLivraison || '-'}, facturation : ${l.EtatFacturation || '-'}`;
  if ([lancee, production, livraison, facturation].includes(null)) return { etat, st: null, partiel: false };
  // Une ligne facturée avant d'être livrée reste affichée selon sa livraison
  return { etat, st: livraison === 2 ? (facturation === 2 ? 3 : 2) : livraison || production || lancee ? 1 : 0, partiel: livraison === 1 };
}
// Les quantités réellement livrées précisent l'état. Une ligne que Sylob dit terminée le reste, même livrée en moins.
function preciser(e, l, qty, livs) {
  if (!livs) return { ...e, liv: null, livs: [] };
  const liv = !livs.length ? 0 : livs.every(x => x.qty === null) ? null : Math.round(livs.reduce((a, x) => a + (x.qty || 0), 0) * 1e6) / 1e6;
  if (e.st === null || e.st > 1 || !(liv > 0)) return { ...e, liv, livs };
  if (qty !== null && liv >= qty) return { ...e, st: avancement(l.EtatFacturation) === 2 && l.EtatFacturation ? 3 : 2, partiel: false, liv, livs };
  return { ...e, st: 1, partiel: true, liv, livs };
}
const nombreSylob = v => { const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[\s\u00a0\u202f]/g, '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
function dateSylob(v) {
  if (v === null || v === undefined || v === '') return null;
  const t = String(v); let m;
  if ((m = t.match(/^(\d{4})-(\d\d)-(\d\d)/))) return `${m[1]}-${m[2]}-${m[3]}`;
  if ((m = t.match(/^(\d\d)\/(\d\d)\/(\d{4})/))) return `${m[3]}-${m[2]}-${m[1]}`;
  return /^\d{12,13}$/.test(t) ? new Date(+t).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' }) : null;
}
function commandesSylob(lignes, livraisons = null, parLivraison = null) {
  const par = new Map(), lien = livraisons && colonneLien(lignes);
  const comm = colonneCommentaire(lignes), creation = trouver(lignes, [/^date.*crea/], [/^date.*(commande|cde)/, /livr|prev|demand|souhait/]), crees = new Map();
  for (const l of lignes) {
    const id = String(l.NumeroCommande ?? '').trim();
    if (!id) continue;
    if (!par.has(id)) { par.set(id, []); crees.set(id, dateSylob(l[creation])); }
    const qty = nombreSylob(l.Quantite);
    const e = preciser(etatLigne(l), l, qty, livraisons && (livraisons.get(String(l[lien] ?? '').trim()) || []));
    // fac : factures de cette livraison, null si la requête ne permet pas de le savoir
    e.livs = e.livs.map(({ id, ...x }) => ({ ...x, fac: parLivraison && id ? (parLivraison.get(id) || []).map(f => f.id) : null }));
    if (e.st === 2 && e.livs.length && e.livs.every(x => x.fac?.length)) e.st = 3;
    par.get(id).push({
      n: String(l.NumeroLigne ?? ''), po: String(l.ReferenceAchat ?? ''), ref: String(l.CodeArticle ?? ''), des: String(l.Designation ?? '') || String(l.CodeArticle ?? '') || 'Article',
      qty, price: nombreSylob(l.PrixUnitaireHT), due: dateSylob(l.DateLivraison), ...e,
    });
  }
  return [...par].map(([id, ls]) => {
    const etapes = ls.map(l => l.st), connu = etapes.every(e => e !== null), min = Math.min(...etapes), max = Math.max(...etapes);
    // Une commande n'est livrée que si toutes ses lignes le sont
    const st = !connu ? null : min === 0 && max > 0 ? 1 : min;
    // Au moins une livraison, mais pas tout : la commande est livrée en partie
    const partiel = st === 1 && ls.some(l => l.partiel || l.st > 1);
    const part = l => l.st > 1 ? 1 : l.partiel ? (l.liv > 0 && l.qty ? Math.min(l.liv / l.qty, 1) : 0.5) : 0;
    const faites = ls.flatMap(l => l.livs.map(x => x.date)).filter(Boolean).sort();
    const dates = ls.filter(l => l.due && (st > 1 || !(l.st > 1))).map(l => l.due).sort();
    return {
      // com : commentaire général, null si la requête ne le donne pas
      id, com: comm ? commentaireDe(lignes, comm, id) : null, cree: crees.get(id), partiel, part: partiel ? Math.round(ls.reduce((a, l) => a + part(l), 0) / ls.length * 100) : null, po: ls[0].po, ref: ls.map(l => l.ref).join(' '), st, etat: [...new Set(ls.map(l => l.etat).filter(Boolean))].join(', '),
      des: ls[0].des + (ls.length > 1 ? ` et ${ls.length - 1} autre${ls.length > 2 ? 's' : ''} ligne${ls.length > 2 ? 's' : ''}` : ''),
      qty: ls.length === 1 ? ls[0].qty : null, due: (st > 1 ? faites.at(-1) || dates.at(-1) : dates[0]) || null,
      total: ls.every(l => l.qty !== null && l.price !== null) ? Math.round(ls.reduce((a, l) => a + l.qty * l.price, 0) * 100) / 100 : null,
      lignes: ls, docs: [],
    };
    // Les plus récentes d'abord, avant de couper la liste
  }).sort((a, b) => (b.cree || '').localeCompare(a.cree || '') || b.id.localeCompare(a.id, 'fr', { numeric: true })).slice(0, COMMANDES_MAX);
}

// Une facture peut couvrir plusieurs commandes, retrouvées par les livraisons
const FACTURES_MAX = 300;
function assembler(orders, liste) {
  const cdes = new Map((liste || []).map(f => [f.id, new Set(f.cdes)]));
  for (const o of orders) for (const l of o.lignes) for (const x of l.livs) for (const id of x.fac || []) cdes.get(id)?.add(o.id);
  return { orders, invoices: liste && liste.slice(0, FACTURES_MAX).map(f => ({ ...f, cdes: [...cdes.get(f.id)] })) };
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
    if (m.length) throw new Refus('Des réglages Sylob manquent. L’onglet Liaison, côté ERP, dit lesquels.');
    const { lignes, suite } = await requeteSylob(env, env.SYLOB_REQUETE_COMMANDES.trim()), [lv, fa] = await Promise.all([lireLivraisons(env, lignes), lireFactures(env)]);
    const doc = await lireDocuments(env, { commandes: lignes, livraisons: lv.lignes, factures: fa.lignes });
    donnees = JSON.stringify({ ...assembler(commandesSylob(lignes, lv.livraisons, fa.parLivraison), fa.liste), docs: doc.docs });
    erreur = [suite && 'Commandes incomplètes : leur requête renvoie trop de lignes. Limitez-la, par exemple aux derniers mois.', lv.souci, fa.souci, doc.souci].filter(Boolean).join(' ') || null;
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
  const quand = l.bon && l.bon < l.lu ? ` Dernière lecture réussie le ${new Date(l.bon).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' })}.` : '';
  // Avant la version 1.5.0, seule la liste des commandes était gardée
  const lu = JSON.parse(l.donnees || '[]'), { orders, invoices, docs } = Array.isArray(lu) ? { orders: lu, invoices: null } : lu;
  return { version, S: { ...S, orders, invoices: invoices || [], factures: !!invoices, ecriture: !!env.SYLOB_ACTION_COMMENTAIRE, docs: docs || null, telecharger: !!env.SYLOB_ACTION_TELECHARGER, deposer: !!env.SYLOB_ACTION_TELEVERSER, quotes: [], alerte: l.erreur ? l.erreur + quand : l.donnees ? null : 'Première lecture de Sylob en cours.' } };
}

/* ---------- Choix des requêtes et des actions, dans l'onglet Liaison ---------- */
// Seulement des codes : l'adresse, l'identifiant et le secret restent dans Cloudflare
const USAGES = {
  SYLOB_REQUETE_COMMANDES: ['requete', 'Commandes'],
  SYLOB_REQUETE_LIVRAISONS: ['requete', 'Livraisons'],
  SYLOB_REQUETE_FACTURES: ['requete', 'Factures'],
  SYLOB_REQUETE_DOCUMENTS: ['requete', 'Documents'],
  SYLOB_ACTION_COMMENTAIRE: ['action', 'Modifier le commentaire', /modif/],
  SYLOB_ACTION_TELECHARGER: ['action', 'Télécharger un document', /telecharg/],
  SYLOB_ACTION_TELEVERSER: ['action', 'Déposer un document', /televers/],
  SYLOB_CATALOGUE_REQUETES: ['catalogue', 'Liste des requêtes'],
  SYLOB_CATALOGUE_ACTIONS: ['catalogue', 'Liste des actions'],
};
async function lireChoix(db) {
  const l = await db.prepare("SELECT valeur FROM reglages WHERE nom = 'choix_sylob'").first(), d = JSON.parse(l?.valeur || '{}');
  return Object.fromEntries(Object.entries(d).filter(([k, v]) => k in USAGES && v));
}
const avecChoix = async env => ({ ...env, ...await lireChoix(env.DB) });

function lignesCatalogue(lignes) {
  const code = trouver(lignes, [/^code/, /type|entite|nature/], [/^(id|identifiant|numero|num)/, /type|entite|interne|technique/], [/code/, /type|entite|nature/]);
  if (lignes.length && !code) throw new Refus('Il manque la colonne Code dans cette liste.');
  const reste = lignes.map(l => Object.fromEntries(Object.entries(l).filter(([k]) => k !== code)));
  const c = { libelle: trouver(reste, [/^(libelle|nom|intitule|designation|titre)/, /type|entite/], [/^description/]), type: trouver(reste, [/type/, /^id/]), entite: trouver(reste, [/entite/, /^id/]) };
  const vus = new Set();
  return lignes.map(l => ({ code: valeurs(l, code), libelle: valeurs(l, c.libelle), type: valeurs(l, c.type), entite: valeurs(l, c.entite) }))
    .filter(x => /^[\w-]+$/.test(x.code) && !vus.has(x.code) && vus.add(x.code)).sort((a, b) => (a.libelle || a.code).localeCompare(b.libelle || b.code, 'fr'));
}
// Ce que l'écran de choix affiche. La valeur d'un secret Cloudflare n'est jamais envoyée, seulement son existence.
async function catalogueSylob(envCloudflare) {
  const env = await avecChoix(envCloudflare), choix = await lireChoix(env.DB), listes = {}, erreurs = {};
  await Promise.all([['requete', 'SYLOB_CATALOGUE_REQUETES'], ['action', 'SYLOB_CATALOGUE_ACTIONS']].map(async ([genre, nom]) => {
    if (!env[nom]) return;
    try { const { lignes, suite } = await requeteSylob(env, env[nom].trim()); listes[genre] = lignesCatalogue(lignes); if (suite) erreurs[nom] = 'Liste incomplète : elle renvoie trop de lignes.'; }
    catch (e) { if (!(e instanceof Refus)) throw e; erreurs[nom] = e.message; }
  }));
  return Object.entries(USAGES).map(([nom, [genre, titre, type]]) => {
    const l = listes[genre] || [], bons = type ? l.filter(x => type.test(sansAccent(x.type + ' ' + (x.type ? '' : x.libelle)))) : l;
    return { nom, genre, titre, code: choix[nom] || '', cloudflare: !!(nom === 'SYLOB_REQUETE_FACTURES' ? codeFactures(envCloudflare) : envCloudflare[nom]), options: bons.length ? bons : l, erreur: erreurs[nom] || '' };
  });
}
// Essaie le code avant de le garder. Rien n'est écrit dans Sylob.
async function verifierChoix(env, nom, code) {
  const e = { ...env, [nom]: code }, souci = s => { if (s) throw new Refus(s[0].toUpperCase() + s.slice(1)); };
  if (nom === 'SYLOB_ACTION_COMMENTAIRE') return champCommentaire(e);
  if (nom === 'SYLOB_ACTION_TELECHARGER') return decrireTelechargement(e);
  if (nom === 'SYLOB_ACTION_TELEVERSER') return decrireDepot(e);
  if (nom === 'SYLOB_REQUETE_LIVRAISONS') return lireLivraisons(e, []).then(r => souci(!r.livraisons && r.souci));
  if (nom === 'SYLOB_REQUETE_FACTURES') return lireFactures(e).then(r => souci(!r.liste && r.souci));
  const { lignes } = await requeteSylob(e, code);
  if (nom.startsWith('SYLOB_CATALOGUE')) return lignesCatalogue(lignes);
  if (nom === 'SYLOB_REQUETE_COMMANDES' && lignes.length && !lignes.some(l => l.NumeroCommande)) throw new Refus('Cette requête ne donne pas de colonne NumeroCommande.');
  if (nom === 'SYLOB_REQUETE_DOCUMENTS' && lignes.length && !colonnesDocument(lignes, reperes({})).fichier) throw new Refus('Cette requête ne donne pas l’identifiant des documents.');
}
// Garde les choix valables, et renvoie le motif des autres
async function garderChoix(envCloudflare, demande) {
  if (!demande || typeof demande !== 'object' || Object.keys(demande).some(k => !(k in USAGES) || typeof demande[k] !== 'string')) throw new Refus('Format refusé.');
  const db = envCloudflare.DB, env = await avecChoix(envCloudflare), choix = await lireChoix(db), refus = {};
  const m = manquesSylob({ ...env, SYLOB_REQUETE_COMMANDES: 'x' });
  if (m.length) throw new Refus('Il manque d’abord dans Cloudflare : ' + m.join(', ') + '.');
  await jetonSylob(env);
  let change = false;
  for (const [nom, v] of Object.entries(demande)) {
    const code = v.trim();
    if (code === (choix[nom] || '')) continue;
    try {
      if (code && !/^[\w-]{1,80}$/.test(code)) throw new Refus('Un code ne contient que des lettres, chiffres, tirets et soulignés.');
      if (code) await verifierChoix(env, nom, code);
      if (code) choix[nom] = code; else delete choix[nom];
      change = true;
    } catch (e) { if (!(e instanceof Refus)) throw e; refus[nom] = e.message; }
  }
  if (change) await db.batch([
    db.prepare("INSERT INTO reglages VALUES ('choix_sylob', ?1) ON CONFLICT(nom) DO UPDATE SET valeur = ?1").bind(JSON.stringify(choix)),
    db.prepare('UPDATE sylob SET lu = 0 WHERE id = 1'), db.prepare('UPDATE etat SET version = version + 1 WHERE id = 1'),
  ]);
  return refus;
}
