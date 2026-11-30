"""Voie lactée en nuage de points : un point tous les STEP degrés sur la sphère céleste, gardé s'il est dans au moins
un des contours ol1..ol5 de d3-celestial ; sa valeur = nombre de niveaux qui le contiennent (1 à 5).
Usage : python3 -I voie.py <dossier des données> -> imprime le tableau JSON [ra×10, dec×10, niveau, ...]"""
import json, math, sys

src = sys.argv[1]
STEP = 2.0

def inside(x, y, ring):
    c = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        if (y1 > y) != (y2 > y):
            xi = x1 + (y - y1) * (x2 - x1) / (y2 - y1)
            if x < xi:
                c = not c
    return c

levels = {}
for f in json.load(open(src + '/mw.json'))['features']:
    lv = int(f['id'][2:])
    levels.setdefault(lv, []).extend(f['geometry']['coordinates'])

pts = []
dec = -90 + STEP / 2
while dec < 90:
    n = max(1, int(round(360 * math.cos(math.radians(dec)) / STEP)))
    for k in range(n):
        lon = -180 + (k + 0.5) * 360.0 / n
        v = 0
        for lv, polys in levels.items():
            for poly in polys:
                cnt = sum(1 for ring in poly if inside(lon, dec, ring))
                if cnt % 2 == 1:
                    v += 1
                    break
        if v:
            pts += [round((lon % 360) * 10), round(dec * 10), v]
    dec += STEP
print(json.dumps(pts, separators=(',', ':')))
sys.stderr.write('points %d\n' % (len(pts) // 3))
