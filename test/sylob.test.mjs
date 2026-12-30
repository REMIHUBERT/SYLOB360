import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTestHarness } from 'wrangler';

// Faux Sylob : authentification et deux requêtes, d'après la documentation publique
const vus = [];
let mode = 'normal';
const faux = http.createServer(async (q, r) => {
  let corps = ''; for await (const c of q) corps += c;
  const u = new URL(q.url, 'http://x'); vus.push({ chemin: u.pathname, params: u.searchParams, entetes: q.headers, corps: new URLSearchParams(corps) });
  const dire = (s, o, h = {}) => { r.writeHead(s, { 'content-type': 'application/json', ...h }); r.end(JSON.stringify(o)); };
  if (u.pathname === '/token') return mode === 'refus' ? dire(400, { error: 'invalid_client' }) : dire(200, { access_token: 'JETON', expires_in: 3600 });
  if (q.headers.authorization !== 'Bearer JETON') return dire(401, {});
  if (mode === '401') return dire(401, {});
  if (mode === 'quota') return dire(429, {}, { 'retry-after': '10' });
  if (u.pathname === '/rest/query/QRY_C/resultat') {
    const l = n => ({ NumeroCommande: n, NumeroLigne: 1, ReferenceAchat: 'A', CodeArticle: 'X', Designation: 'Pièce', Quantite: 2, PrixUnitaireHT: 3.5, DateLivraison: '2027-01-04', Etat: n === 'C1' ? 'Lancée' : 'Livrée' });
    return u.searchParams.get('pagingToken') ? dire(200, { resultatQueryWS: l('C2') }, { 'paging-status': 'OVER' }) : dire(200, { resultatQueryWS: [l('C1')] }, { 'paging-status': 'IN_PROGRESS', 'paging-token': 'P2' });
  }
  if (u.pathname === '/rest/query/QRY_F/resultat') return dire(200, { resultats: { resultatQueryWS: [{ '@NumeroFacture': 'F1' }] } });
  dire(404, {});
});
await new Promise(f => faux.listen(0, '127.0.0.1', f));
const base = `http://127.0.0.1:${faux.address().port}`;
const commun = { MOT_DE_PASSE: 'code-de-test-1', CODE_CLIENT: 'invite-1', SYLOB_URL: base + '/', SYLOB_IDENTIFIANT: 'id', SYLOB_SECRET: 'secret-tres-prive', SYLOB_POOL: base + '/token', SYLOB_REQUETE_COMMANDES: 'QRY_C', SYLOB_REQUETE_FACTURES: 'QRY_F' };
const ouvrir = secrets => createTestHarness({ workers: [{ configPath: new URL('../wrangler.jsonc', import.meta.url), secrets }] });
const cloud = ouvrir({ ...commun, SYLOB_SOCIETE: 'demo' }), forterro = ouvrir({ ...commun, SYLOB_APPLICATION: ' cible\n', SYLOB_SECRET: 'secret-tres-prive ' }), vide = ouvrir({ MOT_DE_PASSE: 'code-de-test-1' }), partiel = ouvrir({ MOT_DE_PASSE: 'code-de-test-1', SYLOB_URL_: 'x', SYLOB_SECRET: 'secret-tres-prive' });
await Promise.all([cloud, forterro, vide, partiel].map(s => s.listen()));
after(async () => { await Promise.all([cloud, forterro, vide, partiel].map(s => s.close())); faux.close(); });

