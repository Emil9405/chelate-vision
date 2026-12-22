import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchCatalog, nameMatch } from '../src/match.js';

const catalog = [
  { id: 1, name: 'Acetone', cas: '67-64-1', articles: ['1.00014.2500'] },
  { id: 2, name: 'Ammonia solution 32%', cas: '1336-21-6', articles: ['1.05426.1000'] },
  { id: 3, name: 'Ammonium chloride', cas: '12125-02-9', articles: ['1.01145.0500'] },
  { id: 4, name: 'Potassium hexacyanoferrate(III)', synonyms: ['Potassium ferricyanide'], cas: '13746-66-2', articles: ['244023-100G'] },
];
const F = (o) => ({ article: null, cas: null, names: [], ...o });

test('exact article wins', () => {
  const r = matchCatalog(F({ article: { value: '1.00014.2500' } }), catalog);
  assert.equal(r[0].id, 1);
  assert.equal(r[0].score, 1);
});

test('OCR-confused article (O for 0) still matches, weaker', () => {
  const r = matchCatalog(F({ article: { value: '1.O5426.1OOO' } }), catalog);
  assert.equal(r[0].id, 2);
  assert.ok(r[0].score < 1 && r[0].score >= 0.85);
});

test('one wrong digit is only a hint', () => {
  const r = matchCatalog(F({ article: { value: '1.05406.1000' } }), catalog);
  assert.equal(r[0].id, 2);
  assert.equal(r[0].score, 0.6);
});

test('cut-off name matches by prefix; roman numerals misread as ill', () => {
  let r = matchCatalog(F({ names: [{ value: 'Ammonia sol' }] }), catalog);
  assert.equal(r[0].id, 2);
  r = matchCatalog(F({ names: [{ value: 'Ammonia soll' }] }), catalog); // last char misread at the edge
  assert.equal(r[0].id, 2);
  r = matchCatalog(F({ names: [{ value: 'Potassium hexacyanoferrate(ill)' }] }), catalog);
  assert.equal(r[0].id, 4);
});

test('two keys agreeing raise the score', () => {
  const r = matchCatalog(F({ cas: { value: '67-64-1' }, names: [{ value: 'Acetone' }] }), catalog);
  assert.equal(r[0].id, 1);
  assert.ok(r[0].score >= 0.99);
});

test('nothing similar -> empty', () => {
  assert.deepEqual(matchCatalog(F({ names: [{ value: 'Toluene' }] }), catalog), []);
});

test('names that differ in a chemically meaningful detail never match', () => {
  for (const [a, b] of [
    ['1,2-Dichlorobenzene', '1,4-Dichlorobenzene'], ['Iron(II) chloride', 'Iron(III) chloride'],
    ['o-Chlorophenol', 'p-Chlorophenol'], ['ortho-Xylene', 'm-Xylene'], ['o-Chlorophenol', '4-Chlorophenol'], ['Sodium sulfite', 'Sodium sulfate'],
    ['Sodium chlorate', 'Sodium perchlorate'], ['Methyl acetate', 'Ethyl acetate'], ['Methanol', 'Ethanol'],
    ['Copper(II) sulfate pentahydrate', 'Copper(II) sulfate anhydrous'], ['Potassium bromide', 'Potassium iodide'],
  ]) assert.equal(nameMatch(a, b), 0, `${a} / ${b}`);
});

test('spelling and OCR variants still match', () => {
  assert.equal(nameMatch('Potassium hexacyanoferrate(lll)', 'Potassium hexacyanoferrate(III)'), 1);
  assert.equal(nameMatch('ortho-Chlorophenol', 'o-Chlorophenol') >= 0.75, true);
  for (const [a, b] of [['Potassium hexacyanoferrate(11)', 'Potassium hexacyanoferrate(III)'], ['Sulphuric acid', 'Sulfuric acid'], ['Anthracen', 'Anthracene'], ['Hexane', 'n-Hexane'], ['o-Chlorophenol', '2-Chlorophenol']]) {
    assert.ok(nameMatch(a, b) >= 0.85, `${a} / ${b}`);
  }
});

test('less specific name is a weaker match than the exact one', () => {
  const c = [{ id: 'anh', name: 'Copper(II) sulfate' }, { id: '5h2o', name: 'Copper(II) sulfate pentahydrate' }];
  const r = matchCatalog(F({ names: [{ value: 'Copper(II) sulfate' }] }), c);
  assert.equal(r[0].id, 'anh');
  assert.ok(!r[1] || r[1].score < r[0].score);
});

test('contradicting CAS pushes the entry down and is reported', () => {
  const names = [{ value: 'Acetone' }];
  let r = matchCatalog(F({ cas: { value: '110-54-3' }, names }), catalog);
  assert.ok(r[0].score <= 0.3);
  assert.deepEqual(r[0].conflicts, ['cas']);
  r = matchCatalog(F({ article: { value: '1.00014.2500' }, cas: { value: '110-54-3' }, names }), catalog);
  assert.deepEqual([r[0].id, r[0].score, r[0].conflicts], [1, 0.8, ['cas']]);
});

test('another pack of the same catalog number', () => {
  for (const [value, id] of [['1.00014.1000', 1], ['244023-500G', 4]]) {
    const r = matchCatalog(F({ article: { value } }), catalog);
    assert.deepEqual([r[0].id, r[0].score, r[0].reasons], [id, 0.95, ['article~pack']]);
  }
});

test('name-only tie is ambiguous', () => {
  const r = matchCatalog(F({ names: [{ value: 'Acetone' }] }), [{ id: 'a', name: 'Acetone' }, { id: 'b', name: 'Acetone' }]);
  assert.ok(r[0].ambiguous && r[1].ambiguous);
});
