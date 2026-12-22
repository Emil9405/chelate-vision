"""Synthetic reagent-label photos with exact ground truth, to stress-test the field rules and OCR.

    PYTHONPATH=python python -m chelate_vision.synth_labels build/synth --n 60 --seed 1

Layouts are generic: brand names as plain text (the rules key on them), no logos or trade dress,
random batch and article numbers, and every label says SYNTHETIC. Real names and CAS numbers.
Element list for the "modern" layout: sigmaaldrich.com, "Understanding product labels".
Synthetic results show what breaks; they are NOT an accuracy estimate for real labels.
"""
import argparse, json, random
from pathlib import Path
import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

LIB = '/usr/share/fonts/truetype/liberation/Liberation'
FONTS = {'sans': ('Sans-Regular', 'Sans-Bold'), 'narrow': ('SansNarrow-Regular', 'SansNarrow-Bold')}

CHEM = [('Acetone', '67-64-1'), ('Methanol', '67-56-1'), ('Ethanol', '64-17-5'), ('Toluene', '108-88-3'),
        ('n-Hexane', '110-54-3'), ('Acetonitrile', '75-05-8'), ('Dichloromethane', '75-09-2'), ('Chloroform', '67-66-3'),
        ('Ethyl acetate', '141-78-6'), ('Tetrahydrofuran', '109-99-9'), ('Pyridine', '110-86-1'), ('Aniline', '62-53-3'),
        ('Phenol', '108-95-2'), ('Benzoic acid', '65-85-0'), ('Salicylic acid', '69-72-7'), ('Acetanilide', '103-84-4'),
        ('Naphthalene', '91-20-3'), ('Anthracene', '120-12-7'), ('1,2-Dichlorobenzene', '95-50-1'), ('1,4-Dichlorobenzene', '106-46-7'),
        ('4-Nitrophenol', '100-02-7'), ('Benzaldehyde', '100-52-7'), ('Cyclohexanone', '108-94-1'), ('Triethylamine', '121-44-8'),
        ('Sodium chloride', '7647-14-5'), ('Sodium hydroxide', '1310-73-2'), ('Potassium permanganate', '7722-64-7'),
        ('Silver nitrate', '7761-88-8'), ('Potassium iodide', '7681-11-0'), ('Sodium sulfite', '7757-83-7'),
        ('Sodium sulfate', '7757-82-6'), ('Copper(II) sulfate pentahydrate', '7758-99-8'), ('Iron(III) chloride', '7705-08-0'),
        ('Zinc acetate dihydrate', '5970-45-6'), ('Calcium chloride', '10043-52-4'), ('Ammonium chloride', '12125-02-9'),
        ('Citric acid', '77-92-9'), ('D-Glucose', '50-99-7'), ('Sodium borohydride', '16940-66-2'), ('Palladium(II) chloride', '7647-10-1')]


def cas_ok(c):
    d = c.replace('-', '')
    return sum(int(x) * (i + 1) for i, x in enumerate(reversed(d[:-1]))) % 10 == int(d[-1])


def dig(r, n): return ''.join(r.choice('0123456789') for _ in range(n))
def let(r, n): return ''.join(r.choice('ABCDEFGHKLMNPRSTVWX') for _ in range(n))


