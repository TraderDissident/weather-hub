/* Ciel réel derrière le globe (Matt, 30/11) : les vraies étoiles (2 061, jusqu'à la magnitude 5,2) et la Voie lactée
   (nuage de 1 756 points), à leur vraie place, qui tournent avec le regard exactement comme le soleil et la lune.
   Données : d3-celestial (Olaf Frohn, licence BSD), réduites par tools/ciel (SM.SKYDATA, js/skydata.js).
   - Projection : celle du soleil et de la lune (spaceBodies dans map.js) : l'angle entre l'astre et l'axe du regard,
     vu derrière la Terre, devient une distance au centre du globe (uK points par radian).
   - Tout est fait par la carte graphique (WebGL 1, points) : à chaque image, une matrice et l'heure sidérale, rien
     d'autre. Aucun dessin par le processeur, aucun canevas 2D refait (cause des gels de l'iPad en novembre).
   - Scintillement : seules les étoiles plus brillantes que la magnitude 2,5, doucement ; 10 images par seconde quand le
     globe ne tourne pas. Jamais avec « Animations : désactivées ».
   - Lune devant les étoiles (disque qui les cache), soleil qui les efface autour de lui. */
(function () {
  var RAD = Math.PI / 180;
  var S = {};
  var gl = null, W = 0, H = 0, lastArgs = null, lastAt = 0, timer = 0;

  var VS = [
    'attribute vec2 aPos;',      // ascension droite, déclinaison (radians)
    'attribute vec4 aCol;',      // couleur, intensité
    'attribute float aSize;',    // taille en points ; négative : taille angulaire (radians), pour la Voie lactée
    'attribute float aTw;',      // scintillement : 0 aucun, sinon phase
    // Traits des constellations (uSeg = 1) : aSize et aTw portent l'autre bout du trait (ascension droite, déclinaison).
    'uniform mat3 uM;',          // monde → vue lue en ligne (même matrice que le globe)
    'uniform float uGmst, uK, uPr, uTime, uAlpha, uSeg;',
    'uniform vec2 uC, uWH;',
    'varying vec4 vCol;',
    'vec3 dir(vec2 p) {',
    '  float lon = p.x - uGmst, lat = p.y;',
    '  return vec3(cos(lat) * sin(lon), sin(lat), cos(lat) * cos(lon)) * uM;',
    '}',
    'void main() {',
    '  vec3 v = dir(aPos);',
    /* Ciel visible : a <= 1,75 rad, soit v.z <= 0,178. Un bout de trait au-delà était envoyé hors de l'écran en haut à
       droite et le trait filait jusque-là (Matt, 01/12). Il est désormais ramené au bord du ciel visible, sur le grand
       cercle qui le relie à l'autre bout ; si les deux bouts sont au-delà, le trait disparaît. */
    '  if (uSeg > 0.5 && v.z > 0.178) {',
    '    vec3 o = dir(vec2(aSize, aTw));',
    '    if (o.z <= 0.178) {',
    '      float lo = 0.0, hi = 1.0;',
    '      for (int i = 0; i < 12; i++) {',
    '        float t = (lo + hi) * 0.5;',
    '        if (normalize(mix(o, v, t)).z > 0.178) hi = t; else lo = t;',
    '      }',
    '      v = normalize(mix(o, v, lo));',
    '    }',
    '  }',
    '  float a = acos(min(max(-v.z, -1.0), 1.0));',
    '  float h = length(v.xy);',
    '  vec2 d = h > 1e-6 ? v.xy / h : vec2(0.0);',
    '  vec2 s = uC + vec2(d.x, -d.y) * uK * a;',
    '  gl_Position = a > 1.75 ? vec4(2.0, 2.0, 2.0, 1.0) : vec4(s.x / uWH.x * 2.0 - 1.0, 1.0 - s.y / uWH.y * 2.0, 0.0, 1.0);',
    '  float tw = aTw > 0.0 && uSeg < 0.5 ? 0.86 + 0.14 * sin(uTime * (2.2 + aTw * 1.2) + aTw * 37.0) : 1.0;',
    '  gl_PointSize = (aSize < 0.0 ? -aSize * uK : aSize) * uPr;',
    '  vCol = vec4(aCol.rgb, aCol.a * tw * uAlpha);',
    '}'
  ].join('\n');
  var FS = [
    'uniform float uSoft, uLine;',
    'uniform vec3 uMoon, uSun;',
    'varying vec4 vCol;',
    'void main() {',
    '  float a = 1.0;',
    '  if (uLine < 0.5) {',   // points (étoiles, Voie lactée) ; les lignes n'ont pas de gl_PointCoord
    '    vec2 q = gl_PointCoord - 0.5;',
    '    float r = length(q) * 2.0;',
    '    if (r > 1.0) discard;',
    '    if (uSoft > 0.5) { a = 1.0 - r * r; a *= a; } else a = 1.0 - smoothstep(0.35, 1.0, r);   // Voie lactée : profil large qui se fond',
    '  }',
    '  vec2 fc = gl_FragCoord.xy;',
    '  if (uMoon.z > 0.0 && distance(fc, uMoon.xy) < uMoon.z) discard;',
    '  if (uSun.z > 0.0) a *= smoothstep(uSun.z * 0.2, uSun.z * 0.75, distance(fc, uSun.xy));',
    '  float k = vCol.a * a;',
    '  gl_FragColor = vec4(vCol.rgb * k, k);',
    '}'
  ].join('\n');

  function shader(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error('sky shader: ' + gl.getShaderInfoLog(s));
    return s;
  }

  // Couleur d'une étoile d'après son indice B-V : bleutée (chaudes) → blanche → orangée (froides).
  function bvColor(bv) {
    var stops = [[-0.3, 0.68, 0.78, 1.0], [0.0, 0.82, 0.88, 1.0], [0.4, 1.0, 0.98, 0.95], [0.9, 1.0, 0.9, 0.75], [1.6, 1.0, 0.75, 0.52]];
    if (bv <= stops[0][0]) return stops[0].slice(1);
    for (var i = 1; i < stops.length; i++) {
      if (bv <= stops[i][0]) {
        var a = stops[i - 1], b = stops[i], t = (bv - a[0]) / (b[0] - a[0]);
        return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
      }
    }
    return stops[stops.length - 1].slice(1);
  }

  /* Deux calques WebGL : la Voie lactée en basse définition (0,35 pixel par point : elle est floue, et ses grands
     points couvraient sinon environ 13 millions de pixels par image sur l'iPad), puis les étoiles (et les lignes des
     constellations) en pleine définition. */
  var layers = { mw: null, st: null };

  function makeLayer(cls) {
    var c = document.createElement('canvas');
    c.className = cls;
    var opts = { alpha: true, premultipliedAlpha: true, antialias: false, preserveDrawingBuffer: false };
    var g = c.getContext('webgl', opts) || c.getContext('experimental-webgl', opts);
    if (!g) return null;
    gl = g;
    var p;
    try {
      p = g.createProgram();
      g.attachShader(p, shader(g.VERTEX_SHADER, VS));
      g.attachShader(p, shader(g.FRAGMENT_SHADER, 'precision mediump float;\n' + FS));
      g.linkProgram(p);
      if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error('sky link: ' + g.getProgramInfoLog(p));
    } catch (e) { SM.diag.error(e.message); return null; }
    g.useProgram(p);
    var L = { cv: c, gl: g, loc: {}, buf: {}, cnt: {}, pr: 1 };
    ['aPos', 'aCol', 'aSize', 'aTw'].forEach(function (n) { L.loc[n] = g.getAttribLocation(p, n); });
    ['uM', 'uGmst', 'uK', 'uPr', 'uTime', 'uAlpha', 'uC', 'uWH', 'uSoft', 'uLine', 'uSeg', 'uMoon', 'uSun'].forEach(function (n) { L.loc[n] = g.getUniformLocation(p, n); });
    g.disable(g.DEPTH_TEST);
    g.enable(g.BLEND);
    g.blendFunc(g.ONE, g.ONE);
    return L;
  }

  function upload(L, name, arr) {
    var g = L.gl;
    L.buf[name] = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, L.buf[name]);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array(arr), g.STATIC_DRAW);
    L.cnt[name] = arr.length / 8;
  }

  function buildBuffers() {
    var D = SM.SKYDATA, st = [], mw = [], ln = [], i;
    for (i = 0; i < D.stars.length; i++) {
      var s = D.stars[i], m = s[2] / 10, c = bvColor(s[3] / 100);
      var size = Math.max(2, Math.min(7, 5.2 - 0.62 * m)), inten = Math.max(0.42, Math.min(1, 1.15 - 0.12 * m));
      st.push(s[0] / 10 * RAD, s[1] / 10 * RAD, c[0], c[1], c[2], inten, size, m < 2.5 ? 1 + ((i * 0.618) % 1) * 1.5 : 0);
    }
    for (i = 0; i < D.mw.length; i += 3) {
      var lv = D.mw[i + 2];
      mw.push(D.mw[i] / 10 * RAD, D.mw[i + 1] / 10 * RAD, 0.72, 0.8, 1.0, 0.03 + 0.024 * lv, -7.5 * RAD, 0);
    }
    upload(layers.mw, 'mw', mw);
    upload(layers.st, 'stars', st);
    buildLines();
    centers();
  }
  /* Centre de chaque constellation (noms des constellations, Matt 01/12) : moyenne des directions de tous les bouts de
     ses traits, ramenée sur la sphère. Calculé une fois. */
  S.CENTERS = null;
  function centers() {
    if (S.CENTERS) return;
    var D = SM.SKYDATA, acc = {};
    D.lines.forEach(function (l, n) {
      var id = D.lineIds[n], c = acc[id] || (acc[id] = [0, 0, 0]);
      for (var k = 0; k + 1 < l.length; k += 2) {
        var a = l[k] / 10 * RAD, d = l[k + 1] / 10 * RAD;
        c[0] += Math.cos(d) * Math.cos(a); c[1] += Math.cos(d) * Math.sin(a); c[2] += Math.sin(d);
      }
    });
    S.CENTERS = {};
    Object.keys(acc).forEach(function (id) {
      var c = acc[id], h = Math.sqrt(c[0] * c[0] + c[1] * c[1]);
      S.CENTERS[id] = [Math.atan2(c[1], c[0]), Math.atan2(c[2], h)];
    });
  }
  /* Même projection que le shader (VS), sur le processeur, avec le dernier dessin : position à l'écran et angle a
     (au-delà de 1,75 rad, hors du ciel visible). */
  S.project = function (ra, dec) {
    var o = lastArgs;
    if (!o) return null;
    var lon = ra - o.gmst, cl = Math.cos(dec), x = cl * Math.sin(lon), y = Math.sin(dec), z = cl * Math.cos(lon), m = o.m;
    var vx = x * m[0] + y * m[1] + z * m[2], vy = x * m[3] + y * m[4] + z * m[5], vz = x * m[6] + y * m[7] + z * m[8];
    var a = Math.acos(Math.min(Math.max(-vz, -1), 1)), h = Math.sqrt(vx * vx + vy * vy);
    var dx = h > 1e-6 ? vx / h : 0, dy = h > 1e-6 ? vy / h : 0;
    return { x: o.cx + dx * o.k * a, y: o.cy - dy * o.k * a, a: a };
  };
  // Lignes des constellations choisies seulement (S.setConstellations) ; toutes si aucun choix n'a été posé.
  var lineSel = null;
  function buildLines() {
    var D = SM.SKYDATA, ln = [], L = layers.st;
    if (!L) return;
    D.lines.forEach(function (l, n) {
      if (lineSel && !lineSel[D.lineIds[n]]) return;
      for (var k = 0; k + 3 < l.length; k += 2) {
        var a0 = l[k] / 10 * RAD, d0 = l[k + 1] / 10 * RAD, a1 = l[k + 2] / 10 * RAD, d1 = l[k + 3] / 10 * RAD;
        // Chaque bout porte l'autre (à la place de la taille et du scintillement) : voir uSeg dans le shader.
        ln.push(a0, d0, 0.62, 0.76, 1.0, 0.32, a1, d1);
        ln.push(a1, d1, 0.62, 0.76, 1.0, 0.32, a0, d0);
      }
    });
    if (L.buf.lines) L.gl.deleteBuffer(L.buf.lines);
    upload(L, 'lines', ln);
  }
  S.setConstellations = function (list) {
    lineSel = {};
    list.forEach(function (k) { lineSel[k] = true; });
    buildLines();
  };
  // Noms des 88 constellations (français, nom latin pour l'anglais), par sigle de l'UAI.
  S.NAMES = {And: ['Andromède', 'Andromeda'], Ant: ['Machine pneumatique', 'Antlia'], Aps: ['Oiseau de paradis', 'Apus'], Aqr: ['Verseau', 'Aquarius'], Aql: ['Aigle', 'Aquila'], Ara: ['Autel', 'Ara'], Ari: ['Bélier', 'Aries'], Aur: ['Cocher', 'Auriga'], Boo: ['Bouvier', 'Boötes'], Cae: ['Burin', 'Caelum'], Cam: ['Girafe', 'Camelopardalis'], Cnc: ['Cancer', 'Cancer'], CVn: ['Chiens de chasse', 'Canes Venatici'], CMa: ['Grand Chien', 'Canis Major'], CMi: ['Petit Chien', 'Canis Minor'], Cap: ['Capricorne', 'Capricornus'], Car: ['Carène', 'Carina'], Cas: ['Cassiopée', 'Cassiopeia'], Cen: ['Centaure', 'Centaurus'], Cep: ['Céphée', 'Cepheus'], Cet: ['Baleine', 'Cetus'], Cha: ['Caméléon', 'Chamaeleon'], Cir: ['Compas', 'Circinus'], Col: ['Colombe', 'Columba'], Com: ['Chevelure de Bérénice', 'Coma Berenices'], CrA: ['Couronne australe', 'Corona Australis'], CrB: ['Couronne boréale', 'Corona Borealis'], Crv: ['Corbeau', 'Corvus'], Crt: ['Coupe', 'Crater'], Cru: ['Croix du Sud', 'Crux'], Cyg: ['Cygne', 'Cygnus'], Del: ['Dauphin', 'Delphinus'], Dor: ['Dorade', 'Dorado'], Dra: ['Dragon', 'Draco'], Equ: ['Petit Cheval', 'Equuleus'], Eri: ['Éridan', 'Eridanus'], For: ['Fourneau', 'Fornax'], Gem: ['Gémeaux', 'Gemini'], Gru: ['Grue', 'Grus'], Her: ['Hercule', 'Hercules'], Hor: ['Horloge', 'Horologium'], Hya: ['Hydre', 'Hydra'], Hyi: ['Hydre mâle', 'Hydrus'], Ind: ['Indien', 'Indus'], Lac: ['Lézard', 'Lacerta'], Leo: ['Lion', 'Leo'], LMi: ['Petit Lion', 'Leo Minor'], Lep: ['Lièvre', 'Lepus'], Lib: ['Balance', 'Libra'], Lup: ['Loup', 'Lupus'], Lyn: ['Lynx', 'Lynx'], Lyr: ['Lyre', 'Lyra'], Men: ['Table', 'Mensa'], Mic: ['Microscope', 'Microscopium'], Mon: ['Licorne', 'Monoceros'], Mus: ['Mouche', 'Musca'], Nor: ['Règle', 'Norma'], Oct: ['Octant', 'Octans'], Oph: ['Ophiuchus', 'Ophiuchus'], Ori: ['Orion', 'Orion'], Pav: ['Paon', 'Pavo'], Peg: ['Pégase', 'Pegasus'], Per: ['Persée', 'Perseus'], Phe: ['Phénix', 'Phoenix'], Pic: ['Peintre', 'Pictor'], Psc: ['Poissons', 'Pisces'], PsA: ['Poisson austral', 'Piscis Austrinus'], Pup: ['Poupe', 'Puppis'], Pyx: ['Boussole', 'Pyxis'], Ret: ['Réticule', 'Reticulum'], Sge: ['Flèche', 'Sagitta'], Sgr: ['Sagittaire', 'Sagittarius'], Sco: ['Scorpion', 'Scorpius'], Scl: ['Sculpteur', 'Sculptor'], Sct: ['Écu de Sobieski', 'Scutum'], Ser: ['Serpent', 'Serpens'], Sex: ['Sextant', 'Sextans'], Tau: ['Taureau', 'Taurus'], Tel: ['Télescope', 'Telescopium'], Tri: ['Triangle', 'Triangulum'], TrA: ['Triangle austral', 'Triangulum Australe'], Tuc: ['Toucan', 'Tucana'], UMa: ['Grande Ourse', 'Ursa Major'], UMi: ['Petite Ourse', 'Ursa Minor'], Vel: ['Voiles', 'Vela'], Vir: ['Vierge', 'Virgo'], Vol: ['Poisson volant', 'Volans'], Vul: ['Petit Renard', 'Vulpecula']};

  S.supported = function () { return !!(SM.SKYDATA && SM.globe && SM.globe.supported && SM.globe.supported()); };

  /* Crée les deux calques du ciel dans la boîte du globe, juste avant `before` (le globe). Faux si WebGL manque. */
  S.attach = function (box, before) {
    S.detach();
    if (!SM.SKYDATA) return false;
    layers.mw = makeLayer('gskymw');
    layers.st = layers.mw && makeLayer('gsky');
    if (!layers.mw || !layers.st) { S.detach(); return false; }
    buildBuffers();
    box.insertBefore(layers.mw.cv, before || null);
    box.insertBefore(layers.st.cv, before || null);
    gl = layers.st.gl;
    clearInterval(timer);
    timer = setInterval(S.twinkle, 100);
    return true;
  };

  S.detach = function () {
    clearInterval(timer); timer = 0;
    ['mw', 'st'].forEach(function (k) {
      var L = layers[k];
      if (!L) return;
      if (L.cv.parentNode) L.cv.parentNode.removeChild(L.cv);
      var x = L.gl.getExtension('WEBGL_lose_context');
      if (x) x.loseContext();
      layers[k] = null;
    });
    gl = null; lastArgs = null;
  };

  S.active = function () { return !!(layers.mw && layers.st); };
  // Les deux canevas, dans l'ordre où ils doivent se superposer (Voie lactée dessous).
  S.canvases = function () { return S.active() ? [layers.mw.cv, layers.st.cv] : []; };

  S.resize = function (w, h) {
    if (!S.active()) return;
    W = w; H = h;
    layers.mw.pr = 0.35;
    layers.st.pr = Math.min(window.devicePixelRatio || 1, 1.5);
    ['mw', 'st'].forEach(function (k) {
      var L = layers[k];
      L.cv.width = Math.max(2, Math.round(w * L.pr)); L.cv.height = Math.max(2, Math.round(h * L.pr));
      L.cv.style.width = w + 'px'; L.cv.style.height = h + 'px';
      L.gl.viewport(0, 0, L.cv.width, L.cv.height);
    });
  };

  function bind(L, name) {
    var g = L.gl, loc = L.loc;
    g.bindBuffer(g.ARRAY_BUFFER, L.buf[name]);
    g.enableVertexAttribArray(loc.aPos); g.vertexAttribPointer(loc.aPos, 2, g.FLOAT, false, 32, 0);
    g.enableVertexAttribArray(loc.aCol); g.vertexAttribPointer(loc.aCol, 4, g.FLOAT, false, 32, 8);
    g.enableVertexAttribArray(loc.aSize); g.vertexAttribPointer(loc.aSize, 1, g.FLOAT, false, 32, 24);
    g.enableVertexAttribArray(loc.aTw); g.vertexAttribPointer(loc.aTw, 1, g.FLOAT, false, 32, 28);
  }

  var twT = 0, twAt = 0;
  function common(L, o) {
    var g = L.gl, loc = L.loc, pr = L.pr;
    g.clearColor(0, 0, 0, 0);
    g.clear(g.COLOR_BUFFER_BIT);
    g.uniformMatrix3fv(loc.uM, false, o.m);
    g.uniform1f(loc.uGmst, o.gmst);
    g.uniform1f(loc.uK, o.k);
    g.uniform1f(loc.uPr, pr);
    // Horloge du scintillement : elle avance à la vitesse choisie (Réglages › Scintillement), arrêtée s'il est éteint.
    var tn = Date.now();
    if (twAt) twT = (twT + (tn - twAt) / 1000 * (o.tw || 0)) % 600;
    twAt = tn;
    g.uniform1f(loc.uTime, o.still ? 0 : twT);
    g.uniform2f(loc.uC, o.cx, o.cy);
    g.uniform2f(loc.uWH, W, H);
    g.uniform3f(loc.uMoon, o.moon ? o.moon[0] * pr : 0, o.moon ? (H - o.moon[1]) * pr : 0, o.moon ? o.moon[2] * pr : 0);
    g.uniform3f(loc.uSun, o.sun ? o.sun[0] * pr : 0, o.sun ? (H - o.sun[1]) * pr : 0, o.sun ? o.sun[2] * pr : 0);
    g.uniform1f(loc.uLine, 0); g.uniform1f(loc.uSeg, 0); g.uniform1f(loc.uAlpha, 1);
  }

  /* o : { m (Float32Array 9, matrice du globe), gmst (radians), cx, cy, k (points par radian), moon [x, y, r] ou null,
     sun [x, y, r] ou null, mw (Voie lactée), lines (constellations), still (pas de scintillement) } */
  S.draw = function (o, starsOnly) {
    if (!S.active() || !W) return;
    lastArgs = o; lastAt = Date.now();
    var L;
    if (!starsOnly) {
      L = layers.mw;
      common(L, o);
      if (o.mw) { bind(L, 'mw'); L.gl.uniform1f(L.loc.uSoft, 1); L.gl.uniform1f(L.loc.uAlpha, o.mwA === undefined ? 1 : o.mwA); L.gl.drawArrays(L.gl.POINTS, 0, L.cnt.mw); }
    }
    L = layers.st;
    common(L, o);
    if (o.lines) { bind(L, 'lines'); L.gl.uniform1f(L.loc.uLine, 1); L.gl.uniform1f(L.loc.uSeg, 1); L.gl.uniform1f(L.loc.uSoft, 0); L.gl.drawArrays(L.gl.LINES, 0, L.cnt.lines); L.gl.uniform1f(L.loc.uLine, 0); L.gl.uniform1f(L.loc.uSeg, 0); }
    bind(L, 'stars'); L.gl.uniform1f(L.loc.uSoft, 0); L.gl.drawArrays(L.gl.POINTS, 0, L.cnt.stars);
  };

  // Scintillement quand le globe ne bouge pas : seules les étoiles sont refaites, et seulement si personne ne l'a fait
  // depuis 90 ms.
  S.twinkle = function () {
    if (!S.active() || !lastArgs || lastArgs.still || !lastArgs.tw || document.hidden || Date.now() - lastAt < 90) return;
    S.draw(lastArgs, true);
  };

  SM.starsky = S;
})();
