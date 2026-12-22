import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractLabelFields, casCheckOk, parseDate } from '../src/fields.js';

const here = dirname(fileURLToPath(import.meta.url));
const truth = JSON.parse(readFileSync(join(here, '../../fixtures/labels/truth.json'), 'utf8'));
const L = (...texts) => texts.map((t, i) => (typeof t === 'string' ? { text: t, score: 0.95, box: [[0, i * 40], [400, i * 40], [400, i * 40 + 30], [0, i * 40 + 30]] } : t));
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

test('CAS checksum', () => {
  for (const c of ['67-64-1', '95-57-8', '120-12-7', '110-54-3', '7732-18-5', '14371-10-9']) assert.ok(casCheckOk(c), c);
  for (const c of ['67-64-2', '110-5A-3', '12-1-1']) assert.ok(!casCheckOk(c), c);
});

test('dates', () => {
  assert.equal(parseDate('03.2016'), '2016-03');
  assert.equal(parseDate('SEP/22'), '2022-09');
  assert.equal(parseDate('2027-05-31'), '2027-05-31');
  assert.equal(parseDate('31.05.2027'), '2027-05-31');
  assert.equal(parseDate('OKT 2026'), '2026-10');
  assert.equal(parseDate('13.2016'), null);
});

test('real OCR output of the six fixtures', () => {
  const dir = join(here, 'vectors');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const name = f.replace('.json', '');
    const t = truth[name];
    const r = extractLabelFields(JSON.parse(readFileSync(join(dir, f), 'utf8')).lines);
    assert.equal(r.brand?.value, t.brand, `${name} brand`);
    assert.equal(r.article?.value?.toUpperCase(), t.article.toUpperCase(), `${name} article`);
    assert.equal(r.batch?.value, t.batch, `${name} batch`);
    if (t.batch_suffix) assert.equal(r.batch?.suffix, t.batch_suffix, `${name} batch suffix`);
    assert.equal(r.cas?.value ?? null, t.cas, `${name} cas`);
    if (t.expiry) assert.equal(r.expiry?.value, t.expiry, `${name} expiry`);
    if (t.pcode) assert.equal(r.pcode?.value, t.pcode, `${name} pcode`);
  }
});

test('second photo set (13 labels, mostly Sigma repacks): OCR output from the JS pipeline', () => {
  const truthH = JSON.parse(readFileSync(join(here, '../../fixtures/labels/truth_holdout.json'), 'utf8'));
  const dir = join(here, 'vectors/holdout');
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const name = f.replace('.json', '');
    const t = truthH[name];
    const r = extractLabelFields(JSON.parse(readFileSync(join(dir, f), 'utf8')).lines);
    assert.equal(r.article?.value?.toUpperCase(), t.article.toUpperCase(), `${name} article`);
    if (t.batch) assert.equal(r.batch?.value, t.batch, `${name} batch`);
    assert.equal(r.cas?.value ?? null, t.cas, `${name} cas`);
    if (t.pcode) assert.equal(r.pcode?.value, t.pcode, `${name} pcode`);
  }
});

test('Sigma repack label: batch printed as "Source", brand from the address line', () => {
  const r = extractLabelFields(L('432997-100ML', 'SourceMKCC2998', 'Poly(dimethylsiloxane),hydroxy', 'CAS-No: 70131-67-8', 'SIGMA-ALDRICH, Co., 3050 Spruce Street, St. Louis'));
  assert.equal(r.batch.value, 'MKCC2998');
  assert.equal(r.batch.source, 'keyword-source');
  assert.equal(r.brand.value, 'sigma');
  const r2 = extractLabelFields(L('215406-500G', 'Lot#MKCH9089', 'Source ABCD1234'));
  assert.equal(r2.batch.value, 'MKCH9089', 'Lot wins over Source');
});

test('name wrapped onto the next line is joined', () => {
  const lines = [
    { text: '8.14761.0005', box: box(240, 790, 160, 30) },
    { text: 'Tetrakis(triphenylphosphine)-', box: box(250, 840, 330, 30) },
    { text: 'palladium(0)', box: box(250, 875, 140, 30) },
    { text: 'for synthesis', box: box(250, 910, 140, 25) },
  ];
  assert.equal(extractLabelFields(lines).names[0].value, 'Tetrakis(triphenylphosphine)-palladium(0)');
});

