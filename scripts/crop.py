#!/usr/bin/env python3
"""把時間表的圖切開放大，字才讀得準（README「自己做一個」）。需要 Pillow，Claude 的環境裡已經有。

  python3 scripts/crop.py day1.png                           印出圖的寬和高
  python3 scripts/crop.py day1.png 88-266 266-444            照左右位置切成直條，一條一個舞台，放大 3 倍
  python3 scripts/crop.py day1.png 620,700,800,860 --zoom 6  只放大一格（左,上,右,下）
"""
import os
import sys

try:
    from PIL import Image
except ImportError:
    sys.exit('需要 Pillow：python3 -m pip install pillow')

TALL, OVERLAP = 1500, 150  # a long strip becomes several pictures, or it would be shrunk again when it is read


def main(args):
    zoom = 3
    if '--zoom' in args:
        i = args.index('--zoom')
        zoom = int(args[i + 1])
        del args[i:i + 2]
    if not args:
        sys.exit(__doc__)
    picture = Image.open(args[0]).convert('RGB')
    name = os.path.splitext(os.path.basename(args[0]))[0]
    if len(args) == 1:
        print(f'{picture.width} x {picture.height}')
        return
    os.makedirs('crops', exist_ok=True)
    for area in args[1:]:
        n = [int(x) for x in area.replace('-', ',').split(',')]
        box = (n[0], 0, n[1], picture.height) if len(n) == 2 else tuple(n)
        if len(box) != 4 or box[0] >= box[2] or box[1] >= box[3] or box[2] > picture.width or box[3] > picture.height:
            sys.exit(f'範圍 {area} 不對，這張圖是 {picture.width} x {picture.height}')
        big = picture.crop(box)
        big = big.resize((big.width * zoom, big.height * zoom), Image.LANCZOS)
        tops = [0]
        while tops[-1] + TALL < big.height:
            tops.append(tops[-1] + TALL - OVERLAP)
        for k, top in enumerate(tops, 1):
            part = f'-{k}' if len(tops) > 1 else ''
            file = f'crops/{name}-{area.replace(",", "_")}{part}.png'
            big.crop((0, top, big.width, min(big.height, top + TALL))).save(file)
            print(file)


main(sys.argv[1:])
