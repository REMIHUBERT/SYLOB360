import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTestHarness } from 'wrangler';

// Faux Sylob avec une action « Modification de données », d'après la documentation de l'API Actions
let com = { C1: 'Livrer quai 2', C2: '', C3: 'Fini' }, mode = 'normal', entite = 'CommandeVente';
const ecrits = [], scopes = [];
const faux = http.createServer(async (q, r) => {
  let corps = ''; for await (const c of q) corps += c;
  const chemin = new URL(q.url, 'http://x').pathname, dire = (s, o) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); };
  if (chemin === '/token') { const s = new URLSearchParams(corps).get('scope'); scopes.push(s); return dire(200, { access_token: /rest_write/.test(s) ? 'ECRIRE' : 'LIRE', expires_in: 3600 }); }
  const l = (n, etat) => ({ ligneResultatWS: { NumeroCommande: n, IdentifiantCommande: 'id-' + n, NumeroLigne: '1', CodeArticle: 'X', Designation: 'Pièce', Quantite: '2', PrixUnitaireHT: '3', DateLivraison: '04/01/2027', Etat: etat, ...(mode === 'sans-colonne' ? {} : { CommentaireGeneral: com[n] }) } });
  if (chemin === '/rest/query/QRY_C/resultat') return dire(200, { resultatQueryWS: [l('C1', 'Lancée'), l('C1', 'Lancée'), l('C2', 'Saisie'), l('C3', 'Livrée')] });
  if (q.headers.authorization !== 'Bearer ECRIRE') return dire(401, {});
  if (mode === 'licence') return dire(403, {});
  const status = { success: true, messages: ['Le traitement a été réalisé avec succès.'] };
  if (chemin === '/rest/v2/action/Sylob_Action_049/describe') return dire(200, { action: { code: 'Sylob_Action_049', type: 'ModificationDonnee', entity: entite }, status, schema: { type: 'object', properties: { listeInstance: { type: 'array', items: { type: 'object', required: ['identifiant'], properties: {
    identifiant: { type: 'string', title: 'Identifiant (Id technique , Numéro)' }, commentaireLivraison: { type: 'string', title: 'Commentaire de livraison' }, commentaire: { type: 'string', title: 'Commentaire général', maxLength: 50 } } } } } } });
  if (chemin === '/rest/v2/action/Sylob_Action_049/execute' && q.method === 'POST') {
    ecrits.push(JSON.parse(corps));
    if (mode === 'verrou') return dire(200, { status: { success: false, warnings: ['Élément en cours de modification par "DUPOND".'] } });
    const i = ecrits.at(-1).listeInstance[0]; com[i.identifiant.slice(3)] = i.commentaire;
    return dire(200, { status });
  }
  dire(404, { errors: [{ message: 'introuvable' }] });
});
await new Promise(f => faux.listen(0, '127.0.0.1', f));
const base = `http://127.0.0.1:${faux.address().port}`;
const commun = { MOT_DE_PASSE: 'code-de-test-1', CODE_CLIENT: 'invite-1', SYLOB_URL: base, SYLOB_IDENTIFIANT: 'id', SYLOB_SECRET: 's', SYLOB_POOL: base + '/token', SYLOB_SOCIETE: 'demo', SYLOB_REQUETE_COMMANDES: 'QRY_C' };
const ouvrir = secrets => createTestHarness({ workers: [{ configPath: new URL('../wrangler.jsonc', import.meta.url), secrets }] });
const actif = ouvrir({ ...commun, SYLOB_ACTION_COMMENTAIRE: ' Sylob_Action_049\n' }), inactif = ouvrir(commun);
await Promise.all([actif.listen(), inactif.listen()]);
after(async () => { await Promise.all([actif.close(), inactif.close()]); faux.close(); });