test('translations: the first (English) name wins, word order may differ', () => {
  const lines = [
    { text: '1.00713.2500', box: box(650, 530, 270, 60) },
    { text: 'Sulfuric acid 95-98%', box: box(650, 730, 280, 50) },
    { text: 'Schwefelsaure 95-98%', box: box(645, 840, 260, 50) },
    { text: 'Acido sulfurico 95-98%', box: box(640, 900, 260, 50) },
    { text: 'Acide sulfurique 95-98%', box: box(640, 950, 260, 52) },
  ];
  assert.equal(extractLabelFields(lines).names[0].value, 'Sulfuric acid 95-98%');
});

test('Merck article: catalog and pack code', () => {
  const r = extractLabelFields(L('K47917114 622', '1.00014.2500', 'EMSURE', 'Merck KGaA, 64271 Darmstadt'));
  assert.deepEqual([r.article.value, r.article.catalog, r.article.pack_code], ['1.00014.2500', '100014', '2500']);
  assert.deepEqual([r.batch.value, r.batch.suffix], ['K47917114', '622']);
});

test('Merck article with the second dot read as a space', () => {
  const r = extractLabelFields(L('K48907426 711 1.05426 1000', 'EMPLURA', 'Merck KGaA'));
  assert.equal(r.article.value, '1.05426.1000');
  assert.deepEqual([r.batch.value, r.batch.suffix], ['K48907426', '711']);
});

test('Sigma/Macklin CAT-SIZE article gives pack', () => {
  let r = extractLabelFields(L('SIGMA-ALDRICH', 'W228605-1KG-K', 'Lot # MKCH5601'));
  assert.equal(r.article.value, 'W228605-1KG-K');
  assert.deepEqual(r.pack && [r.pack.value, r.pack.unit], [1, 'kg']);
  assert.equal(r.article.grade_suffix, 'K');
  assert.equal(r.batch.value, 'MKCH5601');
  r = extractLabelFields(L('MACKLIN', 'C805172-500g', 'LOT#:C804135'));
  assert.deepEqual([r.pack.value, r.pack.unit], [500, 'g']);
  assert.equal(r.batch.value, 'C804135');
});

test('keyword alone: value taken from the box to the right', () => {
  const lines = [
    { text: 'Batch :', score: 0.9, box: box(380, 1480, 100, 40) },
    { text: '11C230505', score: 0.9, box: box(530, 1470, 260, 55) },
    { text: '2.51', score: 0.9, box: box(150, 1490, 140, 70) },
  ];
  assert.equal(extractLabelFields(lines).batch.value, '11C230505');
});

test('"Lot" means batch, never the article', () => {
  const r = extractLabelFields(L('Lot: 1.05426.1000'));
  assert.equal(r.article.value, '1.05426.1000');
  assert.equal(r.batch, null);
});

test('CAS repaired by the checksum, unrepairable kept as invalid', () => {
  let r = extractLabelFields(L('CAS 110-5A-3'));
  assert.equal(r.cas.value, '110-54-3');
  assert.equal(r.cas.repaired, true);
  r = extractLabelFields(L('CAS-No: 67-64-2'));
  assert.equal(r.cas.value, null);
  assert.equal(r.cas.invalid, true);
});

test('phone numbers are not CAS', () => {
  const r = extractLabelFields(L('USA, Tel. +1-978-715-4321', 'Germany, Tel. +49(0)6151 72-2440'));
  assert.equal(r.cas, null);
});

test('name candidates prefer large repeated lines, skip grades and addresses', () => {
  const lines = [
    { text: 'EMSURE', box: box(0, 0, 300, 60) },
    { text: 'Acetone', box: box(0, 80, 300, 55) },
    { text: 'for analysis', box: box(0, 140, 250, 40) },
    { text: 'Aceton', box: box(0, 190, 250, 45) },
    { text: 'Acetona', box: box(0, 240, 250, 45) },
    { text: 'Made in Germany', box: box(0, 300, 200, 20) },
  ];
  const r = extractLabelFields(lines);
  assert.equal(r.names[0].value, 'Acetone');
  assert.ok(!r.names.some((n) => /EMSURE|Made in/.test(n.value)));
  assert.match(r.grade.value, /EMSURE/);
});

test('invalid CAS does not hide a valid one', () => {
  assert.equal(extractLabelFields(L('CAS-No: 67-64-7', 'Acetone 67-64-1')).cas.value, '67-64-1');
});

