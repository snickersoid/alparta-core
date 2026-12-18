#!/usr/bin/env python3
"""Site watermarks on part photos: photos are assembled into numbered sheets of 12, a vision model (via the WM_VISION_CMD wrapper)
reviews the sheets and names the numbers carrying watermarks/site or shop captions. A manufacturer logo on the part itself
or its packaging is not a mark. Result: data/wm_flags.json {sha: {"wm": bool, "what": "..."}} (appended).
Usage: python3 wm_vision.py <sha> [sha ...]   (sha of files from data/pimg)"""
import json, os, re, subprocess, sys
from PIL import Image, ImageDraw, ImageFont

D = os.environ.get('ALPARTA_DATA_DIR') or os.path.join(os.path.dirname(os.path.abspath(__file__)), 'data')
OUT = D + '/wm_flags.json'
TMP = os.environ.get('WM_TMP_DIR', '/tmp/wmm'); os.makedirs(TMP, exist_ok=True)
flags = json.load(open(OUT)) if os.path.exists(OUT) else {}
shas = [s for s in sys.argv[1:] if s not in flags and os.path.exists(f'{D}/pimg/{s}.jpg')]
try: font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf', 34)
except Exception: font = ImageFont.load_default()

def sheet(batch, k):
    C, S = 4, 300
    im = Image.new('RGB', (C * S, ((len(batch) + C - 1) // C) * S), 'white'); dr = ImageDraw.Draw(im)
    for i, s in enumerate(batch):
        try:
            p = Image.open(f'{D}/pimg/{s}.jpg').convert('RGB'); p.thumbnail((S - 10, S - 10))
            x, y = (i % C) * S, (i // C) * S
            im.paste(p, (x + (S - p.width) // 2, y + (S - p.height) // 2))
            dr.rectangle([x, y, x + 46, y + 40], fill='black'); dr.text((x + 6, y + 2), str(i + 1), fill='yellow', font=font)
            dr.rectangle([x, y, x + S - 1, y + S - 1], outline='#999')
        except Exception: pass
    f = f'{TMP}/sheet_{k}.jpg'; im.save(f, quality=88); return f

batches = [shas[i:i + 12] for i in range(0, len(shas), 12)]
for g in range(0, len(batches), 4):           # up to 4 sheets per call
    group = batches[g:g + 4]
    files = [sheet(b, g + j) for j, b in enumerate(group)]
    prompt = ('Посмотри файлы ' + ', '.join(files) + ' (инструмент Read). На каждом листе пронумерованные фото автозапчастей. '
              'Найди фото, на которых есть ВОДЯНОЙ ЗНАК или надпись сайта/магазина поверх фото (например адрес сайта, логотип магазина, '
              'полупрозрачный текст или повторяющийся узор логотипов поверх всего фото). Фирменная надпись производителя НА САМОЙ ДЕТАЛИ или на её упаковке — '
              'НЕ водяной знак. Линейка-масштаб рядом с деталью — отметь как "линейка". Ответь ТОЛЬКО JSON без пояснений: '
              '{"sheet_<номер листа по порядку файлов, с 1>": {"<номер фото>": "что за знак"}} — только фото со знаком или линейкой; если на листе чисто — пустой объект.')
    r = subprocess.run([os.environ.get('WM_VISION_CMD', 'claude'), '-p', prompt, '--model', 'sonnet', '--allowedTools', 'Read', '--output-format', 'text'],
                       capture_output=True, text=True, timeout=900, cwd=TMP)
    m = re.search(r'\{[\s\S]*\}', r.stdout)
    try: res = json.loads(m.group(0)) if m else {}
    except Exception: res = {}
    if not m: print('no answer:', r.stdout[-300:], r.stderr[-300:]); continue
    for j, b in enumerate(group):
        found = res.get(f'sheet_{j + 1}', {}) or {}
        for i, s in enumerate(b):
            what = found.get(str(i + 1))
            flags[s] = {'wm': bool(what), 'what': what or ''}
    json.dump(flags, open(OUT, 'w'), ensure_ascii=False)
    print('sheets', g + 1, '-', g + len(group), ':', sum(1 for b in group for s in b if flags[s]['wm']), 'with mark out of', sum(len(b) for b in group))
print('total checked', len(flags), 'with mark', sum(1 for v in flags.values() if v['wm']))