def record(r):
    """One label: truth + the printed variants of each field."""
    brand = r.choice(['sigma', 'sigma', 'merck', 'merck', 'vwr', 'macklin', 'alfa', 'acros', 'carlroth', 'tci', 'cdh'])
    name, cas = r.choice(CHEM)
    size, unit = r.choice([(5, 'G'), (25, 'G'), (100, 'G'), (500, 'G'), (1, 'KG'), (100, 'ML'), (500, 'ML'), (1, 'L'), (2.5, 'L')])
    pack = f'{size}{unit}'
    y, m = r.randint(2026, 2031), r.randint(1, 12)
    pcode = None
    kw_lot = r.choice(['Lot: ', 'Lot No. ', 'Batch: ', 'Batch No.: ', 'LOT ', 'Lot/Batch No.: '])
    kw_art = ''
    if brand == 'sigma':
        art = f"{r.choice([dig(r, 6), r.choice('ABCHMPST') + dig(r, 4), dig(r, 5)])}-{pack}"
        batch = r.choice(['MKC', 'SHB', 'BCC', 'SLC', 'STBK', 'WXBD'])
        batch = batch + (let(r, 1) if len(batch) == 3 else '') + dig(r, 4)
        kw_lot = r.choice(['Lot # ', 'Lot: ', 'Batch: ', 'Source '])
        pcode = dig(r, 10) if r.random() < .4 else None
        lines = ['SIGMA-ALDRICH', 'Sigma-Aldrich, 3050 Spruce Street, St. Louis, MO 63103, USA']
    elif brand == 'merck':
        art = f"{r.choice('18')}.{dig(r, 5)}.{r.choice(['0100', '0250', '0500', '1000', '2500'])}"
        batch = r.choice('KSI') + dig(r, 8)
        kw_lot = r.choice(['', 'Lot '])
        lines = ['Merck', 'Merck KGaA, 64271 Darmstadt, Germany']
    elif brand == 'vwr':
        art, batch = f'{r.choice("23")}{dig(r, 4)}.{r.choice("23")}{dig(r, 2)}', f'{r.randint(18, 26)}{r.choice("ABCDEFGHKL")}{dig(r, 6)}'
        kw_art, lines = 'Product: ', ['VWR', 'VWR International, Rue Carnot, Fontenay-sous-Bois']
    elif brand == 'macklin':
        art, batch = f"{r.choice('ABCDPS')}{dig(r, 6)}-{pack.lower()}", 'C' + dig(r, 8)
        lines = ['MACKLIN', 'Shanghai Macklin Biochemical Co., Ltd.']
    elif brand == 'alfa':
        art = r.choice(['A', 'B', 'L', 'H', '0', '1', '4']) + dig(r, 4) + r.choice('123456789') + r.choice(['', '.22', '.30', '.AP', '.36'])
        batch, lines = r.choice([dig(r, 8), let(r, 1) + dig(r, 2) + let(r, 1) + dig(r, 3)]), ['Alfa Aesar', 'www.alfa.com']
        kw_art = r.choice(['', 'Cat. No. '])
    elif brand == 'acros':
        art, batch = r.choice('1234') + dig(r, 8), 'A0' + dig(r, 6)
        kw_art, lines = r.choice(['', 'Code: ', 'Cat. No.: ']), ['ACROS ORGANICS', 'Geel, Belgium']
    elif brand == 'carlroth':
        art, batch = r.choice([dig(r, 4), let(r, 1) + dig(r, 3)]) + '.' + r.choice('12345'), dig(r, 9)
        kw_art, kw_lot = r.choice(['Art.-Nr. ', 'Art. No. ']), r.choice(['Charge: ', 'Ch.-B.: '])
        lines = ['Carl Roth GmbH + Co. KG', 'Schoemperlenstr. 3-5, 76185 Karlsruhe']
    elif brand == 'tci':
        art, batch = r.choice('ABCDEMNPT') + dig(r, 4) + r.choice(['', f'-{pack}']), r.choice([let(r, 5) + '-' + let(r, 2), let(r, 3) + dig(r, 2)])
        if not any(ch.isdigit() for ch in batch): batch = batch[:-2] + dig(r, 2)
        kw_art, lines = r.choice(['', 'Product No. ']), ['TCI', 'Tokyo Chemical Industry Co., Ltd.']
    else:
        art, batch = '0' + dig(r, 5), dig(r, 6)
        kw_art, lines = r.choice(['Product Code: ', 'Code: ']), ['CDH', 'Central Drug House (P) Ltd., New Delhi']
    exp = printed = None
    if r.random() < .6:
        exp = f'{y}-{m:02d}'
        d = r.randint(13, 28)
        mon = 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split()[m - 1]
        printed, full = r.choice([(f'{m:02d}.{y}', 0), (f'{m:02d}/{y}', 0), (f'{y}-{m:02d}-{d}', 1), (f'{d}.{m:02d}.{y}', 1), (f'{mon} {y}', 0), (f'{mon}/{y % 100}', 0), (f'{m:02d}/{y % 100}', 0)])
        if full: exp += f'-{d}'
        printed = r.choice(['Exp: ', 'EXP ', 'Expiry date: ', 'Exp. Date: ', 'Use by ', 'Retest: ']) + printed
    has_cas = r.random() < .85
    truth = dict(brand=brand, article=art, batch=batch, cas=cas if has_cas else None, name=name, expiry=exp, pcode=pcode)
    return truth, dict(brand_lines=lines, article=kw_art + art, lot=kw_lot + batch + (f' {dig(r, 3)}' if brand == 'merck' else ''),
                       cas=f"{r.choice(['CAS-No: ', 'CAS: ', 'CAS No. ', 'CAS [', 'CAS '])}{cas}" if has_cas else None, exp=printed,
                       pcode=f'PCode: {pcode}' if pcode else None, pack=pack, order=dig(r, 9))


