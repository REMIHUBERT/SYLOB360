import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createTestHarness } from 'wrangler';

// Faux Sylob : trois requêtes liées par leurs identifiants, une requête de documents, deux actions de la GED
const ged = new Map([['ged-1', 'PDF-UN'], ['ged-2', 'PDF-DEUX'], ['ged-3', 'PDF-TROIS'], ['ged-4', 'PDF-QUATRE'], ['ged-secret', 'SECRET']]);
const docs = [['cde-0001', 'ged-1', 'Bon de commande.pdf'], ['cde-0001', 'ged-2', 'Plan'], ['liv-0001', 'ged-3', 'BL1.pdf'], ['fac-0001', 'ged-4', 'F1.pdf'], ['autre-client', 'ged-secret', 'Secret.pdf']];
let entite = 'CommandeVente', mode = 'normal';
const recus = [];
const faux = http.createServer(async (q, r) => {
  let corps = ''; for await (const c of q) corps += c;
  const chemin = new URL(q.url, 'http://x').pathname, dire = (s, o) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(o)); }, lignes = l => dire(200, { resultatQueryWS: l.map(ligneResultatWS => ({ ligneResultatWS })) });
  if (chemin === '/token') return dire(200, { access_token: 'J', expires_in: 3600 });
  if (chemin.includes('QRY_C')) return lignes(['C1', 'C2'].map((n, i) => ({ NumeroCommande: n, IdentifiantCommande: 'cde-000' + (i + 1), IdentifiantInterneLigne: 'lc-000' + (i + 1), NumeroLigne: '1', CodeArticle: 'X', Designation: 'Pièce', Quantite: '2', PrixUnitaireHT: '3', DateLivraison: '04/01/2027', Etat: 'Lancée' })));
  if (chemin.includes('QRY_L')) return lignes([{ IdentifiantInterneLivraisonClient: 'liv-0001', IdentifiantInterneCommandeLivraison: 'cde-0001', IdentifiantLigneLivraison: 'll-0001', IdentifiantInterneLigne: 'lc-0001', NumeroLivraison: 'BL1', QuantiteLivree: '1', DateLivraison: '01/12/2026' }]);
  if (chemin.includes('QRY_F')) return lignes([{ IdentifiantFacture: 'fac-0001', IdentifiantLigneLivraison: 'll-0001', NumeroFacture: 'F1', DateFacture: '02/12/2026', TotalHT: '3', Reglee: 'Faux' }]);
  if (chemin.includes('QRY_D')) return lignes(docs.map(([IdentifiantPiece, IdentifiantDocument, NomDocument]) => ({ IdentifiantInterneDocument: IdentifiantDocument, IdentifiantInterneCommandeOUFactureOULivraison: IdentifiantPiece, NomDocument })));
  if (chemin === '/rest/v2/action/TEL/describe') return dire(200, { action: { type: 'TelechargementDocument' }, schema: { properties: { idDocument: { type: 'string' } } } });
  if (chemin === '/rest/v2/action/TEL/executeDownload') {
    // Comme le vrai Sylob : un fichier n'est pas du JSON, l'appel doit accepter tous les formats
    if (!/\*\/\*/.test(q.headers.accept)) return dire(406, {});
    const f = ged.get(JSON.parse(corps).idDocument);
    if (mode !== 'normal') return dire(500, { errors: [{ message: 'com.sylob.interne', detail: 'Unable to find DocumentEntite' }] });
    r.writeHead(200, { 'content-type': 'application/pdf' }); return r.end(f);
  }
  if (chemin === '/rest/v2/action/TEL/execute') {
    if (mode !== 'direct') return dire(500, { errors: [{ detail: 'Second refus' }] });
    return dire(200, { body: { file: 'data:application/pdf;charset=UTF-8;filename=Plan.pdf;base64,' + Buffer.from(ged.get(JSON.parse(corps).idDocument)).toString('base64') }, status: { success: true } });
  }
  if (chemin === '/rest/v2/action/DEP/describe') return dire(200, { action: { type: 'TeleversementDocument', entity: entite }, schema: { properties: { idInstanceEntite: {}, idNatureDocument: {}, file: { type: 'file' } }, required: ['file'] }, status: { success: true } });
  if (chemin === '/rest/v2/action/DEP/execute' && mode === 'panne') return dire(500, { errors: [{ message: 'Indisponible', detail: 'Panne GED' }] });
  if (chemin === '/rest/v2/action/DEP/execute') {
    const b = JSON.parse(corps), [, type, nom, contenu] = b.file.match(/^data:([^;]+);charset=UTF-8;filename=([^;]+);base64,(.*)$/s);
    // Comme le vrai Sylob : un accent dans le nom fait échouer le dépôt
    if (/[^\x20-\x7e]/.test(nom)) return dire(500, { errors: [{ detail: 'java.nio.file.InvalidPathException' }] });
    if (docs.some(d => d[2] === nom)) return dire(400, { errors: [{ message: `Un document portant le nom de "${nom}" existe déjà.` }] });
    recus.push({ ...b, file: undefined, type, nom, octets: Buffer.from(contenu, 'base64') });
    docs.push([b.idInstanceEntite, 'ged-n' + recus.length, nom]); return dire(200, { status: { success: true } });
  }
  dire(404, {});
});
await new Promise(f => faux.listen(0, '127.0.0.1', f));
const base = `http://127.0.0.1:${faux.address().port}`;
const commun = { MOT_DE_PASSE: 'code-de-test-1', CODE_CLIENT: 'invite-1', SYLOB_URL: base, SYLOB_IDENTIFIANT: 'id', SYLOB_SECRET: 's', SYLOB_POOL: base + '/token', SYLOB_APPLICATION: 'a', SYLOB_REQUETE_COMMANDES: 'QRY_C', SYLOB_REQUETE_LIVRAISONS: 'QRY_L', SYLOB_REQUETE_FACTURES: 'QRY_F' };
const ouvrir = secrets => createTestHarness({ workers: [{ configPath: new URL('../wrangler.jsonc', import.meta.url), secrets }] });
const s = ouvrir({ ...commun, SYLOB_REQUETE_DOCUMENTS: 'QRY_D', SYLOB_ACTION_TELECHARGER: 'TEL', SYLOB_ACTION_TELEVERSER: 'DEP' }), sans = ouvrir(commun);
await Promise.all([s.listen(), sans.listen()]);
after(async () => { await Promise.all([s.close(), sans.close()]); faux.close(); });