test('batch: double keyword, expiry on the same line', () => {
  const batch = (...t) => extractLabelFields(L(...t)).batch?.value;
  assert.equal(batch('Lot/Batch No.: 21C054017'), '21C054017');
  assert.equal(batch('Batch No. / Lot No.: AB12345'), 'AB12345');
  assert.equal(batch('LOT SLBC8318V EXP 2026-05-31'), 'SLBC8318V');
});

test('expiry: two-digit years after the keyword only, no match inside words', () => {
  const exp = (t) => extractLabelFields(L(t)).expiry;
  assert.deepEqual([exp('Exp: 08/25').value, exp('Exp: 08/25').confidence], ['2025-08', 'medium']);
  assert.deepEqual([exp('EXP 31.08.25').value, exp('EXP 31.08.25').confidence], ['2025-08-31', 'low']);
  assert.equal(exp('Exp: 05/31/2027').value, '2027-05-31');
  assert.equal(exp('Exposure limit 12.2020'), null);
  assert.equal(exp('08/25'), null);
});

test('article formats that need the brand or a keyword', () => {
  for (const [lines, want] of [
    [['Alfa Aesar', 'A10739', 'Lot: 10191234'], 'A10739'],
    [['Thermo Scientific', 'L13255.22', 'Lot: 10191234'], 'L13255.22'],
    [['ACROS ORGANICS', 'Code: 124230010', 'Lot: A0345678'], '124230010'],
    [['Carl Roth', 'Art.-Nr. 3957.1', 'Charge: 123456789'], '3957.1'],
    [['Central Drug House', 'Product Code: 027650', 'Batch No: 010115'], '027650'],
    [['SIGMA', '34860-4X2.5L-R'], '34860-4X2.5L-R'],
    [['Merck KGaA', '1.0O014.2500'], '1.00014.2500'],
    [['S7651809 924', '8201090250'], '8.20109.0250'],
  ]) assert.equal(extractLabelFields(L(...lines)).article?.value, want);
  // bare "Lot" value and plain numbers are not articles
  assert.equal(extractLabelFields(L('Alfa Aesar', 'Lot', 'A1073')).article, null);
  assert.equal(extractLabelFields(L('A10739')).article, null);
});

test('sideways photo: layout rules use the upright boxes, line indexes stay the caller\'s', () => {
  const lines = [
    { text: ' ', box: box(0, 0, 1, 1) },
    { text: '11C230505', box: box(0, 900, 40, 200), uprightBox: box(530, 1470, 260, 55) },
    { text: '99100', box: box(0, 700, 40, 90), uprightBox: box(150, 900, 140, 40) },
    { text: 'Batch :', box: box(0, 300, 40, 90), uprightBox: box(380, 1480, 100, 40) },
  ];
  const r = extractLabelFields(lines);
  assert.deepEqual([r.batch.value, r.batch.line], ['11C230505', 1]);
});

test('caption and value columns on a tilted label: same row wins, pack size is never a batch', () => {
  const tilt = (x, y, w, h, a = -0.09) => box(x, y, w, h).map(([u, v]) => [u * Math.cos(a) - v * Math.sin(a), u * Math.sin(a) + v * Math.cos(a)]);
  const lines = [
    { text: 'MACKLIN', box: tilt(40, 30, 300, 50) }, { text: 'D980502-100g', box: tilt(40, 180, 260, 38) },
    { text: 'C34316553', box: tilt(460, 230, 200, 38) }, { text: 'Batch:', box: tilt(40, 230, 90, 38) },
    { text: '04/26', box: tilt(460, 280, 100, 38) }, { text: 'Expiry date:', box: tilt(40, 280, 180, 38) },
    { text: '100 g', box: tilt(40, 330, 80, 38) }, { text: 'H225 Highly flammable liquid', box: tilt(40, 380, 500, 30) },
  ];
  const r = extractLabelFields(lines);
  assert.deepEqual([r.batch.value, r.expiry.value], ['C34316553', '2026-04']);
});

test('glued and misread: ACROSORGANICS, Merck batch with I read as 1', () => {
  assert.equal(extractLabelFields(L('ACROSORGANICS', '220910188', 'Lot:A0432823')).article.value, '220910188');
  const b = extractLabelFields(L('Merck', '1.60100.0100', '155090837038')).batch;
  assert.deepEqual([b.value, b.suffix, b.confidence], ['I55090837', '038', 'medium']);
});