def render(r, t, p):
    """Flat label image. Three layouts: modern / centred / table."""
    W, H = r.choice([(1300, 800), (1200, 950), (1000, 1000)])
    bg = r.choice([(255, 255, 255), (250, 250, 245), (232, 240, 248), (255, 250, 225)])
    im = Image.new('RGB', (W, H), bg); g = ImageDraw.Draw(im)
    fam = FONTS[r.choice(['sans', 'sans', 'narrow'])]
    F = lambda s, b=False: ImageFont.truetype(f'{LIB}{fam[b]}.ttf', s)
    ink = r.choice([(15, 15, 15), (30, 30, 60)])
    fit = lambda txt, s, b, w: next((z for z in range(s, 17, -2) if F(z, b).getlength(txt) <= w), 18)
    def put(x, y, txt, s, b=False, w=None, anchor='la'):
        s = fit(txt, s, b, w or W - x - 40)
        g.text((x, y), txt, font=F(s, b), fill=ink, anchor=anchor)
        return y + int(s * 1.35)
    small = r.randint(21, 27)
    grade = r.choice(['ACS reagent', 'for synthesis', 'for analysis', 'puriss. p.a.', '99.5%', 'reagent grade'])
    hazard = r.sample(['Danger', 'H225 Highly flammable liquid and vapour.', 'H319 Causes serious eye irritation.', 'P210 Keep away from heat.',
                       'P305+P351+P338 IF IN EYES: Rinse cautiously with water.', 'EC No 200-662-2', 'UN 1090', 'Store at 2-8 °C', 'Made in Germany', 'For R&D use only.'], 6)
    layout = r.choice(['modern', 'centred', 'table'])
    if layout == 'modern':
        put(40, 30, p['article'], 52, True, W * .6); put(W - 40, 36, p['brand_lines'][0], 36, True, W * .3, 'ra')
        y = put(40, 110, t['name'], 60, True); y = put(40, y, grade, 32)
        y0 = y + 20; y = y0
        for h in hazard: y = put(40, y, h, small, False, W * .5)
        x = int(W * .58); y = y0
        for v in [p['lot'], p['exp'], p['cas'], p['pcode']]:
            if v: y = put(x, y, v, 32)
        y = put(x, y, p['order'], small)               # process order number, no keyword
        n = 14; c = 7                                   # noise square where the 2D code would be
        for i in range(n):
            for j in range(n):
                if r.random() < .5 or i == n - 1 or j == 0: g.rectangle([x + j * c, y + 10 + i * c, x + j * c + c - 1, y + 10 + i * c + c - 1], fill=ink)
    elif layout == 'centred':
        y = put(W // 2, 30, p['brand_lines'][0], 50, True, W - 80, 'ma')
        y = put(W // 2, y + 20, t['name'], 64, True, W - 80, 'ma'); y = put(W // 2, y, grade, 32, False, W - 80, 'ma')
        y = put(W // 2, y + 10, p['article'], 44, False, W - 80, 'ma')
        for v in [p['cas'], p['lot'], p['exp'], p['pcode']]:
            if v: y = put(W // 2, y + 4, v, 34, False, W - 80, 'ma')
        for h in hazard[:4]: y = put(W // 2, y, h, small, False, W - 80, 'ma')
    else:
        y = put(40, 30, p['brand_lines'][0], 46, True); y = put(40, y + 10, t['name'], 56, True); y = put(40, y, grade, 30) + 10
        for v in [p['article'], p['lot'], p['exp'], p['cas'], p['pcode']]:
            if not v: continue
            head, sep, val = v.partition(': ')
            if sep and r.random() < .6: put(40, y, head + ':', 32); put(int(W * .36), y, val, 34, True)
            else: put(40, y, v, 32)
            y += 50
        y = put(40, y, p['pack'].replace('ML', ' ml').replace('KG', ' kg').replace('G', ' g').replace('L', ' l'), 34)
        for h in hazard[:4]: y = put(40, y, h, small)
    put(40, H - 66, p['brand_lines'][1], 22); put(40, H - 34, 'SYNTHETIC TEST LABEL - NOT A PRODUCT', 18)
    return np.array(im)[:, :, ::-1], layout


def photo(r, flat):
    """Label on a bottle, photographed: cylinder, perspective, lighting, glare, blur, noise, JPEG."""
    rng = np.random.default_rng(r.randrange(2 ** 32))
    h, w = flat.shape[:2]
    half = np.radians(r.uniform(20, 58)); R = w / (2 * half); cw = int(2 * R * np.sin(half))
    xs = (np.arange(cw) - cw / 2) / R; th = np.arcsin(np.clip(xs, -1, 1))
    sag = r.uniform(-.12, .12) * R
    ph = int(h + abs(sag) + 4)
    mx = np.repeat((th * R + w / 2)[None].astype('f4'), ph, 0)
    my = np.arange(ph)[:, None] - sag * (np.cos(th) - np.cos(half))[None] - max(0, -sag) * (1 - np.cos(half))
    lab = cv2.remap(flat, mx, my.astype('f4'), cv2.INTER_LINEAR, borderValue=(70, 60, 50))
    lab = (lab * (.55 + .45 * np.cos(th - r.uniform(-.5, .5)))[None, :, None]).clip(0, 255)
    CW, CH = 1449, 2576
    s = r.uniform(.72, .95) * CW / cw
    q = np.float32([[0, 0], [cw, 0], [cw, ph], [0, ph]])
    a = np.radians(r.gauss(0, 6)); rot = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    d = (q - q.mean(0)) * s @ rot.T + [CW / 2, CH / 2 + r.uniform(-300, 300)] + rng.normal(0, 18, (4, 2))
    M = cv2.getPerspectiveTransform(q, d.astype('f4'))
    bg = cv2.resize(rng.normal(r.uniform(60, 190), 25, (12, 8, 3)).astype('f4'), (CW, CH), interpolation=cv2.INTER_CUBIC)
    mask = cv2.warpPerspective(np.ones(lab.shape[:2], 'f4'), M, (CW, CH))[..., None]
    im = bg * (1 - mask) + cv2.warpPerspective(lab.astype('f4'), M, (CW, CH), flags=cv2.INTER_AREA) * mask
    if r.random() < .35:
        gx = r.uniform(.2, .8) * CW; X = np.arange(CW)
        im += (r.uniform(40, 130) * np.exp(-((X - gx) / r.uniform(25, 70)) ** 2))[None, :, None]
    im = im * r.uniform(.6, 1.1)
    im = cv2.GaussianBlur(im, (0, 0), r.uniform(.4, 1.7)) + rng.normal(0, r.uniform(1, 6), im.shape)
    return im.clip(0, 255).astype('u1'), r.randint(72, 93)


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('out'); ap.add_argument('--n', type=int, default=60); ap.add_argument('--seed', type=int, default=1)
    a = ap.parse_args(); out = Path(a.out); (out / 'img').mkdir(parents=True, exist_ok=True)
    assert all(cas_ok(c) for _, c in CHEM)
    r = random.Random(a.seed); truth = {}
    for i in range(a.n):
        t, p = record(r); flat, layout = render(r, t, p); im, q = photo(r, flat)
        k = f's{a.seed}_{i:03d}_{t["brand"]}'; cv2.imwrite(str(out / 'img' / f'{k}.jpg'), im, [cv2.IMWRITE_JPEG_QUALITY, q])
        truth[k] = {**t, 'layout': layout}
    (out / 'truth.json').write_text(json.dumps(truth, indent=1, ensure_ascii=False))


if __name__ == '__main__':
    main()