async function entrer(srv, code) {
  const c = await srv.fetch('/connexion', { method: 'POST', body: 'code=' + code, headers: { 'content-type': 'application/x-www-form-urlencoded' }, redirect: 'manual' }), cookie = c.headers.get('set-cookie').split(';')[0];
  const brut = (p, o = {}) => srv.fetch('/api/' + p, { ...o, headers: { cookie, ...o.headers } });
  return { brut, api: async (p, b) => { const r = await brut(p, b && { method: 'POST', body: JSON.stringify(b), headers: { 'content-type': 'application/json' } }); return { statut: r.status, ...await r.json() }; },
    deposer: async (id, nom, contenu) => { const r = await brut(`commandes/${id}/documents`, { method: 'POST', body: contenu, headers: { 'content-type': 'application/octet-stream', 'x-nom': encodeURIComponent(nom) } }); return { statut: r.status, ...await r.json() }; } };
}
const erp = await entrer(s, 'code-de-test-1'), client = await entrer(s, 'invite-1');
await erp.api('erp/source', { source: 'sylob' });

test('documents rattachés par leurs identifiants, ceux des autres écartés', async () => {
  const { S } = await client.api('etat'), noms = t => Object.fromEntries(Object.entries(S.docs[t]).map(([k, l]) => [k, l.map(d => d.nom)]));
  assert.deepEqual([noms('c'), noms('b'), noms('f')], [{ C1: ['Bon de commande.pdf', 'Plan'] }, { BL1: ['BL1.pdf'] }, { F1: ['F1.pdf'] }]);
  assert.doesNotMatch(JSON.stringify(S), /ged-secret/);
});
test('téléchargement : fichier transmis, extension ajoutée, document non affiché refusé', async () => {
  const r = await client.brut('documents/ged-2');
  assert.equal(await r.text(), 'PDF-DEUX');
  assert.equal(r.headers.get('content-disposition'), "attachment; filename*=UTF-8''Plan.pdf");
  assert.equal((await client.brut('documents/ged-secret')).status, 404);
  assert.equal((await s.fetch('/api/documents/ged-1')).status, 401);
  mode = 'panne'; const p = await client.brut('documents/ged-1'); mode = 'normal';
  assert.equal(p.status, 502); assert.doesNotMatch(await p.text(), /com\.sylob|DocumentEntite|idDocument/);
  mode = 'panne'; const q = await (await erp.brut('documents/ged-1')).json(); mode = 'normal';
  assert.match(q.detail, /Unable to find DocumentEntite[^]*Second refus/); assert.match(q.detail, /ged-1, lu dans la colonne IdentifiantInterneDocument/);
});
test('téléchargement : seconde voie si la première échoue', async () => {
  mode = 'direct'; const r = await client.brut('documents/ged-2'); mode = 'normal';
  assert.deepEqual([r.status, await r.text(), r.headers.get('content-disposition')], [200, 'PDF-DEUX', "attachment; filename*=UTF-8''Plan.pdf"]);
});
test('dépôt : rattaché à la commande, contenu intact, visible aussitôt', async () => {
  const contenu = new Uint8Array(70001).map((_, i) => i * 7);
  const r = await client.deposer('C2', 'C:\\dossier\\Plan été; v2.pdf', contenu);
  assert.equal(r.statut, 200, r.erreur);
  const [d] = recus;
  assert.deepEqual([d.idInstanceEntite, d.type, d.nom], ['cde-0002', 'application/pdf', 'C2_Plan ete v2.pdf']);
  assert.ok(d.octets.equals(Buffer.from(contenu)));
  assert.deepEqual(r.S.docs.c.C2.map(x => x.nom), ['C2_Plan ete v2.pdf']);
  const { fichiers } = await erp.api('erp/liaison', {});
  assert.deepEqual([fichiers.historique[0].resultat, fichiers.historique[0].role, fichiers.televerser.id], ['déposé', 'client', 'IdentifiantCommande']);
});
test('dépôt : accents et caractères spéciaux retirés du nom', async () => {
  const noms = ['Carton_Endommagé_FNC.png', 'Pièce n°3 – cœur d’hélice.pdf', 'Plan e\u0301te\u0301.pdf', '图纸.pdf'];
  for (const n of noms) { const r = await client.deposer('C2', n, 'x'); assert.equal(r.statut, 200, r.erreur); }
  assert.deepEqual(recus.splice(-4).map(x => x.nom), ['C2_Carton_Endommage_FNC.png', "C2_Piece n_3 - coeur d'helice.pdf", 'C2_Plan ete.pdf', 'C2___.pdf']);
});
test('dépôt : doublon, type, taille, commande inconnue et envoi d’un autre site refusés', async () => {
  const n = recus.length;
  assert.match((await client.deposer('C2', 'Plan été v2.pdf', 'x')).erreur, /existe déjà/);
  assert.equal((await client.deposer('C2', 'virus.exe', 'x')).statut, 400);
  assert.equal((await client.deposer('C2', 'vide.pdf', '')).statut, 400);
  assert.equal((await client.deposer('C2', 'gros.pdf', new Uint8Array(10485761))).statut, 413);
  assert.equal((await client.deposer('C9', 'a.pdf', 'x')).statut, 404);
  assert.equal((await client.brut('commandes/C2/documents', { method: 'POST', body: 'x', headers: { 'content-type': 'text/plain' } })).status, 415);
  entite = 'CommandeAchat'; assert.match((await erp.deposer('C2', 'b.pdf', 'x')).erreur, /commande client/); entite = 'CommandeVente';
  assert.equal(recus.length, n);
});
test('dépôt refusé par Sylob : détail complet pour le présentateur seulement', async () => {
  mode = 'panne'; const a = await erp.deposer('C1', 'panne.pdf', 'x'), b = await client.deposer('C1', 'panne.pdf', 'x'); mode = 'normal';
  assert.match(a.detail, /Panne GED/); assert.match(a.detail, /cde-0001, lu dans la colonne IdentifiantCommande/);
  assert.equal(b.statut, 502); assert.doesNotMatch(JSON.stringify(b), /Panne GED|cde-0001, lu/);
});
test('dépôt : 10 Mo acceptés', async () => { assert.equal((await client.deposer('C1', 'grand.pdf', new Uint8Array(10485760))).statut, 200); assert.equal(recus.at(-1).octets.length, 10485760); });
test('test de liaison : lien, comptes et actions', async () => {
  const { tests, fichiers } = await erp.api('erp/liaison', {});
  assert.deepEqual([tests.documents.documents.colonnes.b, tests.documents.documents.perdus, tests.documents.documents.perdu.NomDocument], [['IdentifiantInterneLivraisonClient', 'IdentifiantLigneLivraison'], 1, 'Secret.pdf']);
  assert.deepEqual(tests.documents.documents.liens, ['IdentifiantInterneCommandeOUFactureOULivraison']);
  assert.deepEqual([tests.documents.documents.b, tests.documents.documents.f, fichiers.telecharger.bon], [1, 1, true]);
});
test('sans les réglages, ni documents ni dépôt', async () => {
  const x = await entrer(sans, 'code-de-test-1'), { S } = await x.api('erp/source', { source: 'sylob' });
  assert.deepEqual([S.docs, S.telecharger, S.deposer], [null, false, false]);
  assert.equal((await x.deposer('C1', 'a.pdf', 'x')).statut, 409);
});