async function tester(s, code = 'code-de-test-1') {
  const c = await s.fetch('/connexion', { method: 'POST', body: new URLSearchParams({ code }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  const r = await s.fetch('/api/erp/liaison', { method: 'POST', body: '{}', headers: { cookie: c.headers.get('set-cookie').split(';')[0], 'content-type': 'application/json' } });
  const texte = await r.text();
  assert.ok(!/secret-tres-prive|JETON/.test(texte), 'aucun secret dans la réponse');
  return { statut: r.status, ...JSON.parse(texte) };
}

test('sans réglage, le test dit ce qui manque', async () => assert.ok((await tester(vide)).reglages.includes('SYLOB_URL')));
test('les réglages vus sont listés par leur nom seulement', async () => {
  const r = await tester(partiel);
  assert.deepEqual(r.vus, ['SYLOB_SECRET', 'SYLOB_URL_']);
});
test('un invité ne peut pas tester la liaison', async () => assert.equal((await tester(cloud, 'invite-1')).statut, 403));
test('Cloud : refus d’authentification expliqué', async () => { mode = 'refus'; assert.match((await tester(cloud)).acces, /refuse la connexion \(code 400, invalid_client\)/); mode = 'normal'; });
test('Cloud : lecture, pages suivantes et colonnes manquantes', async () => {
  vus.length = 0;
  const { tests } = await tester(cloud);
  assert.equal(vus[0].corps.get('scope'), 'ClientExterne/rest_read ERP/demo');
  assert.equal(vus[0].entetes.authorization, 'Basic ' + btoa('id:secret-tres-prive'));
  assert.equal(vus[1].params.get('structureDonnee'), '2');
  assert.equal(vus[1].entetes.accept, 'application/json');
  assert.equal(tests.commandes.nombre, 2);
  assert.deepEqual(tests.commandes.manquantes, []);
  assert.deepEqual(tests.commandes.etats, [['Lancée', 1], ['Livrée', 2]]);
  assert.equal(tests.factures.nombre, 1);
  assert.ok(tests.factures.manquantes.includes('TotalHT ou TotalTTC') && !tests.factures.manquantes.includes('NumeroFacture'));
});
test('MyForterro : application appelée transmise', async () => {
  vus.length = 0;
  assert.equal((await tester(forterro)).tests.commandes.nombre, 2);
  assert.equal(vus[0].corps.get('application'), 'cible');
  assert.equal(vus[0].corps.get('client_id'), 'id');
});
test('les écrans affichent les commandes Sylob, en lecture seule', async () => {
  const c = await cloud.fetch('/connexion', { method: 'POST', body: 'code=code-de-test-1', headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' });
  const cookie = c.headers.get('set-cookie').split(';')[0];
  const api = async (p, b) => { const r = await cloud.fetch('/api/' + p, { method: b ? 'POST' : 'GET', body: b && JSON.stringify(b), headers: { cookie, 'content-type': 'application/json' } }); return { statut: r.status, ...await r.json() }; };
  const avant = await api('etat');
  const { S, version } = await api('erp/source', { source: 'sylob' });
  assert.ok(version > avant.version);
  assert.deepEqual(S.orders.map(o => [o.id, o.st, o.total, o.due]), [['C2', 2, 7, '2027-01-04'], ['C1', 1, 7, '2027-01-04']]);
  assert.deepEqual([S.factures, S.invoices.map(f => f.id), S.quotes.length], [true, ['F1'], 0]);
  vus.length = 0;
  await Promise.all([api('etat'), api('etat'), api('etat')]);
  assert.equal(vus.length, 0, 'pas de nouvel appel à Sylob avant 10 secondes');
  assert.equal((await api('commandes', { ref: 'SP-4405', qty: 1, due: '2090-01-02', po: 'x' })).statut, 409);
  assert.equal((await api('erp/source', { source: 'fictif' })).S.orders.length, 8);
  mode = 'quota';
  assert.match((await api('erp/source', { source: 'sylob' })).S.alerte, /limite/);
  mode = 'normal';
  await api('erp/source', { source: 'fictif' });
});
test('refus de Sylob distingué de celui de MyForterro', async () => { mode = '401'; assert.match((await tester(forterro)).tests.commandes.erreur, /Sylob la refuse/); mode = 'normal'; });
test('quota dépassé expliqué', async () => { mode = 'quota'; assert.match((await tester(cloud)).tests.commandes.erreur, /10 secondes/); mode = 'normal'; });
