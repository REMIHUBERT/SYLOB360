import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { classerEtat, commandesSylob } = new Function(readFileSync(new URL('../src/erp-sylob.js', import.meta.url), 'utf8') + ';return { classerEtat, commandesSylob };')();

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
