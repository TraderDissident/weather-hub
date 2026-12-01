"""Voie lactée en nuage de points : un point tous les STEP degrés sur la sphère céleste, gardé s'il est dans au moins
un des contours ol1..ol5 de d3-celestial ; sa valeur = nombre de niveaux qui le contiennent (1 à 5).
Usage : python3 -I voie.py <dossier des données> -> imprime le tableau JSON [ra×10, dec×10, niveau, ...]"""
import json, math, sys

src = sys.argv[1]
STEP = 2.0

def inside(x, y, ring):
    """Rayon le long du méridien, du point vers le pôle Nord céleste, compté sur la sphère : chaque côté est pris par
    le plus court chemin en longitude. Le test plan d'avant ignorait le passage de 180° à -180° ; les contours qui
    font le tour du ciel (bords de la bande) remplissaient alors toute une couronne autour du pôle Sud céleste, à
    toutes les ascensions droites (Matt, 01/12 : « un cercle presque parfait en dessous du globe »). Le pôle Nord est
    hors de la Voie lactée, il sert de dehors."""
    c = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        # Longitudes relatives au méridien testé ; demi-ouvert (a <= 0 < b) pour qu'un sommet posé pile sur le
        # méridien ne compte qu'une fois, et pas du tout s'il n'est qu'un aller-retour.
        a = (x1 - x + 540) % 360 - 180
        b = a + (x2 - x1 + 540) % 360 - 180
        if (a <= 0 < b) or (b <= 0 < a):
            if y1 + (y2 - y1) * (-a / (b - a)) > y:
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
