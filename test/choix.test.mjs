import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTestHarness } from 'wrangler';

const faux = http.createServer(async (q, r) => {
  for await (const _ of q);
  const chemin = new URL(q.url, 'http://x').pathname, dire = (s, o) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); }, lignes = l => dire(200, { resultatQueryWS: l.map(ligneResultatWS => ({ ligneResultatWS })) });
  const cde = n => ({ NumeroCommande: n, IdentifiantCommande: 'cde-0001', IdentifiantInterneLigne: 'lc-0001', NumeroLigne: '1', CodeArticle: 'X', Designation: 'Pièce', Quantite: '2', PrixUnitaireHT: '3', DateLivraison: '04/01/2027', Etat: 'Lancée' });
  if (chemin === '/token') return dire(200, { access_token: 'J', expires_in: 3600 });
  if (chemin.includes('/ANCIENNE/')) return lignes([cde('A1')]);
  if (chemin.includes('/NOUVELLE/')) return lignes([cde('N1')]);
  if (chemin.includes('/ARTICLES/')) return lignes([{ CodeArticle: 'X' }]);
  if (chemin.includes('/LISTE_R/')) return lignes([{ CodeRequete: 'NOUVELLE', LibelleRequete: 'Commandes 2027' }, { CodeRequete: 'ARTICLES', LibelleRequete: 'Articles' }]);
  if (chemin.includes('/LISTE_A/')) return lignes([{ Code: 'TEL', Libelle: 'Télécharger un document', Type: 'Téléchargement de document', Entite: '' }, { Code: 'DEP', Libelle: 'Déposer', Type: 'Téléversement de document', Entite: 'CommandeVente' }]);
  if (chemin === '/rest/v2/action/TEL/describe') return dire(200, { schema: { properties: { idDocument: {} } } });
  if (chemin === '/rest/v2/action/DEP/describe') return dire(200, { action: { type: 'TeleversementDocument', entity: 'CommandeVente' }, schema: { properties: { idInstanceEntite: {}, file: {} }, required: ['file'] }, status: { success: true } });
  dire(404, {});
});
await new Promise(f => faux.listen(0, '127.0.0.1', f));
const base = `http://127.0.0.1:${faux.address().port}`;
const s = createTestHarness({ workers: [{ configPath: new URL('../wrangler.jsonc', import.meta.url), secrets: { MOT_DE_PASSE: 'code-de-test-1', CODE_CLIENT: 'invite-1', SYLOB_URL: base, SYLOB_IDENTIFIANT: 'id', SYLOB_SECRET: 's', SYLOB_POOL: base + '/token', SYLOB_APPLICATION: 'a', SYLOB_REQUETE_COMMANDES: 'ANCIENNE' } }] });
await s.listen();
after(async () => { await s.close(); faux.close(); });
async function entrer(code) {
  const c = await s.fetch('/connexion', { method: 'POST', body: new URLSearchParams({ code }).toString(), headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' }), cookie = c.headers.get('set-cookie').split(';')[0];
  return async (chemin, corps) => { const r = await s.fetch('/api/' + chemin, corps ? { method: 'POST', body: JSON.stringify(corps), headers: { cookie, 'content-type': 'application/json' } } : { headers: { cookie } }); return { statut: r.status, ...await r.json() }; };
}
const erp = await entrer('code-de-test-1'), client = await entrer('invite-1');
const usage = (l, nom) => l.find(u => u.nom === nom), numeros = async () => (await client('etat')).S.orders.map(o => o.id);

test('sans choix, le réglage Cloudflare sert, sans montrer sa valeur', async () => {
  await erp('erp/source', { source: 'sylob' });
  assert.deepEqual(await numeros(), ['A1']);
  const { usages } = await erp('erp/catalogue', {}), u = usage(usages, 'SYLOB_REQUETE_COMMANDES');
  assert.deepEqual([u.code, u.cloudflare], ['', true]);
  assert.doesNotMatch(JSON.stringify(usages), /ANCIENNE/);
});
test('le client ne peut ni lire ni changer les choix', async () => {
  assert.equal((await client('erp/catalogue', {})).statut, 403);
  assert.equal((await client('erp/choix', { choix: { SYLOB_REQUETE_COMMANDES: 'NOUVELLE' } })).statut, 403);
});
test('listes de choix, actions triées par type', async () => {
  const { resultat } = await erp('erp/choix', { choix: { SYLOB_CATALOGUE_REQUETES: 'LISTE_R', SYLOB_CATALOGUE_ACTIONS: 'LISTE_A' } });
  assert.deepEqual(resultat.refus, {});
  assert.deepEqual(usage(resultat.usages, 'SYLOB_REQUETE_COMMANDES').options.map(o => [o.code, o.libelle]), [['ARTICLES', 'Articles'], ['NOUVELLE', 'Commandes 2027']]);
  assert.deepEqual(usage(resultat.usages, 'SYLOB_ACTION_TELEVERSER').options.map(o => o.code), ['DEP']);
});
test('un choix valable remplace le réglage, un mauvais est refusé et expliqué', async () => {
  let r = await erp('erp/choix', { choix: { SYLOB_REQUETE_COMMANDES: 'ARTICLES', SYLOB_ACTION_TELECHARGER: 'TEL', SYLOB_ACTION_TELEVERSER: 'TEL' } });
  assert.match(r.resultat.refus.SYLOB_REQUETE_COMMANDES, /NumeroCommande/); assert.match(r.resultat.refus.SYLOB_ACTION_TELEVERSER, /Téléversement/);
  assert.equal(r.S.telecharger, true); assert.equal(r.S.deposer, false); assert.deepEqual(await numeros(), ['A1']);
  r = await erp('erp/choix', { choix: { SYLOB_REQUETE_COMMANDES: 'NOUVELLE', SYLOB_ACTION_TELEVERSER: 'DEP' } });
  assert.deepEqual(r.resultat.refus, {}); assert.equal(r.S.deposer, true); assert.deepEqual(await numeros(), ['N1']);
});
test('un choix vidé rend la main à Cloudflare', async () => {
  await erp('erp/choix', { choix: { SYLOB_REQUETE_COMMANDES: '' } });
  assert.deepEqual(await numeros(), ['A1']);
});
test('ni l’adresse ni le secret ne se changent ici', async () => {
  for (const nom of ['SYLOB_URL', 'SYLOB_SECRET', 'MOT_DE_PASSE']) assert.equal((await erp('erp/choix', { choix: { [nom]: 'x' } })).statut, 400);
});
