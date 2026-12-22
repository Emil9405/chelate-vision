# Chelate Vision

On-device recognition for the chemistry lab, used by [Chelate LIMS](https://github.com/Emil9405/Chelate) as a demo when receiving goods, and usable on its own.

- **Reagent labels** (working): photo of a bottle → article with pack (`1.05426.1000`), batch, CAS, expiry, brand, name candidates. Runs in the phone's browser; photos never leave the device.
- **Glassware** (planned): type and volume, counting on a shelf photo, chip/crack flagging. See [docs/glassware.md](docs/glassware.md) for the plan and how to collect photos.

## How label reading works

```
photo ─► text detection (DBNet) ─► text lines (CRNN/SVTR + CTC) ─► field rules ─► catalog match
          two passes: find the label,     retry unsure lines           brand formats,       exact article / CAS,
          then detect inside it           stretched horizontally       CAS checksum repair   fuzzy name
```

1. **OCR**: PaddleOCR PP-OCRv3 models (Apache-2.0) in ONNX, run by onnxruntime-web (wasm). About 14 MB of models plus 11 MB of runtime, cached by the browser after the first load.
2. **Fields** (`web/src/fields.js`): no ML, plain rules that know the label conventions:
   - article formats: Merck `1.NNNNN.NNNN`, Sigma/Macklin `CAT-SIZE` (`244023-100G`, `C805172-500g`), VWR `NNNNN.NNN`; Alfa Aesar, Acros, Fisher, Carl Roth, TCI, CDH and Sigma without a pack size only when the brand is known or after `Cat. No.`/`Product code` (medium/low confidence; rules written from the format, **not yet checked on real photos**);
   - batch: the value after `Lot`/`Batch`/`Charge`, or the box next to the keyword, or the Merck pattern `K47917114 622` (batch + 3-digit tail; the tail is not in the Data Matrix);
   - CAS: checksum-validated; OCR confusions (`A`→`4`, `O`→`0`…) repaired only when the checksum then passes;
   - expiry: `Exp`, `Use by`, `guaranteed until`, `Retest`… in `03.2016`, `SEP/22`, `2027-05-31` and similar forms.
   - Every field carries a confidence (`high`/`medium`/`low`) and the index of the OCR line it came from, so a UI can show the photo crop next to the value.
3. **Catalog match** (`web/src/match.js`): the host app passes its reagents (`{id, name, synonyms, cas, articles}`); article and CAS are strong keys (another pack of the same catalog number also matches), names are fuzzy (cut-off names and `(ill)` for `(III)` handled) but never across contradicting locants, isomer prefixes, oxidation states, hydrates or word parts (`1,2-`/`1,4-`, `sulfite`/`sulfate`). A CAS that contradicts the label pushes the entry down and is listed in `conflicts`; `ambiguous` marks a name-only match with an equally good neighbour.

Terminology follows Chelate: **lot** = article number with pack, **batch** = manufacturer batch number (which most labels print under the word "Lot").

## Results so far

Two photo sets. Set A: six photos (Merck ×3, Sigma, VWR, Macklin), `fixtures/labels/truth.json`; the pipeline was tuned on it. Set B: 13 further labels (Sigma ×10, mostly repack labels, Merck ×3), ground truth written from the photos before running the pipeline, `fixtures/labels/truth_holdout.json`; photos are not in the repo, their OCR output is in `web/test/vectors/holdout/`.

| field | set A (tuned on) | set B, first blind run | set B after fixes |
|---|---|---|---|
| article (lot) | 6/6 | **13/13** | 13/13 |
| CAS (where readable) | 4/4 | **10/10**, no false CAS on the 3 without one | 10/10 |
| PCode | 1/1 | 2/2 | 2/2 |
| batch (where readable) | 6/6 | 3/10 | 10/10 |
| brand | 6/6 | 7/13 | 12/13 |
| name in top 3 | 6/6 | 6/13 | 13/13 |

Blind misses on set B were rule gaps, not OCR errors: Sigma repack labels print the batch as `Source MKCC2998` (keyword not known), often lose the `SIGMA-ALDRICH` line, and wrap long names over two lines. After the fixes set B is no longer independent either; the next unseen set will tell. The three set-B photos that duplicated set A at higher resolution (2160×3840) gave the same results and are not counted.

Speed in headless Chromium (wasm, 1 thread, server CPU): 2–7 s per photo, mostly recognition of the many small lines. A phone will be slower; measure on the real device with the demo.

### Distorted copies of set A

The six photos turned, tilted, blurred, darkened or halved in size (8 variants, 48 images; synthetic, so this measures robustness, not accuracy on new labels):

| field | before | now |
|---|---|---|
| article | 44/48 | 48/48 |
| batch | 47/48 | 48/48 |
| CAS | 20/32 | 24/32 |
| name in top 3 | 45/48 | 47/48 |

Sideways and upside-down photos are turned upright and detected again. If the article or batch is missing, `readLabel` reads the photo a second time with a finer detector (about doubles the time for that photo). The remaining CAS misses are small print on tilted, blurred or half-size photos.

### Synthetic labels

`python/chelate_vision/synth_labels.py` draws labels for 9 brands in 3 generic layouts (plain text, no logos, random numbers) and photographs them: bottle curvature, perspective, uneven light, glare, blur, noise, JPEG. Ground truth is exact. Rules were fixed on seed 1; seed 2 was run once afterwards (same OCR output, rules before / after):

| field | before | after |
|---|---|---|
| article | 56/60 | 60/60 |
| batch | 52/60 | 60/60 |
| expiry | 32/35 | 34/35 |
| brand | 54/60 | 60/60 |
| CAS | 51/51 | 51/51 |

This finds rule bugs; it does **not** estimate accuracy on real bottles, because the layouts and number formats come from the same assumptions as the rules.

## Layout

```
models/         PP-OCR ONNX models + dictionary (Apache-2.0, see NOTICE.md)
fixtures/       labelled test photos
web/src/        the library (ES modules, no dependencies; onnxruntime is injected)
web/test/       unit tests, field evaluation, headless-browser check
web/demo/       demo page template + build script
python/         reference OCR (RapidOCR with the same models), later: glassware training
docs/           glassware plan
```

## Use

```js
import * as ort from 'onnxruntime-web';
import { LabelOCR, readLabel, matchCatalog } from 'chelate-vision';

ort.env.wasm.wasmPaths = '/ort/';                     // where ort-wasm-simd-threaded.{mjs,wasm} are served
const ocr = await LabelOCR.create({ ort, load: (f) => fetch('/models/' + f).then((r) => r.arrayBuffer()) });

const imageData = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
const { fields, lines } = await readLabel(ocr, imageData);
// fields.article.value  -> "1.00014.2500"   fields.batch.value -> "K47917114"   fields.cas.value -> "67-64-1"
const candidates = matchCatalog(fields, reagents);    // [{ id, score, reasons, conflicts, ambiguous }]
```

Photos taken with `<input type="file" accept="image/*" capture="environment">` work over plain HTTP; live camera (`getUserMedia`) needs HTTPS. Multi-threaded wasm needs cross-origin isolation (`COOP: same-origin`, `COEP: require-corp` headers); without them it runs on one thread.

## Development

```sh
cd web
npm install --ignore-scripts      # onnxruntime-node's postinstall is not needed
npm test                          # unit tests incl. real OCR output of the fixtures
node test/run_ocr.js ../build/js ../fixtures/labels/*.jpg   # full pipeline in Node (wasm)
node test/eval.js ../build/js     # field accuracy against truth.json
PYTHONPATH=../python python -m chelate_vision.synth_labels ../build/synth --n 60 --seed 2   # needs numpy, opencv, pillow, Liberation fonts
node demo/build.mjs               # -> dist/demo (open index.html over http)
node test/browser_check.cjs /tmp  # headless Chromium: loads the demo, reads all samples
```

Reference OCR in Python (for comparison and, later, data tooling):

```sh
pip install -r python/requirements.txt
PYTHONPATH=python python -m chelate_vision.ocr_ref fixtures/labels/*.jpg --out build/ref --side 960
```

## In Chelate

Chelate keeps a copy of `web/src` and `models` in `lims-frontend/src/vendor/chelate-vision`. Change things here, run the tests, then copy both folders and note the commit in the README there. Chelate runs the library in a web worker and shows every value for checking; it looks the reagent up on its own server and does not use `matchCatalog`.

With webpack or Create React App, serve `ort-wasm-simd-threaded.mjs` from a folder the build does not process (Babel breaks it) and set `ort.env.wasm.wasmPaths = { mjs, wasm }`.

## Licence

Code: PolyForm Noncommercial 1.0.0 (same as Chelate). Models: Apache-2.0, see `models/NOTICE.md`.
