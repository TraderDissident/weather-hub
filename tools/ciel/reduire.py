"""Réduit les données de d3-celestial (Olaf Frohn, licence BSD) en un petit fichier pour Weather Hub.
Usage : python3 -I reduire.py <dossier des données> <fichier js de sortie> <voie.json>
- étoiles jusqu'à la magnitude MAG : [ascension droite ×10 (0..3600), déclinaison ×10, magnitude ×10, indice de couleur B-V ×100]
- Voie lactée : nuage de points [ra×10, dec×10, niveau 1 à 5] (voie.py)
- constellations : lignes, en dixièmes de degré
"""
import json, math, sys

src, out = sys.argv[1], sys.argv[2]
MAG = 5.2
TOL = 0.6   # tolérance de simplification de la Voie lactée, en degrés

def ra_of(lon):
    return lon % 360.0

stars = []
for f in json.load(open(src + '/stars.6.json'))['features']:
    m = f['properties'].get('mag')
    if m is None or m > MAG:
        continue
    lon, lat = f['geometry']['coordinates']
    try:
        bv = float(f['properties'].get('bv') or 0.6)
    except ValueError:
        bv = 0.6
    stars.append([round(ra_of(lon) * 10), round(lat * 10), round(m * 10), round(bv * 100)])
stars.sort(key=lambda s: s[2])

def dist(a, b):
    dx = (a[0] - b[0] + 540) % 360 - 180
    return math.hypot(dx * math.cos(math.radians((a[1] + b[1]) / 2)), a[1] - b[1])

def simplify(pts):
    # Garde un point dès qu'il s'éloigne de TOL degrés du dernier gardé.
    out = [pts[0]]
    for p in pts[1:]:
        if dist(p, out[-1]) >= TOL:
            out.append(p)
    return out

mw = []
for f in json.load(open(src + '/mw.json'))['features']:
    level = int(f['id'][2:])
    for poly in f['geometry']['coordinates']:
        for ring in poly:
            r = simplify(ring)
            if len(r) < 4:
                continue
            flat = []
            for lon, lat in r:
                flat += [round(ra_of(lon) * 10), round(lat * 10)]
            mw.append([level, flat])

lines, line_ids = [], []   # line_ids : sigle de la constellation de chaque ligne (choix des constellations)
for f in json.load(open(src + '/constellations.lines.json'))['features']:
    for line in f['geometry']['coordinates']:
        line_ids.append(f['id'])
        flat = []
        for lon, lat in line:
            flat += [round(ra_of(lon) * 10), round(lat * 10)]
        lines.append(flat)

# Voie lactée : nuage de points calculé par voie.py (un point tous les 2°, valeur = nombre de niveaux 1 à 5).
mw = json.load(open(sys.argv[3]))
data = {'stars': stars, 'mw': mw, 'lines': lines, 'lineIds': line_ids}
js = ('/* Ciel réel du globe : données réduites de d3-celestial, (c) 2015 Olaf Frohn, licence BSD 3 clauses\n'
      '   (https://github.com/ofrohn/d3-celestial). Étoiles jusqu\'à la magnitude %.1f, Voie lactée en nuage de points,\n'
      '   lignes des constellations. Fichier engendré par Weather Hub, ne pas modifier à la main. */\n'
      'SM.SKYDATA = %s;\n') % (MAG, json.dumps(data, separators=(',', ':')))
open(out, 'w').write(js)
print('étoiles', len(stars), '· points Voie lactée', len(mw) // 3,
      '· lignes', len(lines), '· octets', len(js))
