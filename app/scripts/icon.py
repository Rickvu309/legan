"""Print an icon from a reference screen as a JS entry: python3 scripts/icon.py <name> <screen> <x> <y> [--keep-color]
The x and y are the ICON coordinates listed in ref/dump/<screen>.txt."""
import re, sys, json
from pathlib import Path
ref = Path(__file__).resolve().parent.parent / 'ref' / 'dump'
def find(screen, x, y):
    for line in (ref / f'{screen}.txt').read_text().splitlines():
        if not line.startswith('ICON'): continue
        _, lx, ly, size, svg = line.split(' ', 4)
        if abs(float(lx) - x) < 1.5 and abs(float(ly) - y) < 1.5:
            return size, svg
    raise SystemExit(f'no icon at {screen} {x},{y}')
def clean(svg, keep):
    svg = re.sub(r' width="[^"]*" height="[^"]*"', '', svg, count=1)
    if not keep:
        svg = re.sub(r'(fill|stroke)="#(?!ffffff)[0-9a-fA-F]{6}"', r'\1="currentColor"', svg)
    return svg
def entry(name, screen, x, y, keep=False):
    size, svg = find(screen, x, y)
    return f'  {json.dumps(name)}: {json.dumps(clean(svg, keep))},'
if __name__ == '__main__':
    a = sys.argv[1:]
    print(entry(a[0], a[1], float(a[2]), float(a[3]), '--keep-color' in a))
