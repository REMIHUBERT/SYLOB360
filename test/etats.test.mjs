import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { classerEtat, commandesSylob, etatLigne, deballer, propre, lignesSylob, livraisonsParLigne, colonnesLivraison } = new Function(readFileSync(new URL('../src/erp-sylob.js', import.meta.url), 'utf8') + ';return { classerEtat, commandesSylob, etatLigne, deballer, propre, lignesSylob, livraisonsParLigne, colonnesLivraison };')();

test('classement des états', () => {
  for (const [e, st] of [['Saisie', 0], ['Lancée', 1], ['En production', 1], ['Partiellement livrée', 1], ['À livrer', 1], ['Livrée', 2], ['À facturer', 2], ['Facturée', 3], ['Annulée', null], ['Z9', null], ['', null]]) assert.equal(classerEtat(e), st, e);
});
test('commande à plusieurs lignes, formats français', () => {
  const l = (n, x) => ({ NumeroCommande: 10, NumeroLigne: n, Designation: 'P' + n, Quantite: '1 000', PrixUnitaireHT: '2,50', ...x });
  const [o] = commandesSylob([l(1, { Etat: 'Livrée', DateLivraison: '02/01/2027' }), l(2, { Etat: 'Saisie', DateLivraison: '05/02/2027' })]);
  assert.deepEqual([o.id, o.st, o.total, o.due, o.des], ['10', 1, 5000, '2027-02-05', 'P1 et 1 autre ligne']);
  assert.equal(commandesSylob([l(1, { Etat: 'Bloquée' })])[0].st, null);
  assert.equal(commandesSylob([{ NumeroCommande: 'A' }, {}]).length, 1);
});

// Ligne réelle de la base de démo
const reelle = { DateCreationCommande: '02/06/2026', NumeroCommande: 'CC00001', RevueCommande: 'Vrai', LigneCommande: '3', ReferenceAchat: '', CodeArticle: '50021', Designation: 'Broche à billes', Quantite: '30', PrixUnitaireHT: '530', DateLivraison: '24/07/2026', EtatProduction: 'Faux', EtatLivraison: 'Terminée', EtatFacturation: 'Non commencée' };
test('format réel de Sylob, lignes emballées', () => {
  for (const d of [{ resultatQueryWS: [{ ligneResultatWS: reelle }, { ligneResultatWS: reelle }] }, { resultatQueryWS: { ligneResultatWS: [reelle, reelle] } }, [{ ligneResultatWS: reelle }, { ligneResultatWS: reelle }]]) {
    const l = lignesSylob(d).flatMap(deballer).map(propre);
    assert.equal(l.length, 2);
    const [o] = commandesSylob(l);
    assert.deepEqual([o.id, o.st, o.total, o.due, o.lignes[0].n], ['CC00001', 2, 31800, '2026-07-24', '3']);
  }
});
test('début de production : ProductionLancee, sinon RevueCommande', () => {
  const l = x => etatLigne({ EtatProduction: 'Faux', EtatLivraison: 'Non commencée', EtatFacturation: 'Non commencée', ...x }).st;
  assert.deepEqual([l({ RevueCommande: 'Faux' }), l({ RevueCommande: 'Vrai' }), l({ RevueCommande: 'Vrai', ProductionLancee: 'Faux' }), l({ RevueCommande: 'Faux', ProductionLancee: 'Vrai' })], [0, 1, 0, 1]);
});
test('étape selon production, livraison et facturation', () => {
  for (const [p, l, f, st] of [['Faux', 'Non commencée', 'Non commencée', 0], ['Vrai', 'Non commencée', 'Non commencée', 1], ['Faux', 'En cours', 'Non commencée', 1], ['Faux', 'Partiellement terminée', '', 1], ['Vrai', 'Terminée', 'En cours', 2], ['Vrai', 'Terminée', 'Terminée', 3], ['Faux', 'Non commencée', 'Terminée', 0], ['Faux', 'Zzz', 'Terminée', null]])
    assert.equal(etatLigne({ EtatProduction: p, EtatLivraison: l, EtatFacturation: f }).st, st, [p, l, f].join());
});

test('livraisons partielles : quantités, reste et dates par ligne', () => {
  const c = (id, q, x) => ({ ...reelle, IdentifiantInterneLigne: id, LigneCommande: id, Quantite: q, EtatLivraison: 'Non commencée', ...x });
  const d = (id, q, j, b) => ({ IdentifiantInterneLigneLivraison: 'x' + b, IdentifiantInterneLigneCommande: id, NumeroLivraison: b, QuantiteLivree: q, DateLivraison: j });
  const livs = livraisonsParLigne([d('1', '10', '12/07/2026', 'BL2'), d('1', '5,5', '10/07/2026', 'BL1'), d('2', '30', '11/07/2026', 'BL1'), d('9', '1', '11/07/2026', 'BL9')]);
  const [o] = commandesSylob([c('1', '30'), c('2', '30'), c('3', '30'), c('4', '30', { EtatLivraison: 'Terminée' })], livs), [a, b, e, f] = o.lignes;
  assert.deepEqual([a.st, a.partiel, a.liv, a.livs.map(x => x.num)], [1, true, 15.5, ['BL1', 'BL2']]);
  assert.deepEqual([b.st, b.partiel, b.liv], [2, false, 30]);
  assert.deepEqual([e.st, e.partiel, e.liv], [1, false, 0]);
  assert.deepEqual([f.st, f.partiel], [2, false]);
  assert.deepEqual([o.st, o.partiel, o.part], [1, true, 63]);
  // Tout livré : la date affichée est celle de la dernière livraison réelle
  const [p] = commandesSylob([c('2', '30', { EtatFacturation: 'Terminée' })], livs);
  assert.deepEqual([p.st, p.partiel, p.due], [3, false, '2026-07-11']);
  // Livrée en moins, mais soldée dans Sylob
  assert.equal(commandesSylob([c('1', '30', { EtatLivraison: 'Terminée' })], livs)[0].st, 2);
});
test('colonnes de la requête des livraisons reconnues par leur nom', () => {
  assert.deepEqual(colonnesLivraison([{ IdentifiantInterneLigne: 1, QuantiteCommandee: 1, QuantiteResteALivrer: 1, 'Quantité_livrée': 1, DateLivraisonPrevue: 1, DateLivraison: 1, NumeroLigneLivraison: 1, NumeroBL: 1 }]), { lien: 'IdentifiantInterneLigne', quantite: 'Quantité_livrée', date: 'DateLivraison', numero: 'NumeroBL' });
});
