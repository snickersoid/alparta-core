#!/usr/bin/env python3
"""Detect site watermarks on part photos (tesseract OCR): site addresses, shop names.
Usage: python3 wm_detect.py <file.jpg> [...]  -> JSON {sha: {"wm": true/false, "hit": "..."}} on stdout.
Several image variants are checked: as is, x2 grayscale with contrast, inverted - semi-transparent marks are easier to see this way."""
import json, os, re, subprocess, sys, tempfile
from PIL import Image, ImageOps, ImageEnhance

PAT = re.compile(r"(avto|auto[a-z]{0,8}\.(ru|com)|www\.|[a-z0-9-]{3,}\s?\.\s?(ru|com|net|su|рф)\b)", re.I)

def ocr(img):
    with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as f:
        img.save(f.name)
        try:
            out = subprocess.run(['tesseract', f.name, '-', '-l', 'eng+rus', '--psm', '11'], capture_output=True, text=True, timeout=60).stdout
        finally:
            os.unlink(f.name)
    return out

def check(path):
    im = Image.open(path).convert('RGB')
    w, h = im.size
    if max(w, h) < 900: im = im.resize((w * 2, h * 2), Image.LANCZOS)
    g = ImageOps.grayscale(im)
    variants = [im, ImageEnhance.Contrast(g).enhance(3.0), ImageOps.invert(ImageEnhance.Contrast(g).enhance(2.5))]
    # colored semi-transparent mark (pink/red/blue text over the photo): mask of 'colored' pixels, at several angles
    px = im.load(); W, H = im.size
    mask = Image.new("L", (W, H), 255); mp = mask.load(); n = 0
    for y in range(0, H):
        for x in range(0, W):
            r, gg, bb = px[x, y]
            if (r - gg > 35 and r - bb > 25) or (bb - r > 45 and bb - gg > 25):
                mp[x, y] = 0; n += 1
    if n > W * H * 0.004:
        for ang in (0, 22, -22, 35, -35):
            variants.append(mask.rotate(ang, expand=True, fillcolor=255))
    for v in variants:
        t = ocr(v)
        m = PAT.search(t.replace('\n', ' '))
        if m: return {'wm': True, 'hit': m.group(0)}
    return {'wm': False}

res = {}
for p in sys.argv[1:]:
    sha = os.path.basename(p).split('.')[0]
    try: res[sha] = check(p)
    except Exception as e: res[sha] = {'wm': None, 'err': str(e)[:100]}
print(json.dumps(res))