async function entrer(s, code) {
  const c = await s.fetch('/connexion', { method: 'POST', body: 'code=' + code, headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' }), cookie = c.headers.get('set-cookie').split(';')[0];
  return async (p, b) => { const r = await s.fetch('/api/' + p, { method: b ? 'POST' : 'GET', body: b && JSON.stringify(b), headers: { cookie, 'content-type': 'application/json' } }); return { statut: r.status, ...await r.json() }; };
}
const erp = await entrer(actif, 'code-de-test-1'), client = await entrer(actif, 'invite-1');
await erp('erp/source', { source: 'sylob' });
const ecrire = (api, id, texte, avant) => api(`commandes/${id}/commentaire`, { texte, avant });

test('sans le secret, rien n’est modifiable et Sylob ne reçoit rien', async () => {
  const api = await entrer(inactif, 'code-de-test-1');
  const { S } = await api('erp/source', { source: 'sylob' });
  assert.deepEqual([S.ecriture, S.orders.find(o => o.id === 'C1').com], [false, 'Livrer quai 2']);
  assert.equal((await ecrire(api, 'C1', 'x', 'Livrer quai 2')).statut, 409);
  assert.equal(ecrits.length, 0);
  assert.ok(!scopes.some(s => /rest_write/.test(s)), 'droit d’écriture jamais demandé');
});
test('le test de liaison décrit l’action sans écrire', async () => {
  const { ecriture } = await erp('erp/liaison', {});
  assert.deepEqual([ecriture.cle, ecriture.max, ecriture.id, ecriture.colonne], ['commentaire', 50, 'IdentifiantCommande', 'CommentaireGeneral']);
  assert.equal(ecrits.length, 0);
});
test('le client modifie le commentaire, un seul champ part vers Sylob', async () => {
  const r = await ecrire(client, 'C1', '  Livrer quai 3\r\navant 10 h ', 'Livrer quai 2');
  assert.equal(r.statut, 200);
  assert.deepEqual(ecrits, [{ listeInstance: [{ identifiant: 'id-C1', commentaire: 'Livrer quai 3\navant 10 h' }] }]);
  assert.equal(r.S.orders.find(o => o.id === 'C1').com, 'Livrer quai 3\navant 10 h');
  assert.equal(r.S.log, undefined);
  const { ecriture: { historique: [h] } } = await erp('erp/liaison', {});
  assert.deepEqual([h.commande, h.avant, h.apres, h.role, h.resultat], ['C1', 'Livrer quai 2', 'Livrer quai 3\navant 10 h', 'client', 'enregistré']);
  assert.match((await erp('etat')).S.log[0].txt, /commentaire de la commande C1/);
});
test('un commentaire changé dans Sylob n’est pas écrasé, et le nouveau s’affiche', async () => {
  const n = ecrits.length; com.C2 = 'Note de l’atelier';
  assert.equal((await ecrire(client, 'C2', 'Le mien', '')).statut, 409);
  assert.equal(ecrits.length, n);
  assert.equal((await client('etat')).S.orders.find(o => o.id === 'C2').com, 'Note de l’atelier');
});
test('commande livrée, inconnue, texte trop long ou mis en forme : refus sans écriture', async () => {
  const n = ecrits.length;
  assert.equal((await ecrire(client, 'C3', 'x', 'Fini')).statut, 409);
  assert.equal((await ecrire(client, 'C9', 'x', '')).statut, 404);
  assert.equal((await ecrire(client, 'C2', 'x'.repeat(51), com.C2)).statut, 400);
  com.C2 = '<p>Gras</p>'; assert.equal((await ecrire(client, 'C2', 'x', com.C2)).statut, 409); com.C2 = '';
  assert.equal((await client('commandes/C2/commentaire', { texte: 'x' })).statut, 400);
  assert.equal(ecrits.length, n);
});
test('un refus de Sylob est expliqué côté ERP, sans détail pour le client', async () => {
  mode = 'verrou';
  assert.match((await ecrire(erp, 'C2', 'x', '')).erreur, /DUPOND/);
  assert.doesNotMatch((await ecrire(client, 'C2', 'x', '')).erreur, /DUPOND/);
  mode = 'licence'; assert.match((await ecrire(erp, 'C2', 'x', '')).erreur, /licence/);
  mode = 'sans-colonne'; assert.match((await ecrire(erp, 'C2', 'x', '')).erreur, /CommentaireGeneral/);
  mode = 'normal'; assert.equal(com.C2, '');
});
test('une action sur les commandes fournisseur est refusée', async () => {
  const n = ecrits.length; entite = 'CommandeAchat';
  assert.match((await ecrire(erp, 'C2', 'x', '')).erreur, /commandes client/);
  assert.equal(ecrits.length, n); entite = 'CommandeVente';
});
