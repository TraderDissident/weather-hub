/* Carte du monde : jour, nuit et crépuscule à la minute, soleil et lune à leur aplomb, fuseaux horaires,
   villes avec leur météo et leur heure, horloges ou cartes météo en dessous. */
(function () {
  var U = SM.U, I = SM.i18n, IC = SM.icons, CO = SM.codes;
  var PI = Math.PI, RAD = PI / 180;

  /* ---------- projection de Miller, de 75° N à 58° S, coupée au détroit de Béring (169° O) ---------- */
  /* Coupée avant à 172,5° O, une bordure de fuseau : un bout de la Tchoukotka (Russie) restait au bord gauche (Matt,
     26/11). La règle des heures suit la coupure (rulerHTML). */
  var LON0 = -169, LAT_N = 75, LAT_S = -58;
  function miller(lat) { return 1.25 * Math.log(Math.tan(PI / 4 + 0.4 * lat * RAD)); }
  var MT = miller(LAT_N), MB = miller(LAT_S);
  var ASPECT = (MT - MB) / (2 * PI), ASPECT0 = ASPECT;
  /* Plein écran : la carte garde sa largeur et montre plus de nord avec la hauteur libre (jusqu'à 84° N, au-delà
     il n'y a plus de terres). Le sud ne bouge pas. Hors plein écran : 75° N comme avant. */
  var NORTH_MAX = 84;
  function setNorth(lat, south) {
    LAT_N = lat; LAT_S = south === undefined ? -58 : south;
    MT = miller(LAT_N); MB = miller(LAT_S); ASPECT = (MT - MB) / (2 * PI);
  }
  /* Paysage, hors plein écran : la carte prend la largeur de la rangée de boutons ; si la hauteur manque, le sud est
     rogné (jusqu'à 45° S, sous l'Australie et Tahiti), le nord reste à 75°. null si cela ne suffit pas. */
  var SOUTH_MIN = -45;
  // Bornes de latitude pour un rapport hauteur / largeur voulu (voir M.resize, paysage).
  function fitLat(ratio) {
    var span = ratio * 2 * PI, n = miller(75), sm = miller(-58), base = n - sm, extra = span - base;
    var inv = function (m) { return (2.5 * Math.atan(Math.exp(0.8 * m)) - 0.625 * PI) / RAD; };
    if (extra >= 0) {
      // Jusqu'à 85° N et 80° S : au-delà, la projection étire trop les pôles.
      var n2 = Math.min(n + extra, miller(85)), s2 = Math.max(sm - (extra - (n2 - n)), miller(-80));
      return [inv(n2), inv(s2)];
    }
    var s3 = Math.min(sm - extra, miller(SOUTH_MIN)), left = span - (n - s3), n3 = Math.max(n + Math.min(0, left), miller(73));
    return [inv(n3), inv(s3)];
  }
  function southFor(ratio) {
    var mb = miller(75) - ratio * 2 * PI;
    if (mb <= miller(-58)) return -58;
    if (mb > miller(SOUTH_MIN)) return null;
    return (2.5 * Math.atan(Math.exp(0.8 * mb)) - 0.625 * PI) / RAD;
  }
  function northFor(ratio) {
    var mt = Math.min(MB + ratio * 2 * PI, miller(NORTH_MAX));
    if (mt <= miller(75)) return 75;
    return (2.5 * Math.atan(Math.exp(0.8 * mt)) - 0.625 * PI) / RAD;
  }
  // Hauteur de référence des étiquettes placées à la main : celle de la carte à 75° N, pour qu'elles restent à la
  // même distance de leur point quand le plein écran agrandit la carte vers le nord.
  function labH() { return st.w * ASPECT0; }
  function fx(lon) { return (((lon - LON0) % 360) + 360) % 360 / 360; }
  var EQ = false; // vrai pendant le dessin des textures du globe (projection équirectangulaire, Terre entière)
  function fy(lat) { return EQ ? (90 - lat) / 180 : (MT - miller(U.clamp(lat, -85, 85))) / (MT - MB); }
  function latAt(f) { var m = MT - f * (MT - MB); return (2.5 * Math.atan(Math.exp(0.8 * m)) - 0.625 * PI) / RAD; }

  /* ---------- tracé des terres, décodé une fois ---------- */
  /* ---------- tracés : terres (anneaux fermés) et frontières (lignes), décodés une fois ---------- */
  function decodeList(list) {
    return (list || []).map(function (r) {
      var out = new Float32Array(r.length), x = 0, y = 0, prev = null, shift = 0, lo = 1e9, hi = -1e9;
      for (var i = 0; i < r.length; i += 2) {
        x += r[i]; y += r[i + 1];
        // Déroule les longitudes : un tracé qui franchit la ligne de changement de date reste continu.
        var lon = x / 20 + shift;
        if (prev !== null && lon - prev > 180) { shift -= 360; lon -= 360; }
        else if (prev !== null && lon - prev < -180) { shift += 360; lon += 360; }
        prev = lon;
        out[i] = lon; out[i + 1] = y / 20;
        if (lon < lo) lo = lon; if (lon > hi) hi = lon;
      }
      out.lo = lo; out.hi = hi;
      return out;
    });
  }
  var rings = null, borders = null;

  var st = {
    root: null, box: null, cv: null, ctx: null, day: null, night: null, tmp: null, mask: null, tw: null,
    w: 0, h: 0, pr: 1, minuteKey: '', cards: 'clocks', style: 'nature', places: [], hands: []
  };

  function canvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  // Safari ne rend la mémoire d'un canevas qu'au passage du ramasse-miettes ; le ramener à 0 × 0 la libère tout de suite.
  function free(c) { if (c && c.getContext && c.width) { c.width = 0; c.height = 0; } }
  /* Fonds de jour et de nuit gardés d'une ouverture à l'autre. Mesuré sur l'iPad : les redessiner (images satellite
     reprojetées ligne par ligne, ou tracé des terres et des frontières) prenait 4,6 à 4,8 s à CHAQUE ouverture de la
     carte. Ils ne dépendent que du style, de la taille et de la projection : on ne les refait que si l'un change.
     Coût : deux canevas de la taille de la carte gardés en mémoire (environ 4 Mo chacun sur l'iPad). */
  /* Deux entrées : à chaque ouverture, la carte est d'abord dimensionnée avant que ses réglages ne montent dans
     l'en-tête, puis redimensionnée à sa vraie taille ; avec une seule entrée, chacune chassait l'autre. */
  var layerCache = [];
  function freeLayers() {
    free(st.tmp); free(st.mask); free(st.tw);
    st.day = st.night = st.tmp = st.mask = st.tw = null;
  }

  /* Dessine chaque tracé à chaque copie de la carte (−360°, 0, +360°) qui touche le cadre.
     Tracé qui fait le tour d'un pôle (la côte de l'Antarctique, de 180° O à 180° E) : il se refermait par une ligne
     droite à 84,35° S, et tout ce qui est plus au sud restait peint en mer, d'où un disque bleu au pôle Sud du globe
     (Matt, 30/11). Pour le remplissage (closed = true), il se referme maintenant par le pôle ; pour le trait de côte
     (closed = 'coast'), il reste ouvert : pas de trait le long de la ligne de fermeture. */
  function trace(g, list, w, h, pr, closed) {
    var sx = w * pr / 360, sy = h * pr;
    g.beginPath();
    for (var k = 0; k < list.length; k++) {
      var r = list[k];
      for (var c = -1; c <= 1; c++) {
        var off = c * 360 - LON0;
        if (r.hi + off < 0 || r.lo + off > 360) continue;
        for (var i = 0; i < r.length; i += 2) {
          var X = (r[i] + off) * sx, Y = fy(r[i + 1]) * sy;
          if (i === 0) g.moveTo(X, Y); else g.lineTo(X, Y);
        }
        if (!closed) continue;
        var n = r.length;
        if (Math.abs(r[n - 2] - r[0]) > 359) {
          if (closed === 'coast') continue;
          var Yp = fy(r[1] < 0 ? -90 : 90) * sy;
          g.lineTo((r[n - 2] + off) * sx, Yp); g.lineTo((r[0] + off) * sx, Yp);
        }
        g.closePath();
      }
    }
  }
  function traceLand(g, w, h, pr, coast) { if (!rings) rings = decodeList(SM.WORLD); trace(g, rings, w, h, pr, coast ? 'coast' : true); }
  function traceBorders(g, w, h, pr) { if (!borders) borders = decodeList(SM.BORDERS); trace(g, borders, w, h, pr, false); }

  /* ---------- images NASA (domaine public), rangées dans l'app : Blue Marble le jour, lumières des villes la nuit ---------- */
  var EARTH = { day: null, night: null, ready: false, waiting: [] };
  function loadEarth(cb) {
    if (EARTH.ready) { cb(); return; }
    EARTH.waiting.push(cb);
    if (EARTH.day) return;
    var n = 0;
    function done() {
      if (++n < 2) return;
      EARTH.ready = true;
      var w = EARTH.waiting; EARTH.waiting = [];
      w.forEach(function (f) { f(); });
    }
    EARTH.day = new Image(); EARTH.night = new Image();
    EARTH.day.onload = EARTH.night.onload = done;
    EARTH.day.onerror = EARTH.night.onerror = function () { SM.diag.warn('images satellite introuvables'); };
    EARTH.day.src = 'img/earth-day.jpg'; EARTH.night.src = 'img/earth-night.jpg';
  }

  /* Reprojette une image équirectangulaire (Terre entière, 180° O à gauche) ligne par ligne. */
  function drawEquirect(g, img, cw, ch, y0, y1) {
    var iw = img.naturalWidth, ih = img.naturalHeight;
    var x0 = (LON0 + 180) / 360 * iw, d1 = (iw - x0) / iw * cw;
    for (var y = y0 || 0, end = y1 === undefined ? ch : Math.min(y1, ch); y < end; y++) {
      var lat = EQ ? 90 - (y + 0.5) / ch * 180 : latAt((y + 0.5) / ch);
      var sy = U.clamp((90 - lat) / 180 * ih, 0, ih - 1);
      g.drawImage(img, x0, sy, iw - x0, 1, 0, y, d1, 1);
      if (x0 > 0) g.drawImage(img, 0, sy, x0, 1, d1, y, cw - d1, 1);
    }
  }

  /* ---------- les styles ---------- */
  function stops(g, ch, list) {
    var gr = g.createLinearGradient(0, 0, 0, ch);
    list.forEach(function (s) { gr.addColorStop(U.clamp(fy(s[0]), 0, 1), s[1]); });
    return gr;
  }

  var STYLES = {
    nature: {
      oceanDay: [[75, '#0b2a4c'], [30, '#15507f'], [0, '#1d6aa3'], [-30, '#15507f'], [-58, '#0b2a4c']],
      landDay: [[75, '#e4ecf1'], [68, '#b3c2bd'], [60, '#4f6e52'], [50, '#5f8456'], [42, '#7c9257'], [33, '#b8a26f'],
        [24, '#c2a873'], [15, '#93995e'], [6, '#3d7046'], [-6, '#3b6c45'], [-16, '#8d985c'], [-26, '#b9a06b'],
        [-36, '#6f8d58'], [-48, '#6b8a6c'], [-58, '#d5e0e6']],
      coastDay: 'rgba(255,255,255,0.28)', bordersDay: 'rgba(255,255,255,0.16)',
      oceanNight: [[75, '#02060f'], [0, '#061329'], [-58, '#02060f']],
      landNight: [[75, '#1a2840'], [0, '#0f1b30'], [-58, '#1a2840']],
      coastNight: 'rgba(130,170,235,0.32)', bordersNight: 'rgba(130,170,235,0.14)',
      stars: true, soft: true, twilight: [255, 140, 80, 92], glint: 0.30, atm: [0.35, 0.6, 1], grid: 'rgba(255,255,255,0.08)', grid2: 'rgba(255,255,255,0.12)', bg: '#04091a'
    },
    satellite: {
      imagery: true, stars: false, soft: true, twilight: [255, 150, 90, 70], glint: 0.14,
      grid: 'rgba(255,255,255,0.06)', grid2: null, bg: '#000000', atm: [0.38, 0.62, 1]
    },
    flat: {
      oceanDay: [[75, '#060607'], [-58, '#060607']],
      landDay: [[75, '#5c5c61'], [-58, '#5c5c61']],
      coastDay: null, bordersDay: null,
      oceanNight: [[75, '#000000'], [-58, '#000000']],
      landNight: [[75, '#2d2d31'], [-58, '#2d2d31']],
      coastNight: null, bordersNight: null,
      stars: false, soft: false, twilight: null, glint: 0, terminator: 'rgba(255,255,255,0.75)', atm: [0.55, 0.55, 0.6],
      grid: 'rgba(255,255,255,0.07)', grid2: null, bg: '#000000'
    },
    atlas: {
      oceanDay: [[75, '#c3d7e1'], [0, '#a2c6d9'], [-58, '#c3d7e1']],
      landDay: [[75, '#f8f5ef'], [55, '#ece2c6'], [30, '#f1dfb6'], [0, '#e2ddb6'], [-30, '#efdbb3'], [-58, '#f8f5ef']],
      coastDay: 'rgba(110,92,62,0.75)', bordersDay: 'rgba(130,100,70,0.42)',
      oceanNight: [[75, '#2d3d54'], [0, '#34465f'], [-58, '#2d3d54']],
      landNight: [[75, '#56617a'], [0, '#4b566e'], [-58, '#56617a']],
      coastNight: 'rgba(205,215,240,0.45)', bordersNight: 'rgba(205,215,240,0.22)',
      stars: false, soft: true, twilight: [255, 170, 110, 70], glint: 0.12, atm: [0.62, 0.78, 0.95], grid: 'rgba(90,80,60,0.18)', grid2: 'rgba(90,80,60,0.25)', bg: '#c3d7e1'
    },
    neon: {
      oceanDay: [[75, '#03040c'], [0, '#050816'], [-58, '#03040c']],
      landDay: [[75, '#0b1226'], [0, '#0a1124'], [-58, '#0b1226']],
      coastDay: '#3fe0ff', coastGlow: 'rgba(63,224,255,0.9)', bordersDay: 'rgba(63,224,255,0.22)',
      oceanNight: [[75, '#020208'], [0, '#03030c'], [-58, '#020208']],
      landNight: [[75, '#07081a'], [0, '#060716'], [-58, '#07081a']],
      coastNight: 'rgba(160,110,255,0.75)', coastNightGlow: 'rgba(140,90,255,0.8)', bordersNight: 'rgba(160,110,255,0.16)',
      stars: true, soft: true, twilight: [200, 90, 255, 85], glint: 0.10, atm: [0.25, 0.85, 1], grid: 'rgba(63,224,255,0.08)', grid2: 'rgba(63,224,255,0.14)', bg: '#03040c'
    }
  };
  var STYLE_ORDER = ['nature', 'satellite', 'flat', 'atlas', 'neon'];

  function paintLayer(g, S, night, cw, ch, noStars) {
    paintSteps(g, S, night, cw, ch, noStars).forEach(function (f) { f(); });
  }
  /* Le dessin d'un fond en étapes courtes : bandes de 48 lignes pour les images satellite ; mer, terres, côtes et
     frontières pour les autres styles. Permet de le préparer au repos sans jamais bloquer la page d'un coup. */
  function paintSteps(g, S, night, cw, ch, noStars) {
    var w = st.w, h = st.h, pr = st.pr, out = [];
    if (S.imagery) {
      if (EARTH.ready) {
        for (var y = 0; y < ch; y += 48) (function (a) {
          out.push(function () { g.imageSmoothingEnabled = true; drawEquirect(g, night ? EARTH.night : EARTH.day, cw, ch, a, a + 48); });
        })(y);
      } else out.push(function () { g.fillStyle = night ? '#02040c' : '#0b2a4c'; g.fillRect(0, 0, cw, ch); });
      return out;
    }
    out.push(function () {
      g.fillStyle = stops(g, ch, night ? S.oceanNight : S.oceanDay);
      g.fillRect(0, 0, cw, ch);
      if (night && S.stars && !noStars) {
        var rnd = U.seeded('carte-etoiles');
        for (var i = 0; i < 420; i++) {
          g.fillStyle = 'rgba(220,230,255,' + (0.15 + rnd() * 0.6).toFixed(2) + ')';
          g.beginPath(); g.arc(rnd() * cw, rnd() * ch, (0.3 + rnd() * 0.8) * pr, 0, 6.283); g.fill();
        }
      }
    });
    out.push(function () {
      traceLand(g, w, h, pr);
      g.fillStyle = stops(g, ch, night ? S.landNight : S.landDay);
      g.fill();
    });
    var coast = night ? S.coastNight : S.coastDay, glow = night ? S.coastNightGlow : S.coastGlow;
    if (coast) out.push(function () {
      traceLand(g, w, h, pr, true);
      if (glow) { g.shadowColor = glow; g.shadowBlur = 7 * pr; }
      g.lineWidth = (glow ? 1.1 : 0.8) * pr; g.strokeStyle = coast; g.stroke();
      g.shadowBlur = 0;
    });
    var bc = night ? S.bordersNight : S.bordersDay;
    if (bc && SM.BORDERS) out.push(function () {
      traceBorders(g, w, h, pr);
      g.lineWidth = 0.6 * pr; g.strokeStyle = bc; g.stroke();
    });
    return out;
  }

  /* Textures du globe : la Terre entière en équirectangulaire 2048 × 1024, au style choisi. */
  function globeTexture(S, night) {
    if (S.imagery) return night ? EARTH.night : EARTH.day;
    var keep = [st.w, st.h, st.pr, LON0];
    st.w = 2048; st.h = 1024; st.pr = 1; LON0 = -180; EQ = true;
    var c = canvas(2048, 1024);
    try { paintLayer(c.getContext('2d'), S, night, 2048, 1024, true); }
    finally { st.w = keep[0]; st.h = keep[1]; st.pr = keep[2]; LON0 = keep[3]; EQ = false; }
    return c;
  }

  function globeParams(S) {
    var tw = S.twilight;
    return {
      soft: S.soft ? 1 : 0,
      tw: tw ? [tw[0] / 255, tw[1] / 255, tw[2] / 255, tw[3] / 255] : [0, 0, 0, 0],
      term: S.terminator ? [1, 1, 1, 0.75] : [1, 1, 1, 0],
      atm: S.atm || [0.35, 0.6, 1]
    };
  }

  function buildLayers() {
    var S = STYLES[st.style] || STYLES.nature;
    if (S.imagery && !EARTH.ready) {
      var styleAsked = st.style;
      loadEarth(function () { if (st.root && st.style === styleAsked) { buildLayers(); M.tick(true); } });
    }
    if (st.view === 'globe' && SM.globe.active()) {
      if (st.box) st.box.style.background = '#000';
      if (!S.imagery || EARTH.ready) {
        // Deux textures de 8 Mo chacune : envoyées à la carte graphique, puis rendues aussitôt.
        var gd = globeTexture(S, false), gn = globeTexture(S, true);
        SM.globe.setTextures(gd, gn);
        free(gd); free(gn);
      }
      SM.globe.setStyle(globeParams(S));
      drawSpace();
      freeLayers();
      st.mask = true;
      st.minuteKey = '';
      return;
    }
    var cw = Math.round(st.w * st.pr), ch = Math.round(st.h * st.pr);
    freeLayers();
    var t0 = Date.now(), key = [st.style, cw, ch, LAT_N, LAT_S, LON0, S.imagery ? EARTH.ready : 0].join('|');
    var hit = layerCache.filter(function (e) { return e.key === key; })[0];
    if (!hit) {
      hit = { key: key, day: canvas(cw, ch), night: canvas(cw, ch) };
      paintLayer(hit.day.getContext('2d'), S, false, cw, ch);
      paintLayer(hit.night.getContext('2d'), S, true, cw, ch);
      layerCache.unshift(hit);
      while (layerCache.length > 2) { var old = layerCache.pop(); free(old.day); free(old.night); }
      M.lastBuild = (Date.now() - t0) + ' ms painted';
    } else M.lastBuild = 'reused';
    // Taille de la carte retenue par orientation (et plein écran) : la préparation au repos la réutilise.
    try { localStorage.setItem('sm.mapSize.' + orient() + (LAT_N !== 75 ? '.full' : ''), JSON.stringify({ w: st.w, h: st.h, pr: st.pr, lat: LAT_N, south: LAT_S })); } catch (e) { /* rien */ }
    st.day = hit.day; st.night = hit.night; st.tmp = canvas(cw, ch);
    if (st.box) st.box.style.background = S.bg;
    // Masque jour/nuit et bande de crépuscule, calculés sur une grille fine puis lissés à l'agrandissement.
    var mw = 240, mh = Math.round(240 * ASPECT);
    st.mask = canvas(mw, mh); st.tw = canvas(mw, mh);
    st.lats = []; for (var y = 0; y < mh; y++) st.lats.push(latAt((y + 0.5) / mh) * RAD);
    st.minuteKey = '';
  }

  function drawSpace() {
    var c = st.ctx, cw = st.cv.width, ch = st.cv.height, pr = st.pr;
    var bg = c.createRadialGradient(cw / 2, ch / 2, 0, cw / 2, ch / 2, Math.max(cw, ch) * 0.7);
    bg.addColorStop(0, '#0a1430'); bg.addColorStop(0.6, '#03060f'); bg.addColorStop(1, '#000000');
    c.globalCompositeOperation = 'source-over';
    c.fillStyle = bg; c.fillRect(0, 0, cw, ch);
    // Plus de semis d'étoiles au hasard : le ciel réel (starsky.js) est le seul fond étoilé (Matt, 01/12).
  }

  function drawGlobeSky(ms) {
    var sun = SM.astro.subSolar(ms);
    SM.globe.setSun(sun.lat, sun.lon);
    SM.globe.draw();
  }

  function drawSky(ms) {
    if (st.view === 'globe' && SM.globe.active()) { drawGlobeSky(ms); return; }
    if (!st.ctx || !st.day || !st.mask) return;
    var S = STYLES[st.style] || STYLES.nature;
    var w = st.w, h = st.h, pr = st.pr, cw = st.cv.width, ch = st.cv.height;
    var sun = SM.astro.subSolar(ms), dec = sun.lat * RAD;
    var mw = st.mask.width, mh = st.mask.height;
    var mg = st.mask.getContext('2d'), tg = st.tw.getContext('2d');
    var md = mg.createImageData(mw, mh), td = tg.createImageData(mw, mh);
    var sd = Math.sin(dec), cd = Math.cos(dec), twc = S.twilight;
    for (var y = 0; y < mh; y++) {
      var la = st.lats[y], sl = Math.sin(la), cl = Math.cos(la);
      for (var x = 0; x < mw; x++) {
        var lon = LON0 + (x + 0.5) / mw * 360;
        var alt = Math.asin(sl * sd + cl * cd * Math.cos((lon - sun.lon) * RAD)) / RAD;
        // Limite douce (crépuscule progressif) ou franche (style épuré).
        var day = S.soft ? U.clamp((alt + 6) / 9, 0, 1) : U.clamp((alt + 1.2) / 2.4, 0, 1);
        var o = (y * mw + x) * 4;
        md.data[o] = md.data[o + 1] = md.data[o + 2] = 255; md.data[o + 3] = Math.round(day * day * (3 - 2 * day) * 255);
        if (twc) {
          var tw = Math.max(0, 1 - Math.abs(alt + 2) / 6.5);
          td.data[o] = twc[0]; td.data[o + 1] = Math.round(twc[1] + 50 * day); td.data[o + 2] = Math.round(twc[2] + 50 * day);
          td.data[o + 3] = Math.round(tw * tw * twc[3]);
        }
      }
    }
    mg.putImageData(md, 0, 0); tg.putImageData(td, 0, 0);
    var c = st.ctx;
    c.imageSmoothingEnabled = true;
    c.globalCompositeOperation = 'source-over';
    c.drawImage(st.night, 0, 0);
    var t = st.tmp.getContext('2d');
    t.globalCompositeOperation = 'source-over';
    t.clearRect(0, 0, cw, ch);
    t.drawImage(st.day, 0, 0);
    t.globalCompositeOperation = 'destination-in';
    t.imageSmoothingEnabled = true;
    t.drawImage(st.mask, 0, 0, cw, ch);
    t.globalCompositeOperation = 'source-over';
    c.drawImage(st.tmp, 0, 0);
    if (twc) c.drawImage(st.tw, 0, 0, cw, ch);
    // Reflet du soleil sur l'océan, répété de part et d'autre de la couture.
    var sx = fx(sun.lon) * cw, sy = fy(sun.lat) * ch, R = cw * 0.2;
    if (S.glint) {
      [sx - cw, sx, sx + cw].forEach(function (x) {
        var gl = c.createRadialGradient(x, sy, 0, x, sy, R);
        gl.addColorStop(0, 'rgba(255,248,220,' + S.glint + ')'); gl.addColorStop(0.4, 'rgba(255,240,200,' + (S.glint / 3).toFixed(3) + ')'); gl.addColorStop(1, 'rgba(255,240,200,0)');
        c.fillStyle = gl; c.fillRect(x - R, sy - R, 2 * R, 2 * R);
      });
    }
    // Limite jour/nuit en trait fin : latitude où le soleil est à l'horizon, pour chaque longitude.
    if (S.terminator) {
      c.lineWidth = 1.3 * pr; c.strokeStyle = S.terminator;
      c.beginPath();
      var td2 = Math.tan(Math.abs(dec) < 0.001 ? 0.001 : dec);
      for (var i = 0; i <= 360; i++) {
        var lo = LON0 + i, H = (lo - sun.lon) * RAD;
        var lat = Math.atan(-Math.cos(H) / td2) / RAD;
        var X = i / 360 * cw, Y = fy(lat) * ch;
        if (i === 0) c.moveTo(X, Y); else c.lineTo(X, Y);
      }
      c.stroke();
    }
    // Limites des fuseaux, équateur et tropiques.
    c.lineWidth = Math.max(1, pr * 0.7);
    c.strokeStyle = S.grid;
    c.beginPath();
    for (var k = 1; k < 24; k++) { var Xg = Math.round(k / 24 * cw) + 0.5; c.moveTo(Xg, 0); c.lineTo(Xg, ch); }
    c.stroke();
    if (S.grid2) {
      if (c.setLineDash) c.setLineDash([3 * pr, 5 * pr]);
      c.strokeStyle = S.grid2;
      c.beginPath();
      [0, 23.44, -23.44].forEach(function (la) { var Yg = Math.round(fy(la) * ch) + 0.5; c.moveTo(0, Yg); c.lineTo(cw, Yg); });
      c.stroke();
      if (c.setLineDash) c.setLineDash([]);
    }
    // Soleil et lune à leur aplomb.
    var moon = SM.astro.subLunar(ms), ph = SM.astro.moonPhase(ms);
    place(st.sunEl, fx(sun.lon) * w, fy(sun.lat) * h);
    place(st.moonEl, fx(moon.lon) * w, fy(moon.lat) * h);
    var key = Math.round(ph.phase * 50);
    if (st.moonKey !== key) { st.moonKey = key; st.moonEl.innerHTML = IC.moonPhase(ph, false, 30, true); }
  }

  function place(el, x, y) { el.style.webkitTransform = el.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)'; }

  /* ---------- heures et décalages ---------- */
  function cityOffsetMin(p, nowS) {
    var w = SM.app.data[p.id];
    var wl = I.wall(nowS, (w && w.tz) || p.tz, w ? w.offset : 0);
    // Les fuseaux sont des multiples de 15 min : on arrondit pour effacer les secondes.
    return Math.round((Date.UTC(wl.y, wl.mo, wl.d, wl.h, wl.mi, wl.s) / 1000 - nowS) / 900) * 15;
  }
  function offsetLabel(min) {
    var tt = I.t();
    if (min === 0) return tt.sameTime;
    var a = Math.abs(min), hh = Math.floor(a / 60), mm = a % 60;
    return (min > 0 ? '+' : '−') + hh + ' h' + (mm ? ' ' + U.pad(mm) : '');
  }
  function dayLabel(p, nowS) {
    var tt = I.t(), w = SM.app.data[p.id];
    var c = I.wall(nowS, (w && w.tz) || p.tz, w ? w.offset : 0);
    var d = new Date(nowS * 1000), devKey = d.getFullYear() * 10000 + d.getMonth() * 100 + d.getDate();
    return c.key === devKey ? tt.today : (c.key > devKey ? tt.tomorrow : tt.yesterday);
  }

  /* ---------- villes ---------- */
  function cityInfo(p, ms) {
    var w = SM.app.data[p.id], nowS = Math.floor(ms / 1000);
    var tz = (w && w.tz) || p.tz, wl = I.wall(nowS, tz, w ? w.offset : 0);
    var c = w ? w.current : null, d = null;
    if (w) {
      for (var i = 0; i < w.daily.length; i++) if (I.wall(w.daily[i].t + 43200, tz, w.offset).key === wl.key) { d = w.daily[i]; break; }
    }
    var sky = SM.sky.colorsFor(p.lat, p.lon, ms, c ? c.code : null, c ? c.cloud : null);
    return { p: p, pl: I.place(p), w: w, c: c, d: d, wl: wl, tz: tz, sky: sky, night: sky.alt < -3, temp: c ? c.temp : null };
  }

  /* Ville « qui bouge » (réglage « Villes qui pulsent ») : pluie, neige, grêle ou orage maintenant, ou température
     extrême (0 °C et moins, 35 °C et plus). Son point pulse doucement. */
  function cityActive(ci) {
    var c = ci.c;
    if (!c) return false;
    return CO.isWet(c.code) || (c.precip || 0) > 0 || (U.has(c.temp) && (c.temp <= 0 || c.temp >= 35));
  }
  function markerHTML(ci, i) {
    var icon = ci.c ? IC.weather(CO.icon(ci.c.code, ci.sky.alt > -1), 'mki') : '';
    var col = dotColor() === 'temp' ? (U.has(ci.temp) ? SM.ui.tempColor(ci.temp) : '#ffffff') : dotColor();
    return '<div class="mk' + (ci.night ? ' night' : '') + (cityActive(ci) ? ' act' : '') + '" data-place="' + U.esc(ci.p.id) + '" style="left:' + (fx(ci.p.lon) * 100).toFixed(3) + '%;top:' + (fy(ci.p.lat) * 100).toFixed(3) + '%">' +
      '<i class="mkd" style="background:' + col + '"></i><i class="mkp" style="border-color:' + col + '"></i>' +
      '<div class="mkl">' + icon + '<div class="mkt"><b>' + (U.has(ci.temp) ? I.temp(ci.temp) : '') + '</b><span>' + U.esc(ci.pl.name) + '</span><small class="mktime"></small></div></div></div>';
  }

  function clockSVG(ci) {
    var ticks = '';
    for (var k = 0; k < 60; k++) {
      var a = k * 6 * RAD, big = k % 5 === 0, r1 = big ? 38 : 41.5;
      ticks += '<line x1="' + (50 + Math.sin(a) * r1).toFixed(2) + '" y1="' + (50 - Math.cos(a) * r1).toFixed(2) + '" x2="' + (50 + Math.sin(a) * 44).toFixed(2) + '" y2="' + (50 - Math.cos(a) * 44).toFixed(2) + '" class="' + (big ? 'tb' : 'ts') + '"/>';
    }
    var nums = [12, 3, 6, 9].map(function (n, i) {
      var a = i * 90 * RAD;
      return '<text x="' + (50 + Math.sin(a) * 30).toFixed(1) + '" y="' + (50 - Math.cos(a) * 30).toFixed(1) + '">' + n + '</text>';
    }).join('');
    return '<svg class="clk' + (ci.night ? ' night' : '') + '" viewBox="0 0 100 100" aria-hidden="true">' +
      '<circle cx="50" cy="50" r="47" class="face"/>' + ticks + nums +
      '<line x1="50" y1="56" x2="50" y2="27" class="hh"/><line x1="50" y1="58" x2="50" y2="14" class="mh"/>' +
      '<line x1="50" y1="60" x2="50" y2="10" class="sh"/><circle cx="50" cy="50" r="2.6" class="hub"/></svg>';
  }

  function dayBar(ci) {
    if (!ci.d || !ci.d.sunrise || !ci.d.sunset) return '';
    var w = ci.w;
    var rise = I.wall(ci.d.sunrise, ci.tz, w.offset), set = I.wall(ci.d.sunset, ci.tz, w.offset);
    var fr = (rise.h * 60 + rise.mi) / 1440 * 100, fs = (set.h * 60 + set.mi) / 1440 * 100;
    var g = 'linear-gradient(to right,#18203c 0%,#18203c ' + Math.max(fr - 4, 0).toFixed(1) + '%,#f19a6a ' + fr.toFixed(1) + '%,#9fd0ff ' + Math.min(fr + 5, fs).toFixed(1) + '%,#9fd0ff ' + Math.max(fs - 5, fr).toFixed(1) + '%,#f08a5d ' + fs.toFixed(1) + '%,#18203c ' + Math.min(fs + 4, 100).toFixed(1) + '%,#18203c 100%)';
    return '<div class="dbar2" style="background:' + g + '"><i class="now"></i></div>' +
      '<div class="srow">' + IC.ui('sunrise') + I.hm(rise) + '<span></span>' + IC.ui('sunset') + I.hm(set) + '</div>';
  }

  function cardHTML(ci, forceClock) {
    var tt = I.t(), cols = ci.sky.cols, isClock = forceClock || st.cards === 'clocks';
    var bg = isClock ? '' : ' style="background-image:linear-gradient(to bottom,' + U.rgb(cols[0]) + ' 0%,' + U.rgb(cols[1]) + ' 60%,' + U.rgb(cols[2]) + ' 100%)"';
    var wx = ci.c ? IC.weather(CO.icon(ci.c.code, ci.sky.alt > -1), 'mci') : '';
    var hl = ci.d ? '<span class="hl">' + tt.max + ' ' + I.temp(ci.d.max) + ' · ' + tt.min + ' ' + I.temp(ci.d.min) + '</span>' : '';
    if (isClock) {
      return '<div class="mcard clock" data-place="' + U.esc(ci.p.id) + '">' + clockSVG(ci) + '<div class="mcc">' +
        '<div class="mcn">' + U.esc(ci.pl.name) + '</div><div class="mcbig"><span class="mctime"></span>' +
        (U.has(ci.temp) ? '<span class="mct">' + wx + I.temp(ci.temp) + '</span>' : '') + '</div>' +
        '<div class="mcs"><span class="mcday"></span></div>' + dayBar(ci) + '</div></div>';
    }
    return '<div class="mcard sky' + (ci.sky.brightness > 0.62 ? ' bright' : '') + '" data-place="' + U.esc(ci.p.id) + '"' + bg + '>' +
      '<div class="mch"><div><b>' + U.esc(ci.pl.name) + '</b><small>' + U.esc(ci.pl.country) + '</small></div>' + wx + '</div>' +
      '<div class="mcbig"><span class="mctime"></span><span class="mct">' + (U.has(ci.temp) ? I.temp(ci.temp) : '–') + '</span></div>' +
      '<div class="mcs"><span class="mcday"></span>' + (ci.c ? ' · ' + U.esc(CO.label(ci.c.code)) : '') + '</div>' +
      '<div class="mcs">' + hl + '</div>' + dayBar(ci) + '</div>';
  }

  var lastLayout = 0;
  function placeOnGlobe(final) {
    if (!st.root || st.view !== 'globe') return;
    var cx = st.w / 2, cy = st.h / 2 + (st.gy || 0), G = SM.globe;
    U.$$('.mk', st.box).forEach(function (mk, i) {
      var ci = st.infos && st.infos[i];
      if (!ci) return;
      var p = G.project(ci.p.lat, ci.p.lon);
      /* Fondu au bord (Matt, 01/12 : les étiquettes apparaissaient et disparaissaient d'un coup en tournant). Le lieu,
         son point et son trait s'estompent en approchant du bord du globe : invisibles au bord même (z = 0,01),
         pleins à 8° au-dessus (z = 0,15). Lié à la position, donc doux à toute vitesse de rotation, dans les deux sens. */
      var fa = Math.max(0, Math.min(1, (p.z - 0.01) / 0.14)), op = fa >= 1 ? '' : fa.toFixed(2);
      p.front = fa > 0;
      mk._fa = fa;
      var disp = p.front ? '' : 'none';
      if (mk.style.display !== disp) mk.style.display = disp;
      if (mk.style.opacity !== op) mk.style.opacity = op;
      // Position par transformation : la carte graphique déplace le point et son étiquette, sans mise en page ni
      // repeinte à chaque image (avant : left et top, donc 30 mises en page par seconde).
      // Toute position laissée par la carte plate est remise à zéro, pas seulement la première fois.
      if (!mk._g || mk.style.left !== '0px' || mk.style.top !== '0px') { mk._g = true; mk.style.left = '0px'; mk.style.top = '0px'; }
      mk._x = cx + p.x; mk._y = cy + p.y;
      if (p.front) place(mk, mk._x, mk._y);
      /* Globe : chaque lieu, déplacé par transformation, forme un bloc à part ; le point d'un lieu passait donc
         par-dessus l'étiquette d'un autre (Matt, 26/11). Les points du globe sont dessinés dans un calque à eux,
         sous toutes les étiquettes ; ceux des étiquettes sont masqués (CSS). */
      var gd = mk._gd;
      if (!gd) {
        gd = mk._gd = document.createElement('div');
        gd.className = 'mkg' + (ci.night ? ' night' : '') + (cityActive(ci) ? ' act' : '');
        gd.setAttribute('data-place', ci.p.id);
        var d0 = U.$('.mkd', mk), p0 = U.$('.mkp', mk);
        gd.innerHTML = (d0 ? d0.outerHTML : '') + (p0 ? p0.outerHTML : '');
        U.$('.mkdots', st.box).appendChild(gd);
        gd._g = true;
      }
      if (gd.style.display !== disp) gd.style.display = disp;
      if (gd.style.opacity !== op) gd.style.opacity = op;
      if (p.front) place(gd, mk._x, mk._y);
    });
    spaceBodies(cx, cy);
    globeLabels();
  }

  /* Soleil et lune dans l'espace autour du globe (Matt, 30/11 : « un vrai soleil + lune, en temps réel et orienté
     correctement selon le mouvement de la terre »).
     - Direction exacte : l'astre est placé d'après l'angle entre sa direction réelle (point où il est au zénith,
       recalculé chaque minute) et l'axe du regard. Angle nul = juste derrière la Terre, au centre ; l'écart à l'écran
       grandit avec l'angle (st.spK pixels par radian), et à 90° l'astre est hors du cadre. Quand on regarde la face
       éclairée, le soleil est derrière nous : il n'est pas à l'écran. En tournant, il entre par un bord, passe
       derrière la Terre, ressort de l'autre côté ; la limite jour/nuit du globe lui fait toujours face.
     - Distances et tailles : une convention (à l'échelle, la lune serait à 30 diamètres de Terre).
     - Lune : éclairée exactement comme la Terre à l'écran (Matt, 30/11 : la ligne de jour du globe et celle de la lune
       n'avaient pas la même inclinaison). Même soleil, même point de vue : le côté éclairé regarde dans la direction du
       soleil projetée à l'écran, et la part éclairée est (1 + z) / 2, z étant la part du soleil vers l'observateur.
       Quand la lune passe près de la Terre à l'écran, c'est presque sa phase du jour vue d'ici-bas.
     - La lune reste derrière la Terre et son halo (règle des comètes) : le halo du globe est translucide, donc un cache
       (st.gback) est posé entre elle et le globe. Le soleil passe au-dessus de ce cache depuis le 01/12 : seul le
       disque de la Terre le cache (sunVisible). C'est une copie du fond du ciel, sans les étoiles, estompée
       de 1,06 à 1,16 rayon ; petit canevas fixe en demi-définition, dessiné une fois par taille, aucun masque CSS.
     - Chaque image : deux transformations, rien d'autre (les calculs d'astronomie ne tournent qu'une fois par minute). */
  var space = { mn: -1, sun: null, moon: null };
  /* Lune « réelle » (Matt, 30/11 : « un peu moche, plus réel qu'un simple cercle ») : deux couches.
     - La surface, dessinée une seule fois : disque gris clair assombri vers le bord, les grandes mers de la face visible
       (Imbrium, Procellarum, Serenitatis, Tranquillitatis, Crisium, Nubium, Fecunditatis), quelques cratères dont Tycho
       et ses rayons. Nord en haut, à peu près comme on la voit de l'hémisphère Nord.
     - L'ombre, refaite seulement quand la part éclairée change d'un cinquantième : la face non éclairée, presque noire
       mais pas tout à fait (lumière cendrée, les mers s'y devinent), limite jour/nuit à peine adoucie.
     - Netteté (Matt, 30/11 : « elle paraît floue ») : flous réduits de moitié (mers 1,1, limite 0,9), plus de lueur
       autour du disque, grain plus fin. Seule cette couche
       tourne vers le soleil, par transformation (aucun redessin par image). */
  function moonSurfaceSVG() {
    // Mers : chacune faite de plusieurs taches fondues, pour des contours irréguliers comme sur la vraie Lune.
    var mers = [
      [30, 29, 13, 10, -20, .62], [38, 24, 7, 6, 0, .5], [24, 36, 8, 7, 0, .45],              // Imbrium
      [18, 47, 9, 16, 12, .5], [24, 60, 8, 9, 0, .42], [14, 38, 5, 7, 0, .38],              // Procellarum
      [55, 31, 8, 7, 0, .6], [64, 45, 10, 8, 15, .58], [57, 50, 6, 5, 0, .45],               // Serenitatis, Tranquillitatis
      [80, 33, 5.5, 4.5, 0, .62], [76, 56, 5, 8, -20, .45], [70, 62, 4, 4, 0, .35],          // Crisium, Fecunditatis, Nectaris
      [37, 65, 8, 6, 10, .45], [44, 52, 5, 4, 0, .4], [31, 56, 4, 5, 0, .35]                 // Nubium, Insularum
    ];
    var h = '<svg viewBox="0 0 100 100" aria-hidden="true"><defs>' +
      '<radialGradient id="gm-sol" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#e6e2d8"/><stop offset=".72" stop-color="#d2cdc0"/><stop offset="1" stop-color="#97938a"/></radialGradient>' +
      '<filter id="gm-flou" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.1"/></filter>' +
      '<filter id="gm-fin" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation=".35"/></filter>' +
      // Grain de la surface : un bruit fixe, en niveaux de gris, à peine visible.
      '<filter id="gm-grain"><feTurbulence type="fractalNoise" baseFrequency=".14" numOctaves="4" seed="7"/>' +
      '<feColorMatrix values="0 0 0 0 .35  0 0 0 0 .34  0 0 0 0 .31  0 0 0 -1.6 1.05"/></filter>' +
      '<clipPath id="gm-disque"><circle cx="50" cy="50" r="49.5"/></clipPath></defs>' +
      '<g clip-path="url(#gm-disque)"><circle cx="50" cy="50" r="50" fill="url(#gm-sol)"/>' +
      '<rect width="100" height="100" filter="url(#gm-grain)" opacity=".38"/>' +
      '<g filter="url(#gm-flou)" fill="#7d796f">';
    mers.forEach(function (m) { h += '<ellipse cx="' + m[0] + '" cy="' + m[1] + '" rx="' + m[2] + '" ry="' + m[3] + '" opacity="' + m[5] + '" transform="rotate(' + m[4] + ' ' + m[0] + ' ' + m[1] + ')"/>'; });
    h += '</g><g filter="url(#gm-fin)">';
    // Cratères : petites taches sombres fondues ; Tycho et Copernic, plus clairs, avec des rayons très discrets.
    [[70, 20, 1.6], [50, 13, 1.4], [16, 33, 1.6], [84, 70, 1.3], [62, 74, 1.7], [24, 77, 1.9], [57, 64, 1.2]].forEach(function (c) {
      h += '<circle cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '" fill="#8c887d" opacity=".55"/>';
    });
    h += '<circle cx="42" cy="84" r="2.2" fill="#fbf9f2"/><circle cx="33" cy="42" r="1.7" fill="#f4f1e8" opacity=".85"/></g>' +
      '<g filter="url(#gm-fin)" stroke="#f7f4ec" stroke-width=".9" opacity=".35">';
    for (var r = 0; r < 8; r++) {
      var a = (r * 45 + 10) * Math.PI / 180, L = 10 + (r % 3) * 6;
      h += '<line x1="42" y1="84" x2="' + (42 + Math.cos(a) * L).toFixed(1) + '" y2="' + (84 + Math.sin(a) * L).toFixed(1) + '"/>';
    }
    return h + '</g></g></svg>';
  }
  function moonShadeSVG(f) {
    /* Partie éclairée vers la droite (l'élément est tourné vers le soleil) ; on peint son complément.
       Bord du disque (Matt, 30/11 : « une bordure légère côté ombre ») : la surface et l'ombre s'arrêtaient au même
       rayon ; l'adoucissement des deux bords laissait passer un filet clair. L'ombre déborde donc d'un point au-delà
       du disque (rayon 51), et la forme éclairée est tracée sur un rayon de 52 pour que ce débord ne touche jamais le
       côté éclairé. Au-delà du disque, l'ombre a la couleur du ciel : rien ne se voit. */
    var rx = (Math.abs(1 - 2 * f) * 52).toFixed(1);
    var lit = 'M50 -2A52 52 0 0 1 50 102A' + rx + ' 52 0 0 ' + (f > 0.5 ? 1 : 0) + ' 50 -2z';
    return '<svg viewBox="0 0 100 100" overflow="visible" aria-hidden="true"><defs><filter id="gm-bord" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation=".9"/></filter>' +
      '<clipPath id="gm-disque2"><circle cx="50" cy="50" r="51"/></clipPath></defs>' +
      '<g clip-path="url(#gm-disque2)"><path filter="url(#gm-bord)" fill-rule="evenodd" fill="rgba(3,5,11,.92)" d="M-10 -10H110V110H-10z' + lit + '"/></g></svg>';
  }
  function spaceXY(pt, rpx) {
    var p = SM.globe.project(pt.lat, pt.lon), x = p.x / rpx, y = p.y / rpx, h = Math.sqrt(x * x + y * y);
    var a = Math.acos(U.clamp(-p.z, -1, 1));
    return h < 1e-6 ? { x: 0, y: 0 } : { x: x / h * st.spK * a, y: y / h * st.spK * a };
  }
  /* Part visible du disque du Soleil (Matt, 01/12 : « est-ce physique ? ») : dans l'espace, seul le disque de la Terre
     cache le Soleil. Son éclat et son halo (lumière diffusée dans l'œil, pas un objet autour de lui) baissent comme la
     part du disque solaire encore visible : entiers tant qu'il est à côté de la Terre, nuls quand il est derrière.
     Aire commune de deux disques (rayon rs du soleil, R de la Terre, centres à d). */
  function sunVisible(a, R) {
    var rs = st.spSun * 0.07, d = Math.sqrt(a.x * a.x + a.y * a.y);
    if (d >= R + rs) return 1;
    if (d <= R - rs) return 0;
    var c1 = U.clamp((d * d + rs * rs - R * R) / (2 * d * rs), -1, 1), c2 = U.clamp((d * d + R * R - rs * rs) / (2 * d * R), -1, 1);
    var inter = rs * rs * Math.acos(c1) + R * R * Math.acos(c2) - 0.5 * Math.sqrt(Math.max(0, (-d + rs + R) * (d + rs - R) * (d - rs + R) * (d + rs + R)));
    return U.clamp(1 - inter / (Math.PI * rs * rs), 0, 1);
  }
  function spaceBodies(cx, cy) {
    var gcv = U.$('.gcv', st.box);
    if (!gcv) return;
    if (!st.gback || st.gback.parentNode !== st.box) {
      free(st.gback);
      st.gsun = document.createElement('div'); st.gsun.className = 'gsun';
      st.gmoon = document.createElement('div'); st.gmoon.className = 'gmoon';
      st.gmoon.innerHTML = '<div class="gmsurf">' + moonSurfaceSVG() + '</div><div class="gmshade"></div>';
      st.gmshade = st.gmoon.lastChild;
      st.gback = document.createElement('canvas'); st.gback.className = 'gback';
      // Ordre : lune, cache, soleil, globe. Le soleil passe au-dessus du cache (Matt, 01/12 : son halo était coupé par
      // un anneau sombre autour de la Terre) ; seule la Terre le cache, voir sunVisible.
      st.box.insertBefore(st.gmoon, gcv); st.box.insertBefore(st.gback, gcv); st.box.insertBefore(st.gsun, gcv);
      st.spKey = ''; space.mn = -1;
    }
    var R = Math.max(SM.globe.radius(), 1), W = st.w, H = st.h;
    var key = W + ',' + H + ',' + cx.toFixed(0) + ',' + cy.toFixed(0) + ',' + R.toFixed(1);
    if (st.spKey !== key) {
      st.spKey = key;
      if (SM.starsky && SM.starsky.active()) SM.starsky.resize(W, H);
      // Écart à l'écran par radian : à 90° de l'axe du regard, l'astre est au-delà du coin le plus éloigné du cadre.
      var far = Math.sqrt(Math.pow(Math.max(cx, W - cx), 2) + Math.pow(Math.max(cy, H - cy), 2));
      st.spK = far * 1.08 / (Math.PI / 2);
      st.spSun = Math.round(R * 1.2); st.spMoon = Math.round(R * 0.16);
      st.gsun.style.width = st.gsun.style.height = st.spSun + 'px';
      st.gsun.style.margin = (-st.spSun / 2) + 'px 0 0 ' + (-st.spSun / 2) + 'px';
      st.gmoon.style.width = st.gmoon.style.height = st.spMoon + 'px';
      st.gmoon.style.margin = (-st.spMoon / 2) + 'px 0 0 ' + (-st.spMoon / 2) + 'px';
      /* Cache : copie exacte du fond (dégradé et étoiles de drawSpace, mêmes positions), découpée en disque. Plein
         jusqu'au bout du halo visible (1,06 rayon), puis il s'efface en douceur jusqu'à 1,32 rayon : le soleil
         disparaît derrière la Terre progressivement. Avant, l'effacement tenait sur 0,1 rayon et coupait net la lueur
         du soleil (Matt, 30/11). Les étoiles étant copiées, l'anneau ne se voit pas. Un pixel par point CSS. */
      var s = Math.ceil(R * 2.7), q = 1, c = st.gback, x0 = cx - s / 2, y0 = cy - s / 2;
      c.width = c.height = Math.max(2, Math.round(s * q));
      c.style.width = c.style.height = s + 'px';
      c.style.left = x0.toFixed(1) + 'px'; c.style.top = y0.toFixed(1) + 'px';
      var g = c.getContext('2d');
      g.setTransform(q, 0, 0, q, -x0 * q, -y0 * q);
      var bg = g.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.max(W, H) * 0.7);
      bg.addColorStop(0, '#0a1430'); bg.addColorStop(0.6, '#03060f'); bg.addColorStop(1, '#000000');
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = bg; g.fillRect(x0, y0, s, s);
      var cut = g.createRadialGradient(cx, cy, R * 1.06, cx, cy, R * 1.32);
      // Effacement adouci (courbe en S) : ni bord net à l'intérieur, ni à l'extérieur.
      [[0, 1], [0.15, 0.94], [0.3, 0.8], [0.5, 0.5], [0.7, 0.2], [0.85, 0.06], [1, 0]].forEach(function (k) { cut.addColorStop(k[0], 'rgba(0,0,0,' + k[1] + ')'); });
      g.globalCompositeOperation = 'destination-in';
      g.fillStyle = cut; g.fillRect(x0, y0, s, s);
    }
    var mn = Math.floor(SM.app.nowMs() / 60000);
    if (space.mn !== mn) {
      space.mn = mn;
      var ms = SM.app.nowMs();
      space.sun = SM.astro.subSolar(ms); space.moon = SM.astro.subLunar(ms);
    }
    var a = spaceXY(space.sun, R), b = spaceXY(space.moon, R);
    // Éclipse de démonstration : le Soleil dans le coin libre, quelle que soit sa vraie place.
    if (eclTest && eclTest.place) { a = { x: eclTest.place[0], y: eclTest.place[1] }; b = { x: a.x + 9999, y: a.y }; }
    var ms2 = eclipsePlace(a, b, R);
    st.spC = [cx, cy]; st.spS = [cx + a.x, cy + a.y];
    cometAim();
    spacePut(st.gsun, cx + a.x, cy + a.y, st.spSun / 2, '');
    var sv = sunVisible(a, R), so = sv >= 0.999 ? '' : sv.toFixed(3);
    if (st.gsun.style.opacity !== so) st.gsun.style.opacity = so;
    // Direction du soleil vue d'ici : la même que celle qui éclaire le globe.
    var sp = SM.globe.project(space.sun.lat, space.sun.lon);
    spacePut(st.gmoon, cx + b.x, cy + b.y, st.spMoon / 2 * ms2 + 4, ms2 !== 1 ? ' scale(' + ms2.toFixed(3) + ')' : '');
    if (st.gmoon.style.display !== 'none') {
      var rot = 'rotate(' + (Math.atan2(sp.y, sp.x) * 180 / Math.PI).toFixed(1) + 'deg)';
      if (st.gmshade.style.transform !== rot) st.gmshade.style.webkitTransform = st.gmshade.style.transform = rot;
      // Dessin refait seulement quand la part éclairée change d'un cinquantième, et seulement si la lune est à l'écran.
      var fk = Math.round((1 + sp.z) / 2 * 50);
      if (st.gmoon._fk !== fk) { st.gmoon._fk = fk; st.gmshade.innerHTML = moonShadeSVG(fk / 50); }
    }
    skyDraw(cx, cy, a, b);
    issPlace(cx, cy);
    hstPlace(cx, cy);
    auroraEnsure();
  }

  /* Aurores (Réglages › Globe › Aurores) : l'indice Kp planétaire de la NOAA (services.swpc.noaa.gov, mis à jour toutes
     les 3 heures), lu au plus toutes les 30 minutes, seulement quand le globe est affiché. Rien n'est envoyé. */
  var aurora = { kp: null, at: 0, busy: false };
  function auroraOn() { return spinPref('sm.aurora', '1') === '1'; }
  function auroraEnsure() {
    if (!auroraOn()) return;
    if (aurora.busy || Date.now() - aurora.at < 30 * 60000 || !navigator.onLine) return;
    aurora.busy = true; aurora.at = Date.now();
    fetch('https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (rows) {
      var last = rows && rows.length ? rows[rows.length - 1] : null, kp = last ? parseFloat(last.Kp) : NaN;
      if (!isNaN(kp)) { aurora.kp = kp; SM.diag.info('aurora Kp ' + kp); if (SM.globe.active()) SM.globe.setAurora(kp, auroraOn()); }
    }).catch(function (e) { SM.diag.warn('aurora: ' + e.message); aurora.at = Date.now() - 25 * 60000; })
      .then(function () { aurora.busy = false; });
  }

  /* Station spatiale internationale (Réglages › Globe) : sa position, lue sur api.wheretheiss.at toutes les 5 secondes
     tant que le globe est affiché, puis prolongée image par image d'après les deux dernières lectures (elle file à
     7,7 km/s). Un point et « ISS », à 420 km d'altitude : cachée quand elle passe derrière la Terre. */
  var iss = { el: null, a: null, b: null, at: 0, busy: false };
  function issOn() { return spinPref('sm.iss', '1') === '1'; }
  function issStyle() { return spinPref('sm.issStyle', 'dot') === 'icon' ? 'icon' : 'dot'; }
  function issSize() { var v = parseFloat(spinPref('sm.issSize', '1')); return v >= 0.5 && v <= 3 ? v : 1; }
  function issLabel() { return spinPref('sm.issLabel', '1') === '1'; }
  // La Station vue de dessus : la poutre, quatre paires de panneaux solaires, les modules au centre.
  var ISS_SVG = '<svg viewBox="0 0 32 16" aria-hidden="true"><rect x="1" y="7.3" width="30" height="1.4" fill="#d9dee8"/>' +
    [2, 8, 20, 26].map(function (x) { return '<rect x="' + x + '" y="0.8" width="4" height="5.8" fill="#c9a24e" stroke="#f2d58a" stroke-width=".4"/><rect x="' + x + '" y="9.4" width="4" height="5.8" fill="#c9a24e" stroke="#f2d58a" stroke-width=".4"/>'; }).join('') +
    '<rect x="13.5" y="4.5" width="5" height="7" rx="1" fill="#f1f3f7"/><rect x="15" y="2.5" width="2" height="11" rx=".6" fill="#e1e5ec"/></svg>';
  function issFetch() {
    if (iss.busy || Date.now() - iss.at < 5000 || !navigator.onLine || document.hidden) return;
    iss.busy = true; iss.at = Date.now();
    fetch('https://api.wheretheiss.at/v1/satellites/25544', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (d) {
      if (typeof d.latitude !== 'number') return;
      iss.a = iss.b; iss.b = { lat: d.latitude, lon: d.longitude, alt: d.altitude || 420, t: (d.timestamp || Date.now() / 1000) * 1000 };
      trailAdd(iss.b);
    }).catch(function (e) { SM.diag.warn('iss: ' + e.message); iss.at = Date.now() + 25000; })
      .then(function () { iss.busy = false; });
  }
  /* Traces de l'orbite (Réglages › Globe › Station spatiale, Matt 01/12) : le trajet passé et le trajet à venir, chacun
     activable, de 5 à 92 minutes (92 min = un tour complet). Traits fins qui s'estompent en s'éloignant de la Station,
     cachés là où la trace passe derrière la Terre ; le trajet à venir en pointillés. Positions lues sur wheretheiss.at :
     un point toutes les 2 minutes sur 92 minutes, passé à l'ouverture et à venir toutes les 10 minutes (une requête de
     46 instants chacune), puis le passé complété par une position toutes les 30 s. Entre deux points, le trajet est
     suivi sur la sphère (arc de grand cercle), découpé toutes les 30 secondes. */
  var trail = { pts: [], fut: [], askedPast: false, futAt: 0, futBusy: false, svg: null, past: [], next: [] };
  var ORBIT_MS = 92 * 60000, TRAIL_STEP = 120, TRAIL_BANDS = 24;
  function prefMin(k, d) { var v = parseInt(spinPref(k, String(d)), 10); return v >= 5 && v <= 92 ? v : d; }
  function issTrail() { return spinPref('sm.issTrail', '1') === '1'; }
  function issTrailMin() { return prefMin('sm.issTrailMin', 15); }
  function issNext() { return spinPref('sm.issNext', '0') === '1'; }
  function issNextMin() { return prefMin('sm.issNextMin', 30); }
  function trailRows(rows) {
    return (rows || []).filter(function (d) { return typeof d.latitude === 'number'; }).map(function (d) {
      return { lat: d.latitude, lon: d.longitude, alt: d.altitude || 420, t: d.timestamp * 1000 };
    });
  }
  function trailAsk(ts) {
    return fetch('https://api.wheretheiss.at/v1/satellites/25544/positions?timestamps=' + ts.join(','), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(trailRows);
  }
  function trailAdd(p) {
    var last = trail.pts[trail.pts.length - 1];
    if (last && p.t - last.t < 30000) return;
    trail.pts.push({ lat: p.lat, lon: p.lon, alt: p.alt, t: p.t });
    while (trail.pts.length && trail.pts[0].t < p.t - ORBIT_MS) trail.pts.shift();
  }
  function trailHistory() {
    if (trail.askedPast || !navigator.onLine) return;
    trail.askedPast = true;
    var now = Math.floor(Date.now() / 1000), ts = [];
    for (var k = 46; k >= 1; k--) ts.push(now - k * TRAIL_STEP);
    trailAsk(ts).then(function (old) {
      var first = trail.pts.length ? trail.pts[0].t : Infinity;
      trail.pts = old.filter(function (p) { return p.t < first; }).concat(trail.pts);
    }).catch(function (e) { SM.diag.warn('iss trail: ' + e.message); trail.askedPast = false; });
  }
  function trailFuture() {
    if (trail.futBusy || Date.now() - trail.futAt < 10 * 60000 || !navigator.onLine) return;
    trail.futBusy = true; trail.futAt = Date.now();
    var now = Math.floor(Date.now() / 1000), ts = [];
    // 46 points sur 103 minutes : le tour complet reste couvert jusqu'à la prochaine lecture, 10 minutes plus tard.
    for (var k = 1; k <= 46; k++) ts.push(now + k * 135);
    trailAsk(ts).then(function (pts) { trail.fut = pts; })
      .catch(function (e) { SM.diag.warn('iss next: ' + e.message); trail.futAt = Date.now() - 9 * 60000; })
      .then(function () { trail.futBusy = false; });
  }
  // Point de la sphère entre a et b (f de 0 à 1), le long du grand cercle : pas de corde qui coupe la Terre.
  function trailVec(p) { var la = p.lat * Math.PI / 180, lo = p.lon * Math.PI / 180; return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)]; }
  function trailSlerp(a, b, f) {
    var u = trailVec(a), v = trailVec(b), d = Math.min(1, Math.max(-1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])), w = Math.acos(d);
    var ka = w < 1e-6 ? 1 - f : Math.sin((1 - f) * w) / Math.sin(w), kb = w < 1e-6 ? f : Math.sin(f * w) / Math.sin(w);
    var x = u[0] * ka + v[0] * kb, y = u[1] * ka + v[1] * kb, z = u[2] * ka + v[2] * kb;
    return { lat: Math.atan2(z, Math.sqrt(x * x + y * y)) * 180 / Math.PI, lon: Math.atan2(y, x) * 180 / Math.PI, alt: a.alt + (b.alt - a.alt) * f };
  }
  // Points de la trace, de la Station vers le bout : chaque intervalle découpé toutes les 30 secondes.
  function trailLine(head, pts) {
    var out = [head], prev = head;
    pts.forEach(function (p) {
      var n = Math.max(1, Math.round(Math.abs(p.t - prev.t) / 30000));
      for (var k = 1; k <= n; k++) out.push(trailSlerp(prev, p, k / n));
      prev = p;
    });
    return out;
  }
  function trailPaths(svg, dashed) {
    var a = [];
    for (var i = 0; i < TRAIL_BANDS; i++) {
      var el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      if (dashed) el.setAttribute('class', 'next');
      svg.appendChild(el); a.push(el);
    }
    return a;
  }
  // Une trace en TRAIL_BANDS chemins d'opacité décroissante ; un passage derrière la Terre coupe le trait.
  function trailBands(paths, line, cx, cy, top) {
    var R = SM.globe.radius(), xy = line.map(function (p) {
      var q = SM.globe.project(p.lat, p.lon), k = 1 + (p.alt || 420) / 6371, x = q.x * k, y = q.y * k;
      return { x: (cx + x).toFixed(1), y: (cy + y).toFixed(1), hid: q.z < 0 && Math.sqrt(x * x + y * y) < R };
    });
    var n = xy.length - 1, d = [], open = [];
    for (var b = 0; b < TRAIL_BANDS; b++) { d.push(''); open.push(-1); }
    for (var i = 0; i < n; i++) {
      var a = xy[i], c = xy[i + 1];
      if (a.hid || c.hid) continue;
      var band = Math.min(TRAIL_BANDS - 1, Math.floor(i / n * TRAIL_BANDS));
      d[band] += (open[band] === i ? '' : 'M' + a.x + ' ' + a.y) + 'L' + c.x + ' ' + c.y;
      open[band] = i + 1;
    }
    for (var j = 0; j < TRAIL_BANDS; j++) {
      var el = paths[j], dj = d[j] || 'M0 0';
      if (el.getAttribute('d') !== dj) el.setAttribute('d', dj);
      el.setAttribute('opacity', d[j] ? (top * (1 - j / TRAIL_BANDS)).toFixed(2) : '0');
    }
  }
  function trailDraw(cx, cy, head) {
    var now = Date.now(), showP = issTrail() && trail.pts.length, showN = issNext() && trail.fut.length;
    if (!showP && !showN) { if (trail.svg) trail.svg.style.display = 'none'; return; }
    if (!trail.svg || trail.svg.parentNode !== st.box) {
      trail.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      trail.svg.setAttribute('class', 'gisstrail');
      trail.past = trailPaths(trail.svg, false);
      trail.next = trailPaths(trail.svg, true);
      st.box.insertBefore(trail.svg, iss.el && iss.el.parentNode === st.box ? iss.el : null);
    }
    trail.svg.style.display = '';
    var from = now - issTrailMin() * 60000, to = now + issNextMin() * 60000;
    var past = showP ? trail.pts.filter(function (p) { return p.t >= from && p.t < now; }).reverse() : [];
    var next = showN ? trail.fut.filter(function (p) { return p.t > now && p.t <= to + 135000; }) : [];
    // Le dernier intervalle à venir est coupé à la durée choisie, pas au point suivant.
    if (next.length > 1 && next[next.length - 1].t > to) {
      var l = next[next.length - 1], pv = next[next.length - 2], f = (to - pv.t) / (l.t - pv.t), m = trailSlerp(pv, l, f);
      m.t = to; next[next.length - 1] = m;
    }
    var h = { lat: head.lat, lon: head.lon, alt: head.alt, t: now };
    trailBands(trail.past, past.length ? trailLine(h, past) : [h], cx, cy, 0.75);
    trailBands(trail.next, next.length ? trailLine(h, next) : [h], cx, cy, 0.6);
  }
  function issPlace(cx, cy) {
    if (!issOn()) { if (iss.el) iss.el.style.display = 'none'; if (trail.svg) trail.svg.style.display = 'none'; return; }
    if (issTrail()) trailHistory();
    if (issNext()) trailFuture();
    issFetch();
    if (!iss.b) return;
    if (!iss.el || iss.el.parentNode !== st.box) {
      iss.el = document.createElement('div'); iss.el.className = 'giss';
      st.box.appendChild(iss.el);
      iss.key = '';
    }
    // Aspect (Réglages › Globe › Station spatiale, Matt 01/12) : point ou icône de la Station, taille, étiquette « ISS ».
    var ik = issStyle() + '|' + issSize() + '|' + issLabel();
    if (iss.key !== ik) {
      iss.key = ik;
      var z = issSize();
      iss.el.innerHTML = (issStyle() === 'icon' ? '<b style="width:' + Math.round(30 * z) + 'px;height:' + Math.round(15 * z) + 'px;margin:' + (-7.5 * z).toFixed(1) + 'px 0 0 ' + (-15 * z).toFixed(1) + 'px">' + ISS_SVG + '</b>'
        : '<i style="width:' + Math.round(6 * z) + 'px;height:' + Math.round(6 * z) + 'px;margin:' + (-3 * z).toFixed(1) + 'px 0 0 ' + (-3 * z).toFixed(1) + 'px"></i>') +
        (issLabel() ? '<span style="left:' + Math.round((issStyle() === 'icon' ? 17 : 5) * z + 3) + 'px">ISS</span>' : '');
    }
    var p = iss.b, now = Date.now();
    if (iss.a && iss.b.t > iss.a.t) {
      var f = Math.min((now - iss.b.t) / (iss.b.t - iss.a.t), 3), dl = ((iss.b.lon - iss.a.lon + 540) % 360) - 180;
      p = { lat: iss.b.lat + (iss.b.lat - iss.a.lat) * f, lon: ((iss.b.lon + dl * f + 540) % 360) - 180, alt: iss.b.alt };
    }
    var q = SM.globe.project(p.lat, p.lon), k = 1 + p.alt / 6371, R = SM.globe.radius();
    var x = q.x * k, y = q.y * k, hidden = q.z < 0 && Math.sqrt(x * x + y * y) < R;
    var disp = hidden ? 'none' : '';
    if (iss.el.style.display !== disp) iss.el.style.display = disp;
    if (!hidden) iss.el.style.webkitTransform = iss.el.style.transform = 'translate3d(' + (cx + x).toFixed(1) + 'px,' + (cy + y).toFixed(1) + 'px,0)';
    trailDraw(cx, cy, p);
  }

  /* Ciel réel (starsky.js) : un canevas WebGL entre le cache du globe et le globe. Les étoiles passent devant le soleil
     et la lune dans l'ordre des calques, mais le ciel efface les étoiles autour du soleil et derrière le disque de la
     lune (uniformes uSun, uMoon). Réglages : Réglages › Globe › Ciel réel, Voie lactée. */
  function realSky() { return !!SM.starsky; }
  var sky = { v: false, f: 1, lon: 0, lat: 0, plon: 0, plat: 0 };
  function starMotion() { var v = spinPref('sm.starMotion', 'normal'); return /^(fixed|vslow|slow|normal)$/.test(v) ? v : 'normal'; }
  function mwOpacity() { var v = parseFloat(spinPref('sm.mwOpacity', '1')); return v >= 0 && v <= 2 ? v : 1; }
  function milkyWay() { return spinPref('sm.milkyWay', '1') === '1'; }
  function skyDraw(cx, cy, a, b) {
    var K = SM.starsky, gcv = U.$('.gcv', st.box);
    if (!K) return;
    if (!realSky()) { if (K.active()) K.detach(); return; }
    if (!K.active()) {
      if (!K.attach(st.box, gcv)) return;
      K.resize(st.w, st.h);
    }
    // Toujours juste sous le globe, au-dessus du cache (qui peut être recréé après lui) : Voie lactée, puis étoiles.
    var kcs = K.canvases();
    if (kcs.length === 2 && (kcs[1].nextSibling !== gcv || kcs[0].nextSibling !== kcs[1])) { st.box.insertBefore(kcs[0], gcv); st.box.insertBefore(kcs[1], gcv); }
    var moonOn = st.gmoon && st.gmoon.style.display !== 'none', sunOn = st.gsun && st.gsun.style.display !== 'none';
    /* Mouvement des étoiles (Réglages › Globe › Étoiles, Matt 01/12) : elles suivent la rotation de la Terre à la vitesse
       normale (vrai ciel), ou plus lentement (ciel désynchronisé, moins de « mal de mer »), ou restent fixes. Le regard
       du ciel avance d'une fraction de chaque pas du globe ; il part du regard du globe à l'ouverture. */
    var f = { fixed: 0, vslow: 0.15, slow: 0.4 }[starMotion()], G = SM.globe;
    if (f === undefined) f = 1;
    if (!sky.v || sky.f !== f) { sky.v = true; sky.f = f; sky.lon = G.lon; sky.lat = G.lat; }
    else { sky.lon = ((sky.lon + (((G.lon - sky.plon + 540) % 360) - 180) * f + 540) % 360) - 180; sky.lat += (G.lat - sky.plat) * f; }
    sky.plon = G.lon; sky.plat = G.lat;
    if (spinPref('sm.constLines', '') === '1') constApply(false);
    K.draw({
      m: f === 1 ? G.viewMatrix() : G.viewMatrix(sky.lon, sky.lat), mwA: mwOpacity(), gmst: SM.astro.gmst(SM.app.nowMs()), cx: cx, cy: cy, k: st.spK,
      moon: moonOn ? [cx + b.x, cy + b.y, st.spMoon / 2] : null,
      sun: sunOn ? [cx + a.x, cy + a.y, st.spSun / 2] : null,
      mw: milkyWay(), lines: spinPref('sm.constLines', '') === '1', still: SM.app.settings.motion === 'off',
      tw: onPref('twinkle', true) ? speedPref('twinkle') : 0
    });
    cnRender();
  }

  /* Noms des constellations (Réglages › Agréments visuels › Constellations, Matt 01/12). Trois façons, la première
     cumulable avec la deuxième :
     - Au survol : le nom de la constellation la plus proche de la souris (navigateur ; rien sans souris).
     - Au passage : sans personne devant l'écran (économiseur). Chaque constellation qui vient d'apparaître (mode
       Aléatoire) montre son nom quelques secondes, puis les noms passent à tour de rôle parmi celles qui sont
       visibles, deux au plus à la fois, chacun 6 s, fondu à l'entrée et à la sortie.
     - Toujours : tous les noms des constellations tracées.
     Petites capitales espacées au centre du tracé, sous le globe (la Terre les cache), qui s'estompent au bord du ciel
     visible. Positions calculées comme les étoiles (SM.starsky.project). */
  var cn = { el: null, nodes: {}, shown: {}, last: {}, fresh: [], order: [], pos: 0, key: '', hover: '', t: 0 };
  function cnMode() { var v = spinPref('sm.constNames', 'off'); return /^(off|pass|always)$/.test(v) ? v : 'off'; }
  function cnHover() { return spinPref('sm.constHover', '0') === '1' && !!(window.matchMedia && window.matchMedia('(hover: hover)').matches); }
  function cnIds() { return cst.key ? cst.key.split(',') : []; }
  function cnPlace(id) {
    var c = SM.starsky.CENTERS && SM.starsky.CENTERS[id];
    return c ? SM.starsky.project(c[0], c[1]) : null;
  }
  function cnRender() {
    var K = SM.starsky, gcv = st.box && U.$('.gcv', st.box);
    var on = gcv && K && K.active() && st.view === 'globe' && spinPref('sm.constLines', '') === '1' && (cnMode() !== 'off' || cnHover());
    if (!on) { if (cn.el && cn.el.style.display !== 'none') cn.el.style.display = 'none'; return; }
    if (!cn.el || cn.el.parentNode !== st.box) { cn.el = document.createElement('div'); cn.el.className = 'cnames'; cn.nodes = {}; }
    if (cn.el.nextSibling !== gcv) st.box.insertBefore(cn.el, gcv);
    if (cn.el.style.display) cn.el.style.display = '';
    var ids = cnIds(), mode = cnMode(), N = K.NAMES || {}, fr = I.lang === 'fr', keep = {};
    if (cn.key !== cst.key) {
      // Nouvelles venues (Aléatoire) : elles passent en premier.
      var old = cn.key ? cn.key.split(',') : [];
      cn.fresh = ids.filter(function (k) { return old.indexOf(k) < 0; });
      if (!cn.key) cn.fresh = [];
      cn.key = cst.key;
    }
    ids.forEach(function (id) {
      var want = mode === 'always' || cn.hover === id || (mode === 'pass' && cn.shown[id]);
      var node = cn.nodes[id];
      if (!want && !node) return;
      var p = cnPlace(id);
      // Ciel visible jusqu'à 1,75 rad : estompé de 1,45 à 1,7, comme les étiquettes au bord du globe.
      var fa = p ? U.clamp((1.7 - p.a) / 0.25, 0, 1) : 0, op = want ? fa : 0;
      if (!node) {
        node = cn.nodes[id] = document.createElement('div');
        node.className = 'cname'; node.textContent = N[id] ? N[id][fr ? 0 : 1] : id; node.style.opacity = '0';
        cn.el.appendChild(node); void node.offsetWidth;
      }
      if (p) node.style.webkitTransform = node.style.transform = 'translate3d(' + p.x.toFixed(1) + 'px,' + p.y.toFixed(1) + 'px,0) translate(-50%,-50%)';
      var o = op.toFixed(2);
      if (node.style.opacity !== o) node.style.opacity = o;
      keep[id] = true;
    });
    // Constellations qui ne sont plus tracées : leur nom s'en va.
    Object.keys(cn.nodes).forEach(function (id) { if (!keep[id]) { var n = cn.nodes[id]; if (n.parentNode) n.parentNode.removeChild(n); delete cn.nodes[id]; } });
  }
  // Au passage : toutes les 3,5 s, un nom de plus parmi les constellations visibles (deux au plus), chacun 6 s.
  function cnTick() {
    if (cnMode() !== 'pass' || !st.root || st.view !== 'globe' || !SM.starsky || !SM.starsky.active()) return;
    var now = Date.now(), ids = cnIds();
    Object.keys(cn.shown).forEach(function (id) { if (now - cn.shown[id] > 6000 || ids.indexOf(id) < 0) delete cn.shown[id]; });
    if (Object.keys(cn.shown).length < 2 && ids.length) {
      // Visible : dans le ciel montré, loin des bords de l'écran (boutons, mention des sources), et pas derrière la Terre.
      var c0 = st.spC || [st.w / 2, st.h / 2], R = SM.globe.radius() * 1.12;
      var vis = function (id) { var p = cnPlace(id); return p && p.a < 1.45 && !cn.shown[id] && p.x > 70 && p.x < st.w - 70 && p.y > 50 && p.y < st.h - 50 && (p.x - c0[0]) * (p.x - c0[0]) + (p.y - c0[1]) * (p.y - c0[1]) > R * R; }, pick = '';
      while (cn.fresh.length && !pick) { var f = cn.fresh.shift(); if (vis(f)) pick = f; }
      /* Repos d'une minute (Matt, 01/12 : avec une seule constellation tracée, son nom revenait sans cesse et semblait
         permanent) : un nom déjà montré ne revient qu'une minute après, sauf pour une constellation qui vient d'apparaître. */
      var rested = function (id) { return vis(id) && !(now - (cn.last[id] || 0) < 60000); };
      if (!pick) {
        // Ordre mélangé une fois par sélection : les noms passent d'un bout à l'autre du ciel, pas par ordre alphabétique.
        if (cn.order.slice().sort().join() !== ids.slice().sort().join()) {
          cn.order = ids.slice(); cn.pos = 0;
          for (var q = cn.order.length - 1; q > 0; q--) { var r = Math.floor(Math.random() * (q + 1)), tmp = cn.order[q]; cn.order[q] = cn.order[r]; cn.order[r] = tmp; }
        }
        for (var k = 0; k < cn.order.length && !pick; k++) { var c = cn.order[(cn.pos + k) % cn.order.length]; if (rested(c)) { pick = c; cn.pos = (cn.pos + k + 1) % cn.order.length; } }
      }
      if (pick) { cn.shown[pick] = now; cn.last[pick] = now; }
    }
    cnRender();
  }
  setInterval(cnTick, 3500);
  // Au survol : la constellation dont le centre est le plus proche de la souris, à moins de 90 points.
  var cnHoverAt = 0;
  document.addEventListener('mousemove', function (e) {
    if (!cnHover() || !st.root || st.view !== 'globe' || !SM.starsky || !SM.starsky.active() || Date.now() - cnHoverAt < 60) return;
    cnHoverAt = Date.now();
    var r = st.box.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, best = '', bd = 90 * 90;
    if (x < 0 || y < 0 || x > r.width || y > r.height) best = '';
    else cnIds().forEach(function (id) {
      var p = cnPlace(id);
      if (!p || p.a > 1.6) return;
      var d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
      if (d < bd) { bd = d; best = id; }
    });
    if (best !== cn.hover) { cn.hover = best; cnRender(); }
  }, { passive: true });
  // Hors du cadre : l'élément n'est pas affiché du tout.
  function spacePut(el, x, y, half, more) {
    var out = x < -half || y < -half || x > st.w + half || y > st.h + half, disp = out ? 'none' : '';
    if (el.style.display !== disp) el.style.display = disp;
    if (!out) el.style.webkitTransform = el.style.transform = 'translate3d(' + x.toFixed(1) + 'px,' + y.toFixed(1) + 'px,0)' + more;
  }

  /* Globe : comme la carte des trajets de Travel Hub, chaque étiquette reste collée à droite de son point et tourne
     avec lui. Aucun replacement : quand deux étiquettes se recouvrent, la seconde s'efface (son point reste). */
  function globeLabels() {
    // Toutes les étiquettes restent affichées ; chacune garde la place qu'on lui a donnée par rapport à son point
    // (à droite par défaut), et tourne avec lui. Position retenue en points (voir GKEY).
    var saved = globePos(), R = Math.max(SM.globe.radius(), 1), pts = [];
    U.$$('.mk', st.box).forEach(function (mk) {
      var lab = U.$('.mkl', mk), id = mk.getAttribute('data-place');
      if (mk.style.display === 'none') return;
      if (!lab._w || lab._pos !== 'g') { lab.style.display = ''; lab._w = lab.offsetWidth; lab._h = lab.offsetHeight; lab._pos = 'g'; }
      var held = drag && drag.p.lab === lab, m = saved[id];
      var gk = gkLab(), off = held ? drag.p.off : (m ? [m[0] * gk, m[1] * gk] : [12 * gk, -lab._h * gk / 2]);
      var x = mk._x, y = mk._y;
      // Étiquette tenue : son point continue de tourner, le trait le suit.
      if (held) { drag.p.x = x; drag.p.y = y; drag.p.box = [x + drag.p.off[0], y + drag.p.off[1], drag.p.w, drag.p.h]; }
      if (!held) {
        var l = off[0].toFixed(0) + 'px', t = off[1].toFixed(0) + 'px';
        if (lab.style.left !== l) lab.style.left = l;
        if (lab.style.top !== t) lab.style.top = t;
        if (lab.style.display) lab.style.display = '';
      }
      if (held) drag.p.fa = mk._fa;
      pts.push(held ? drag.p : { id: id, fa: mk._fa, lab: lab, x: x, y: y, w: lab._w * gk, h: lab._h * gk, off: [off[0], off[1], 0, 0], box: [x + off[0], y + off[1], lab._w * gk, lab._h * gk], globe: true });
    });
    globeSpread(pts);
    st.labels = pts;
    drawLines();
  }

  /* Écartement des étiquettes du globe (Matt, 26/11 : en tournant, elles finissaient par se chevaucher).
     - Remise à zéro à chaque image : chaque étiquette repart de sa place de référence (réglée à la main, sinon à
       droite de son point) ; l'écart ne s'accumule jamais, et l'étiquette revient seule quand la gêne disparaît.
     - Pour chaque paire qui se chevauche (plus 4 points de marge), la ville la plus éloignée du centre du globe (la
       moins lisible) s'écarte du strict nécessaire, dans le sens où le chevauchement est le plus faible. Six passes.
     - 60 points au plus ; au-delà, l'étiquette s'estompe. L'étiquette tenue au doigt ne bouge pas.
     - Le décalage passe par une transformation animée (CSS, un quart de seconde) : glissement sans à-coup, sans mise
       en page. Rien n'est enregistré : les positions réglées à la main restent celles de Matt. */
  var SPREAD_GAP = 4, SPREAD_MAX = 60;
  function globeSpread(pts) {
    var cx = st.w / 2, cy = st.h / 2 + (st.gy || 0), n = pts.length, i, j, k;
    var it = pts.map(function (p) {
      var held = drag && drag.p === p;
      /* Stabilité (Matt, 30/11 : « elles montent, descendent… 50 fois ») : une étiquette déjà écartée à l'image
         précédente garde ce rôle tant que l'écart de distance au centre ne dépasse pas 10 points ; sinon, deux villes
         à la même distance échangeaient le rôle d'une image à l'autre. */
      return { p: p, held: held, bx: p.box[0], by: p.box[1], w: p.box[2], h: p.box[3], dx: 0, dy: 0,
        rang: held ? -1 : Math.hypot(p.x - cx, p.y - cy) + (p.lab && p.lab._moved ? 10 : 0) };
    });
    for (k = 0; k < 6; k++) {
      for (i = 0; i < n; i++) for (j = i + 1; j < n; j++) {
        var a = it[i], b = it[j];
        var ox = Math.min(a.bx + a.dx + a.w, b.bx + b.dx + b.w) - Math.max(a.bx + a.dx, b.bx + b.dx) + SPREAD_GAP;
        var oy = Math.min(a.by + a.dy + a.h, b.by + b.dy + b.h) - Math.max(a.by + a.dy, b.by + b.dy) + SPREAD_GAP;
        if (ox <= 0 || oy <= 0) continue;
        // Celle qui bouge : la plus loin du centre (jamais celle qu'on tient).
        var m = a.rang > b.rang ? a : b, f = m === a ? b : a;
        if (m.held) { m = f; f = m === a ? b : a; }
        if (m.held) continue;
        // Sens de l'écart : le plus court, mais celui de l'image précédente est gardé tant que l'autre n'est pas plus
        // court d'au moins 6 points (sinon bascule verticale/horizontale à chaque image quand les deux se valent).
        var ax = oy <= ox ? 'y' : 'x', prev = m.p.lab && m.p.lab._ax;
        if (prev && prev !== ax && Math.abs(ox - oy) < 6) ax = prev;
        if (m.p.lab) m.p.lab._ax = ax;
        if (ax === 'y') m.dy += (m.by + m.dy + m.h / 2 >= f.by + f.dy + f.h / 2 ? 1 : -1) * oy;
        else m.dx += (m.bx + m.dx + m.w / 2 >= f.bx + f.dx + f.w / 2 ? 1 : -1) * ox;
      }
    }
    // Écart borné à SPREAD_MAX ; une étiquette qui chevauche encore une étiquette plus centrale s'estompe.
    it.forEach(function (o) {
      var d = Math.hypot(o.dx, o.dy);
      o.trop = !o.held && d > SPREAD_MAX;
      if (o.trop) { o.dx *= SPREAD_MAX / d; o.dy *= SPREAD_MAX / d; }
    });
    var ordre = it.slice().sort(function (a, b) { return a.rang - b.rang; });
    ordre.forEach(function (o, q) {
      if (o.held) return;
      for (var r = 0; r < q && !o.trop; r++) {
        var f = ordre[r];
        if (f.trop) continue;
        if (o.bx + o.dx < f.bx + f.dx + f.w && f.bx + f.dx < o.bx + o.dx + o.w && o.by + o.dy < f.by + f.dy + f.h && f.by + f.dy < o.by + o.dy + o.h) o.trop = true;
      }
    });
    /* Étiquette neuve (chaque arrivée de données refait toutes les étiquettes, M.refresh) : posée d'emblée à sa place
       et à sa taille, sans transition. Sinon elle naissait à pleine taille puis rétrécissait à l'échelle du globe en
       0,25 s, à chaque vague de données : 5 fois au lancement de l'économiseur, mesuré le 30/11 (Matt : « les labels
       zooment, dézooment 5-6 fois avant de se stabiliser »). Seuls les déplacements d'une étiquette déjà posée glissent. */
    var neuves = [];
    it.forEach(function (o) {
      if (o.held) return;
      var trop = o.trop, lab = o.p.lab;
      if (!lab._pose) { lab._pose = true; lab.style.webkitTransition = lab.style.transition = 'none'; neuves.push(lab); }
      /* Écart au centième de point, plus arrondi au point entier : l'étiquette suivait son point en continu puis
         sautait d'un point en arrière à chaque changement d'arrondi (va-et-vient d'un ou deux points, Matt 30/11).
         Petit déplacement d'une image à l'autre (suivi continu) : posé directement, sans transition qui traîne.
         Grand déplacement (une gêne qui apparaît ou disparaît) : glissé en un quart de seconde, comme avant. */
      var gk = gkLab(), tr = (o.dx || o.dy ? 'translate3d(' + o.dx.toFixed(2) + 'px,' + o.dy.toFixed(2) + 'px,0)' : '') + (gk !== 1 ? ' scale(' + gk.toFixed(3) + ')' : '');
      if (lab.style.transform !== tr) {
        var saut = Math.abs(o.dx - (lab._dx || 0)) + Math.abs(o.dy - (lab._dy || 0)) > 3, trn = saut ? '' : 'opacity .25s';   // l'estompage garde sa transition
        if (lab._pose && lab.style.transition !== trn && neuves.indexOf(lab) < 0) lab.style.webkitTransition = lab.style.transition = trn;
        lab.style.webkitTransform = lab.style.transform = tr;
      }
      lab._dx = o.dx; lab._dy = o.dy; lab._moved = !!(o.dx || o.dy);
      var op = trop ? '0' : '';
      if (lab.style.opacity !== op) lab.style.opacity = op;
      o.p.off = [o.p.off[0] + o.dx, o.p.off[1] + o.dy, 0, 0];
      o.p.box = [o.bx + o.dx, o.by + o.dy, o.w, o.h];
      if (trop) o.p.box = null;   // estompée : pas de trait
    });
    // Une seule lecture de style pour toutes les neuves, puis la transition leur est rendue pour la suite.
    if (neuves.length) { void st.box.offsetWidth; neuves.forEach(function (l) { l.style.webkitTransition = l.style.transition = ''; }); }
  }

  /* Étiquettes : placées autour de leur point (à droite, à gauche, au-dessus, au-dessous, puis de plus en plus loin
     avec un trait de rappel), jamais l'une sur l'autre et toujours séparées d'un écart minimal. Les villes les plus
     entourées passent d'abord, puis trois passes reprennent chaque étiquette en tenant compte de toutes les autres. */
  var GAP = 10;
  // light : globe en rotation, placement rapide (une passe, sans recuit) ; la version complète à l'arrêt.
  // Durée du placement des étiquettes, pour le journal (ligne d'ouverture de la carte).
  function layoutLabels(light) {
    var t0 = Date.now();
    layoutLabelsRun(light);
    M.lastLabels = (Date.now() - t0) + ' ms';
  }
  function layoutLabelsRun(light) {
    // Jamais de nouveau placement pendant qu'une étiquette est tenue : elle se détacherait de son trait.
    if (drag) { pendingRefresh = true; return; }
    var W = st.w, H = st.h;
    var mks = U.$$('.mk', st.box).filter(function (mk) { return mk.style.display !== 'none'; });
    if (!mks.length) { U.$('.mklines', st.box).innerHTML = ''; return; }
    // Positions choisies à la main (carte à plat seulement) : fixes, les autres étiquettes s'arrangent autour.
    var saved = st.view === 'map' ? manualPos() : {};
    var autoKey = st.view === 'map' ? W + 'x' + H + '|' + I.lang + '|' + labelSize('map') : '';
    if (!st.autoPos) st.autoPos = {};
    var pts = mks.map(function (mk) {
      var lab = U.$('.mkl', mk), id = mk.getAttribute('data-place');
      lab.style.display = ''; lab._pos = '';
      var p = { id: id, lab: lab, x: mk.offsetLeft, y: mk.offsetTop, w: lab.offsetWidth, h: lab.offsetHeight, box: null, off: null, fixed: false };
      var m = saved[id], a = autoKey && autoKey === st.autoKey && st.autoPos[id];
      if (m) { p.fixed = true; p.off = [m[0] * W, m[1] * labH(), 0, 0]; p.box = [p.x + p.off[0], p.y + p.off[1], p.w, p.h]; }
      // Déjà placée automatiquement à cette taille : elle garde sa place, quoi qu'il arrive (choix de Matt).
      else if (a) { p.kept = true; p.off = [a[0], a[1], 0, 0]; p.box = [p.x + a[0], p.y + a[1], p.w, p.h]; }
      return p;
    });
    st.labels = pts;
    // Candidats : 24 directions à 9 distances, des plus proches aux plus lointaines.
    function candidates(p) {
      var out = [], k = 0;
      [12, 35, 60, 90, 125, 165, 210, 260, 320].forEach(function (d) {
        for (var a = 0; a < 24; a++) {
          var ang = a / 24 * Math.PI * 2, cx = Math.cos(ang), cy = Math.sin(ang);
          // Le bord de l'étiquette le plus proche du point se tient à la distance d.
          var ox = cx > 0.3 ? cx * d : (cx < -0.3 ? cx * d - p.w : -p.w / 2 + cx * d);
          var oy = cy > 0.3 ? cy * d : (cy < -0.3 ? cy * d - p.h : -p.h / 2 + cy * d);
          out.push([ox, oy, k++, d]);
        }
      });
      return out;
    }
    function overlap(a, b, gap) {
      var ox = Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) + gap;
      var oy = Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) + gap;
      return ox > 0 && oy > 0 ? ox * oy : 0;
    }
    // Un segment (point → étiquette) traverse-t-il un rectangle ?
    function crosses(x1, y1, x2, y2, r) {
      for (var t = 0.15; t < 0.9; t += 0.15) {
        var x = x1 + (x2 - x1) * t, y = y1 + (y2 - y1) * t;
        if (x > r[0] && x < r[0] + r[2] && y > r[1] && y < r[1] + r[3]) return true;
      }
      return false;
    }
    function segX(a, b, c, d, e, f, g, h) {
      var d1 = (g - e) * (b - f) - (h - f) * (a - e), d2 = (g - e) * (d - f) - (h - f) * (c - e);
      var d3 = (c - a) * (f - b) - (d - b) * (e - a), d4 = (c - a) * (h - b) - (d - b) * (g - a);
      return d1 * d2 < 0 && d3 * d4 < 0;
    }
    function anchor(p, b) { return [U.clamp(p.x, b[0], b[0] + b[2]), U.clamp(p.y, b[1], b[1] + b[3])]; }
    function score(p, o, self) {
      var b = [p.x + o[0], p.y + o[1], p.w, p.h], s = o[3] * 9 + (o[2] % 24) * 0.3;
      if (b[0] < 2) s += 20000 + (2 - b[0]) * 50;
      if (b[0] + b[2] > W - 2) s += 20000 + (b[0] + b[2] - W) * 50;
      if (b[1] < 2) s += 20000 + (2 - b[1]) * 50;
      if (b[1] + b[3] > H - 2) s += 20000 + (b[1] + b[3] - H) * 50;
      var an = anchor(p, b);
      pts.forEach(function (q, j) {
        // Les points des villes : jamais sous une étiquette.
        if (overlap(b, [q.x - 9, q.y - 9, 18, 18], 4)) s += 8000;
        if (j === self || !q.box) return;
        var ov = overlap(b, q.box, GAP);
        if (ov) s += 10000 + ov;
        // Un trait de rappel ne doit pas traverser une autre étiquette.
        if (crosses(p.x, p.y, an[0], an[1], q.box)) s += 3000;
        var qa = anchor(q, q.box);
        if (crosses(q.x, q.y, qa[0], qa[1], b)) s += 3000;
        // Deux traits de rappel ne se croisent que s'il n'y a pas d'autre place (moins grave qu'un chevauchement).
        if (segX(p.x, p.y, an[0], an[1], q.x, q.y, qa[0], qa[1])) s += 2500;
      });
      return s;
    }
    function best(p, i) {
      if (p.fixed || p.kept) return;
      var bo = null, bs = 1e12;
      candidates(p).forEach(function (o) { var v = score(p, o, i); if (v < bs) { bs = v; bo = o; } });
      p.off = bo; p.box = [p.x + bo[0], p.y + bo[1], p.w, p.h];
    }
    // Les plus entourées d'abord.
    var order = pts.map(function (p, i) {
      var c = 0;
      pts.forEach(function (q) { if (Math.abs(q.x - p.x) < 220 && Math.abs(q.y - p.y) < 140) c++; });
      return [c, i];
    }).sort(function (a, b) { return b[0] - a[0]; }).map(function (a) { return a[1]; });
    for (var pass = 0; pass < (light ? 1 : 6); pass++) order.forEach(function (i) { best(pts[i], i); });
    // Démêlage : deux traits qui se croisent, on échange la place des deux étiquettes (chacune reste reliée à son
    // point) quand l'échange ne crée ni chevauchement ni débordement. Répété tant qu'il améliore.
    function cost(i) { return score(pts[i], pts[i].off, i); }
    for (var round = 0; round < (light ? 0 : 4); round++) {
      var changed = false;
      for (var i = 0; i < pts.length; i++) for (var j = i + 1; j < pts.length; j++) {
        var P = pts[i], Q = pts[j];
        if (P.fixed || Q.fixed || P.kept || Q.kept) continue;
        var pa = anchor(P, P.box), qa = anchor(Q, Q.box);
        if (!segX(P.x, P.y, pa[0], pa[1], Q.x, Q.y, qa[0], qa[1])) continue;
        var before = cost(i) + cost(j), po = P.off, qo = Q.off, pb = P.box, qb = Q.box;
        // Chaque étiquette prend l'emplacement de l'autre, centrée sur le même centre.
        var pc = [pb[0] + pb[2] / 2, pb[1] + pb[3] / 2], qc = [qb[0] + qb[2] / 2, qb[1] + qb[3] / 2];
        P.off = [qc[0] - P.w / 2 - P.x, qc[1] - P.h / 2 - P.y, po[2], po[3]]; P.box = [P.x + P.off[0], P.y + P.off[1], P.w, P.h];
        Q.off = [pc[0] - Q.w / 2 - Q.x, pc[1] - Q.h / 2 - Q.y, qo[2], qo[3]]; Q.box = [Q.x + Q.off[0], Q.y + Q.off[1], Q.w, Q.h];
        if (cost(i) + cost(j) < before) changed = true;
        else { P.off = po; P.box = pb; Q.off = qo; Q.box = qb; }
      }
      if (!changed) break;
      order.forEach(function (k) { best(pts[k], k); });
    }
    // Recuit : on essaie des emplacements au hasard (tirage fixe, donc le même résultat d'une minute à l'autre),
    // en acceptant parfois un léger recul au début pour sortir des impasses ; on garde la meilleure disposition vue.
    var rnd = U.seeded('etiquettes' + pts.length), cands = pts.map(candidates);
    var total = function () { var t = 0; pts.forEach(function (q, k) { t += score(q, q.off, k); }); return t; };
    var cur = total(), bestT = cur, keep = pts.map(function (q) { return q.off; });
    for (var it = 0, N = light ? 0 : 2000; it < N; it++) {
      var k = Math.floor(rnd() * pts.length), q = pts[k], c = cands[k][Math.floor(rnd() * cands[k].length)];
      if (q.fixed || q.kept) continue;
      var before = score(q, q.off, k), oldOff = q.off, oldBox = q.box;
      q.off = c; q.box = [q.x + c[0], q.y + c[1], q.w, q.h];
      var after = score(q, c, k), temp = 600 * (1 - it / N);
      if (after <= before || rnd() < Math.exp((before - after) / Math.max(temp, 1))) {
        cur += after - before;
        if (cur < bestT) { bestT = cur; keep = pts.map(function (r) { return r.off; }); }
      } else { q.off = oldOff; q.box = oldBox; }
    }
    pts.forEach(function (q, k) { q.off = keep[k]; q.box = [q.x + q.off[0], q.y + q.off[1], q.w, q.h]; });
    // Mémoire des places automatiques (carte à plat) : un déplacement à la main ne bouscule pas les autres.
    if (autoKey) {
      if (autoKey !== st.autoKey) { st.autoKey = autoKey; st.autoPos = {}; }
      pts.forEach(function (p) { if (!p.fixed) st.autoPos[p.id] = [p.off[0], p.off[1]]; });
    }
    pts.forEach(function (p) { p.lab.style.left = p.off[0].toFixed(0) + 'px'; p.lab.style.top = p.off[1].toFixed(0) + 'px'; p.lab.className = 'mkl' + (p.fixed ? ' fixed' : ''); });
    drawLines();
  }

  /* Traits de rappel : du point au bord le plus proche de l'étiquette. */
  function drawLines() {
    var lines = '';
    (st.labels || []).forEach(function (p) {
      // L'étiquette tenue fait foi, même si la liste a été refaite entre-temps.
      if (drag && drag.p.id === p.id) p = drag.p;
      if (!p.box) return;
      var ax = U.clamp(p.x, p.box[0], p.box[0] + p.box[2]), ay = U.clamp(p.y, p.box[1], p.box[1] + p.box[3]);
      if (Math.abs(ax - p.x) + Math.abs(ay - p.y) > 20) {
        lines += '<line x1="' + p.x.toFixed(1) + '" y1="' + p.y.toFixed(1) + '" x2="' + ax.toFixed(1) + '" y2="' + ay.toFixed(1) + '"' +
          (p.fa !== undefined && p.fa < 1 ? ' opacity="' + p.fa.toFixed(2) + '"' : '') + '/>';
      }
    });
    U.$('.mklines', st.box).innerHTML = lines;
  }

  /* ---------- étiquettes placées à la main ----------
     On glisse une étiquette (doigt ou souris) ; Maj enfoncée, le trait se cale à 0°, 45°, 90°… ; reposée sur son
     point, elle repasse au placement automatique. Position gardée par lieu et par orientation, en proportion de la carte. */
  /* Placements à la main des étiquettes du globe : en POINTS depuis le point de la ville (à l'échelle 1, multipliés par
     st.gk sous l'heure de macOS), plus en proportion du rayon (Matt, 30/11). En proportion, une étiquette posée sur un
     petit globe s'éloignait de son point quand le globe grandissait : Aigre à 152 points en globe normal, 211 en plein
     écran. Nouvelle clé : les anciens placements (sm.labelPosGlobe, en rayons) sont effacés une fois, à la demande de
     Matt ; la répulsion automatique écarte les étiquettes qui se gênent. */
  var MKEY = 'sm.labelPos', GKEY = 'sm.labelPosGlobePx';
  try { localStorage.removeItem('sm.labelPosGlobe'); } catch (e) { /* rien */ }
  function globePos() { try { return JSON.parse(localStorage.getItem(GKEY)) || {}; } catch (e) { return {}; } }
  function saveGlobe(id, v) {
    var all = globePos();
    if (v) all[id] = v; else delete all[id];
    try { localStorage.setItem(GKEY, JSON.stringify(all)); } catch (e) { /* plein */ }
  }
  function orient() { return document.getElementById('app').className.indexOf('land') >= 0 ? 'land' : 'port'; }
  function manualAll() { try { return JSON.parse(localStorage.getItem(MKEY)) || {}; } catch (e) { return {}; } }
  function manualPos() { return manualAll()[orient()] || {}; }
  function saveManual(id, v) {
    var all = manualAll(), o = orient();
    all[o] = all[o] || {};
    if (v) all[o][id] = v; else delete all[o][id];
    try { localStorage.setItem(MKEY, JSON.stringify(all)); } catch (e) { /* plein */ }
  }

  var drag = null;
  function labelAt(t) {
    if (!st.root || !t.closest) return null;
    var lab = t.closest('.mkl'), mk = lab && lab.parentNode;
    if (!lab || !st.labels) return null;
    for (var i = 0; i < st.labels.length; i++) if (st.labels[i].lab === lab) return st.labels[i];
    return null;
  }
  function pointOf(e) { var t = e.touches ? e.touches[0] || e.changedTouches[0] : e; return [t.clientX, t.clientY]; }
  function dragStart(e) {
    var p = labelAt(e.target);
    if (!p) return;
    var pt = pointOf(e);
    // Position et taille relues à l'instant du geste : le trait et l'étiquette partent du même état.
    var mk = p.lab.parentNode;
    if (st.view === 'globe' && mk._g) { p.x = mk._x; p.y = mk._y; } else { p.x = mk.offsetLeft; p.y = mk.offsetTop; }
    p.w = p.lab.offsetWidth; p.h = p.lab.offsetHeight;
    p.off = [p.lab.offsetLeft, p.lab.offsetTop, 0, 0]; p.box = [p.x + p.off[0], p.y + p.off[1], p.w, p.h];
    drag = { p: p, sx: pt[0], sy: pt[1], ox: p.off[0], oy: p.off[1], moved: false };
    if (e.type === 'mousedown') e.preventDefault();
  }
  function dragMove(e) {
    if (!drag) return;
    // Bouton relâché hors de la fenêtre : on termine là, l'étiquette ne reste pas accrochée au curseur.
    if (e.type === 'mousemove' && e.buttons === 0) { dragEnd(); return; }
    // Carte réduite d'un bloc (place pour l'heure de macOS) : le doigt bouge à l'écran, l'étiquette dans la carte.
    var pt = pointOf(e), dx = (pt[0] - drag.sx) / (st.ms || 1), dy = (pt[1] - drag.sy) / (st.ms || 1), p = drag.p;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return;
    drag.moved = true;
    if (e.cancelable) e.preventDefault();
    var ox = drag.ox + dx, oy = drag.oy + dy;
    if (e.shiftKey) {
      // Trait calé : le centre de l'étiquette sur la demi-droite à 0°, 45°, 90°… partant du point, à la même distance.
      var cx = ox + p.w / 2, cy = oy + p.h / 2, d = Math.sqrt(cx * cx + cy * cy), a = Math.round(Math.atan2(cy, cx) / (Math.PI / 4)) * (Math.PI / 4);
      ox = Math.cos(a) * d - p.w / 2; oy = Math.sin(a) * d - p.h / 2;
    }
    // Toujours dans la carte.
    ox = U.clamp(ox, 2 - p.x, st.w - 2 - p.w - p.x); oy = U.clamp(oy, 2 - p.y, st.h - 2 - p.h - p.y);
    p.off = [ox, oy, 0, 0]; p.box = [p.x + ox, p.y + oy, p.w, p.h];
    ox = Math.round(ox); oy = Math.round(oy);
    p.off = [ox, oy, 0, 0]; p.box = [p.x + ox, p.y + oy, p.w, p.h];
    p.lab.style.left = ox + 'px'; p.lab.style.top = oy + 'px';
    p.lab.className = 'mkl fixed dragging';
    drawLines();
  }
  function dragEnd() {
    if (!drag) return;
    var d = drag;
    // Le glisser s'arrête net au relâchement ; seul le clic qui suit est ignoré (il ne doit pas ouvrir la ville).
    drag = null;
    if (!d.moved) return;
    draggedAt = Date.now();
    // Ramenée tout contre son point : l'étiquette repasse au placement automatique.
    var b = d.p.box, ax = U.clamp(d.p.x, b[0], b[0] + b[2]), ay = U.clamp(d.p.y, b[1], b[1] + b[3]);
    var near = Math.abs(ax - d.p.x) + Math.abs(ay - d.p.y) < 6;
    if (st.view === 'globe') {
      var gk0 = gkLab();
      saveGlobe(d.p.id, near ? null : [Math.round(d.p.off[0] / gk0 * 10) / 10, Math.round(d.p.off[1] / gk0 * 10) / 10]);
      globeLabels();
    } else {
      saveManual(d.p.id, near ? null : [d.p.off[0] / st.w, d.p.off[1] / labH()]);
      layoutLabels();
    }
    // Données arrivées pendant le glisser : la carte se met à jour maintenant.
    if (pendingRefresh) { pendingRefresh = false; M.refresh(); }
  }
  var draggedAt = 0, pendingRefresh = false;
  document.addEventListener('mousedown', dragStart);
  document.addEventListener('mousemove', dragMove);
  document.addEventListener('mouseup', dragEnd);
  document.addEventListener('touchstart', dragStart, { passive: true });
  document.addEventListener('touchend', dragEnd, { passive: true });
  document.addEventListener('touchcancel', dragEnd, { passive: true });

  /* ---------- règle des fuseaux ---------- */
  /* 24 fuseaux de 15°, le premier (UTC−11) commençant à 172,5° O. La carte commence à LON0 : le premier fuseau est
     coupé à gauche et son reste revient au bord droit (même heure, trop étroit pour un chiffre). */
  function rulerHTML() {
    var off = ((LON0 + 172.5) % 15 + 15) % 15, s = '';
    var span = function (z, w, blank) { return '<span data-z="' + z + '" style="-webkit-flex:' + w + ' 1 0;flex:' + w + ' 1 0' + (blank ? ';visibility:hidden' : '') + '"></span>'; };
    for (var k = 0; k < 24; k++) s += span(k - 11, k ? 15 : 15 - off, false);
    if (off) s += span(-11, off, true);
    return s;
  }
  function updateRuler(ms) {
    var dev = -new Date(ms).getTimezoneOffset();
    var devZone = Math.round(dev / 60), utc = new Date(ms);
    var uh = utc.getUTCHours(), um = utc.getUTCMinutes();
    U.$$('.zones span', st.root).forEach(function (sp) {
      var z = +sp.getAttribute('data-z'), h = (uh + z + 48) % 24;
      var alt = SM.astro.sun(ms, 0, z * 15).alt;
      sp.className = (z === devZone ? 'me' : '') + (alt > 0 ? ' d' : (alt > -12 ? ' t' : ''));
      sp.textContent = z === devZone ? U.pad(h) + ':' + U.pad(um) : U.pad(h);
    });
  }

  /* ---------- rendu et mise à jour ---------- */
  var M = {};

  // later : la taille définitive viendra d'un M.resize() de l'appelant (réglages montés dans l'en-tête) ; on ne
  // dimensionne pas ici, sinon les fonds étaient dessinés une première fois à une taille provisoire, pour rien.
  M.render = function (container, places, later) {
    if (drag && st.root) { pendingRefresh = true; return; }
    // Carte reconstruite alors qu'elle était déjà affichée : l'ancien canevas et ses calques sont rendus tout de suite.
    if (st.cv) { freeLayers(); free(st.cv); st.cv = st.ctx = null; }
    var tt = I.t();
    try { st.cards = localStorage.getItem('sm.mapCards') || 'clocks'; } catch (e) { st.cards = 'clocks'; }
    try { st.style = localStorage.getItem('sm.mapStyle') || 'nature'; } catch (e) { st.style = 'nature'; }
    if (!STYLES[st.style]) st.style = 'nature';
    try { st.view = localStorage.getItem('sm.mapView') || 'map'; } catch (e) { st.view = 'map'; }
    if (st.view === 'globe' && !SM.globe.supported()) st.view = 'map';
    st.places = places;
    // Nouveau cadre : l'ancien globe y serait resté accroché.
    SM.globe.detach();
    if (SM.starsky) SM.starsky.detach();
    container.innerHTML =
      '<div class="mapview"><p class="mrotate">' + U.esc(tt.rotateForMap) + '</p><div class="mapwrap">' +
        '<div class="zones">' + rulerHTML() + '</div>' +
        '<div class="mapbox"><canvas></canvas><div class="msun"><i></i></div><div class="mmoon"></div>' +
        '<svg class="mklines" aria-hidden="true"></svg><div class="mkdots"></div><div class="mks"></div><div class="gclock"></div><p class="mapcredit">' + U.esc(tt.mapCredit) + '</p>' + spinHTML() + '</div>' +
      '</div>' +
      '<div class="mbottom"><div class="mbar"><div class="seg mstyle">' + STYLE_ORDER.map(function (k) {
        return '<button data-style="' + k + '"' + (k === st.style ? ' class="on"' : '') + '>' + tt.mapStyles[k] + '</button>';
      }).join('') + '</div>' + '<div class="seg mswitch"><button data-cards="clocks"' + (st.cards === 'clocks' ? ' class="on"' : '') + '>' + tt.clocks + '</button>' +
        '<button data-cards="weather"' + (st.cards === 'weather' ? ' class="on"' : '') + '>' + tt.weatherCards + '</button></div></div>' +
        '<div class="mcards"></div></div></div>';
    st.root = U.$('.mapview', container);
    if (!dotBlink()) st.root.className += ' noblink';
    if (!dotHalo()) st.root.className += ' nohalo';
    if (pulseOn()) st.root.className += ' pulse';
    // Glisser d'étiquette : seul écouteur non passif de la carte, posé sur elle (voir config.js).
    st.root.addEventListener('touchmove', dragMove, { passive: false });
    st.box = U.$('.mapbox', st.root);
    st.cv = U.$('canvas', st.box);
    st.ctx = st.cv.getContext('2d');
    st.sunEl = U.$('.msun', st.box); st.moonEl = U.$('.mmoon', st.box);
    st.moonKey = null;
    st.day = st.mask = null;
    M.refresh();
    if (!later) M.resize(true);
  };

  /* ---------- carte préparée au repos ---------- */
  /* Pendant que la ville ou la liste est affichée et que personne ne touche l'écran, les fonds de la carte (à la taille
     où elle s'affichera) sont dessinés en avance, par petites étapes, pour qu'elle s'ouvre aussitôt au clic. Arrêté
     dès qu'un geste commence ou que la carte s'ouvre, repris au prochain repos. cb(texte pour le journal). */
  var warm = null;
  M.prewarm = function (canStep, cb) {
    if (warm || st.root) return;
    var sz;
    try { sz = JSON.parse(localStorage.getItem('sm.mapSize.' + (document.getElementById('app').className.indexOf('land') >= 0 ? 'land' : 'port') + (SM.app.mapFull ? '.full' : ''))); } catch (e) { sz = null; }
    if (!sz) return;
    var style = 'nature', view = 'map';
    try { style = localStorage.getItem('sm.mapStyle') || 'nature'; view = localStorage.getItem('sm.mapView') || 'map'; } catch (e) { /* rien */ }
    if (view === 'globe' || !STYLES[style]) return;
    var S = STYLES[style];
    if (S.imagery && !EARTH.ready) { loadEarth(function () { }); return; }
    var cw = Math.round(sz.w * sz.pr), ch = Math.round(sz.h * sz.pr);
    var key = [style, cw, ch, sz.lat, sz.south === undefined ? -58 : sz.south, LON0, S.imagery ? EARTH.ready : 0].join('|');
    if (layerCache.some(function (e) { return e.key === key; })) return;
    var entry = { key: key, day: canvas(cw, ch), night: canvas(cw, ch) };
    // Chaque étape dessine avec la taille et la projection de la carte à venir, puis rend celles de l'instant.
    var withSize = function (f) {
      var keep = [st.w, st.h, st.pr, LAT_N, LAT_S];
      st.w = sz.w; st.h = sz.h; st.pr = sz.pr; setNorth(sz.lat, sz.south);
      try { f(); } finally { st.w = keep[0]; st.h = keep[1]; st.pr = keep[2]; setNorth(keep[3], keep[4]); }
    };
    var steps = [];
    withSize(function () {
      steps = paintSteps(entry.day.getContext('2d'), S, false, cw, ch).concat(paintSteps(entry.night.getContext('2d'), S, true, cw, ch));
    });
    warm = { n: steps.length, ms: 0, t: Date.now() };
    var next = function () {
      if (st.root) { free(entry.day); free(entry.night); warm = null; return; }   // carte ouverte entre-temps
      if (!canStep()) { setTimeout(next, 1000); return; }
      var t = Date.now();
      withSize(steps.shift());
      warm.ms += Date.now() - t;
      if (steps.length) { setTimeout(next, 40); return; }
      layerCache.unshift(entry);
      while (layerCache.length > 2) { var old = layerCache.pop(); free(old.day); free(old.night); }
      if (cb) cb('map prewarm ' + warm.ms + ' ms in ' + warm.n + ' steps over ' + Math.round((Date.now() - warm.t) / 1000) + ' s · ' + style + ' ' + cw + 'x' + ch);
      warm = null;
    };
    setTimeout(next, 0);
  };

  /* Nouvelles données : on refait villes et cartes, pas le fond. */
  M.refresh = function () {
    if (!st.root) return;
    // Pas de reconstruction des étiquettes sous le doigt : elle attend la fin du glisser.
    if (drag) { pendingRefresh = true; return; }
    var ms = SM.app.nowMs();
    var infos = st.places.map(function (p) { return cityInfo(p, ms); });
    // Les anciens points et les anciennes cartes sont vidés après remplacement (voir U.release).
    var oldMk = U.$$('.mk', st.box), oldCards = U.$$('.mcard', st.root);
    U.$('.mks', st.box).innerHTML = infos.map(markerHTML).join('');
    U.$('.mkdots', st.box).innerHTML = '';
    st.infos = infos;
    if (st.view === 'globe') placeOnGlobe(true);
    U.$('.mcards', st.root).innerHTML = infos.map(function (ci) { return cardHTML(ci); }).join('');
    gclockFill();
    alignCards();
    oldMk.concat(oldCards).forEach(function (n) { n.textContent = ''; });
    st.infos = infos;
    st.minuteKey = '';
    M.tick(true);
    if (st.w && st.view !== 'globe') layoutLabels();
  };

  M.setCards = function (mode) {
    st.cards = mode;
    try { localStorage.setItem('sm.mapCards', mode); } catch (e) { /* rien */ }
    U.$$('.mswitch button').forEach(function (b) { b.className = b.getAttribute('data-cards') === mode ? 'on' : ''; });
    M.refresh();
    M.resize(true);
  };

  M.setView = function (view) {
    if (!st.root || (view === 'globe' && !SM.globe.supported())) return;
    st.view = view;
    try { localStorage.setItem('sm.mapView', view); } catch (e) { /* rien */ }
    if (SM.app.viewButtons) SM.app.viewButtons();
    if (view === 'map') { SM.globe.detach(); if (SM.starsky) SM.starsky.detach(); U.$$('.mk', st.box).forEach(function (mk) { mk.style.display = ''; mk.style.opacity = ''; }); st.sunEl.style.display = st.moonEl.style.display = ''; }
    M.refresh();
    M.resize(true);
  };

  M.setStyle = function (style) {
    if (!STYLES[style] || !st.root) return;
    st.style = style;
    try { localStorage.setItem('sm.mapStyle', style); } catch (e) { /* rien */ }
    U.$$('.mstyle button').forEach(function (b) { b.className = b.getAttribute('data-style') === style ? 'on' : ''; });
    buildLayers();
    M.tick(true);
  };

  /* Les points sont placés en pourcentage de la hauteur selon la projection : quand le plein écran change le nord
     affiché, leur hauteur doit être recalculée, sinon ils restent à leur place d'avant (décalés de leur ville). */
  function placeMarkers() {
    // Carte plate seulement : sur le globe, cette hauteur en % décalait chaque étiquette loin de son point au passage
    // carte → globe, jusqu'à un rafraîchissement (Matt, 30/11).
    if (!st.box || st.view === 'globe') return;
    var byId = {};
    (st.places || []).forEach(function (p) { byId[p.id] = p; });
    U.$$('.mk', st.box).forEach(function (mk) {
      var p = byId[mk.getAttribute('data-place')];
      if (p) mk.style.top = (fy(p.lat) * 100).toFixed(3) + '%';
    });
  }

  M.resize = function (force) {
    if (!st.root) return;
    var wrap = U.$('.mapwrap', st.root), bottom = U.$('.mbottom', st.root);
    var land = document.getElementById('app').className.indexOf('land') >= 0;
    var availW = st.root.clientWidth - 2 * parseFloat(getComputedStyle(wrap).paddingLeft || 0);
    var W = availW;
    if (land) {
      var rulerH = U.$('.zones', st.root).offsetHeight;
      var availH = st.root.clientHeight - bottom.offsetHeight - rulerH - 8;
      W = Math.min(availW, availH / ASPECT);
    }
    // Plein écran : la carte entière, aussi grande que l'écran le permet, sans débord ; le reste reste vide.
    var full = document.getElementById('app').className.indexOf('mapfull') >= 0;
    /* Place pour l'horloge de macOS : en plein écran seulement, et si l'option est choisie, le haut de l'écran reste
       libre (28 % de la hauteur : le bas des chiffres de l'heure de macOS, mesuré sur la photo de Matt du 27/11 ; avant 22 %, le globe touchait presque l'heure) pour la grande heure que macOS pose sur les économiseurs d'écran (Matt, 26/11). La
       carte et le globe se logent dessous. */
    /* Seulement dans l'économiseur Web Saver (il pose window.__websaver avant la page) ou en aperçu de l'économiseur :
       dans Comet et sur l'iPad, macOS n'affiche aucune heure, la place restait vide (Matt, 30/11). */
    var reserve = full && osclockOn() && saverMode() ? Math.round(document.getElementById('app').clientHeight * 0.28) : 0;
    osDemo(reserve);
    // Carte plate : mise en page comme sans réserve, puis le tout réduit sous la réserve (voir la fin de M.resize).
    st.root.style.paddingTop = '';
    var fullH = full ? st.root.clientHeight - U.$('.zones', st.root).offsetHeight - 2 : 0;
    var north = 75, south = -58;
    /* Plein écran, carte plate : toute la hauteur libre, plus de nord (jusqu'à 84°) puis plus de sud (jusqu'à 72° S),
       comme en paysage (fitLat). Avant, seul le nord grandissait et il restait du vide en haut et en bas (Matt, 26/11). */
    if (full && st.view === 'map') { var ff = fitLat(fullH / Math.max(availW, 1)); north = ff[0]; south = ff[1]; }
    var landH = st.root.clientHeight - bottom.offsetHeight - U.$('.zones', st.root).offsetHeight - 8;
    /* Paysage hors plein écran : une seule marge M (celle des côtés) partout. Au-dessus des heures : M sous les
       boutons, ou M sous la barre d'état quand les contrôles sont masqués (l'en-tête sort alors de la mise en page).
       Entre la carte et les cartes de villes : M. Sous les cartes de villes : M. La carte prend toute la hauteur qui
       reste : elle montre plus de nord (jusqu'à 84°) puis plus de sud (jusqu'à 72° S) si la place le permet, ou
       rogne le sud (jusqu'à 45° S) puis le nord (jusqu'à 73°) si elle manque. */
    var lay = land && !full && !SM.app.phone, padM = 0, topY = 0;
    wrap.style.marginTop = ''; bottom.style.paddingTop = '';
    if (lay) {
      padM = parseFloat(getComputedStyle(wrap).paddingLeft) || 16;
      var app0 = document.getElementById('app'), card0 = U.$('.mcard', bottom), cardsH = card0 ? card0.offsetHeight : bottom.offsetHeight;
      var hb = U.$('header.top .iconbtn', app0), viewTop = st.root.getBoundingClientRect().top;
      topY = app0.className.indexOf(' nochrome') >= 0 || !hb ? padM : Math.max(0, hb.getBoundingClientRect().bottom - viewTop + padM);
      /* Les chiffres des heures sont en bas de leur bande : le vide au-dessus d'eux compte dans la marge du haut. */
      var zEl = U.$('.zones', st.root), zTop = zEl.getBoundingClientRect().top, inTop = zEl.offsetHeight;
      U.$$('span', zEl).forEach(function (sp) { if (sp.offsetHeight) inTop = Math.min(inTop, sp.getBoundingClientRect().top - zTop); });
      topY = Math.max(0, topY - inTop);
      landH = st.root.clientHeight - topY - zEl.offsetHeight - padM - cardsH - padM;
      if (st.view === 'map') { var fb = fitLat(landH / Math.max(availW, 1)); north = fb[0]; south = fb[1]; }
    } else if (land && !full && st.view === 'map') { var sf = southFor(landH / Math.max(availW, 1)); if (sf !== null) south = sf; }
    if (north !== LAT_N || south !== LAT_S) { setNorth(north, south); force = true; placeMarkers(); }
    if (land && !full) W = Math.min(availW, landH / ASPECT);
    if (full) W = st.view === 'globe' ? availW : Math.min(availW, fullH / ASPECT);
    W = Math.floor(Math.max(W, 280));
    var H = full && st.view === 'globe' ? fullH : Math.round(W * ASPECT);
    // Globe en plein écran : la boîte couvre tout l'écran, en-tête compris ; les boutons restent par-dessus (classe gfull).
    var gfull = full && st.view === 'globe', appEl = document.getElementById('app');
    // Globe en paysage : la boîte prend aussi la largeur de la rangée de boutons ; le globe reste rond, centré.
    if (st.view === 'globe' && land && !full) { W = Math.floor(availW); H = Math.round(Math.max(280, landH)); }
    if (gfull) { W = appEl.clientWidth; H = appEl.clientHeight; }
    /* Globe : le fond (ciel étoilé) garde tout l'écran ; seul le globe descend sous la place laissée à l'heure de macOS,
       et rapetisse pour tenir dans la hauteur qui reste (Matt, 26/11 : « décale le globe, mais pas l'espace en entier »). */
    st.gy = gfull ? reserve / 2 : 0;
    st.gsize = gfull ? Math.min(W, H - reserve) : 0;
    /* Échelle des points et des étiquettes du globe : quand le globe rapetisse pour laisser la place à l'heure de
       macOS, ils rapetissent dans la même proportion (Matt, 26/11 : « que les % suivent l'affichage global »). */
    st.gk = gfull && reserve ? st.gsize / Math.max(1, Math.min(W, H)) : 1;
    st.box.style.setProperty('--osr', (gfull ? reserve : 0) + 'px');
    if (lay) {
      // Reste de hauteur (carte plate aux bornes de latitude) : partagé au-dessus et au-dessous, la marge reste égale.
      wrap.style.marginTop = (topY + Math.max(0, landH - H) / 2).toFixed(1) + 'px';
      bottom.style.paddingTop = padM.toFixed(1) + 'px';
    }
    // En portrait, le globe prend la hauteur libre au lieu de celle de la carte plate.
    if (st.view === 'globe' && !land && !full) H = Math.round(Math.max(H, Math.min(W * 0.85, st.root.clientHeight - bottom.offsetHeight - 60)));
    if (!force && W === st.w && H === st.h) return;
    st.w = W; st.h = H;
    st.pr = Math.min(window.devicePixelRatio || 1, 1.5);
    U.$('.zones', st.root).style.width = W + 'px';
    st.box.style.width = W + 'px'; st.box.style.height = H + 'px';
    dotSize();
    st.cv.width = Math.round(W * st.pr); st.cv.height = Math.round(H * st.pr);
    st.cv.style.width = W + 'px'; st.cv.style.height = H + 'px';
    st.box.className = 'mapbox' + (st.view === 'globe' ? ' globe' : '') + (gfull ? ' gfull' : '');
    if (st.view === 'globe') {
      if (!SM.globe.active()) {
        if (SM.globe.attach(st.box, placeOnGlobe)) {
          var cur = SM.app.places[SM.app.idx] || st.places[0];
          SM.globe.lon = cur ? cur.lon : 0;
          SM.globe.lat = 25;
        } else { st.view = 'map'; }
      }
      var motion = SM.app.settings.motion;
      applySpin();
      SM.globe.setAurora(aurora.kp || 0, auroraOn() && aurora.kp !== null);
      if (tourOn()) tourStart();
      SM.globe.resize(st.gsize || Math.min(W, H) * 1.0);
      var gcv = U.$('.gcv', st.box);
      if (gcv) gcv.style.top = st.gy ? 'calc(50% + ' + st.gy + 'px)' : '';
      SM.globe.run();
    }
    buildLayers();
    M.tick(true);
    if (st.view === 'globe') placeOnGlobe(true); else layoutLabels();
    alignCards();
    /* Carte plate en plein écran avec « Place pour l'heure de macOS » : la carte garde ses latitudes, ses points, ses
       étiquettes et sa règle des heures, et le tout est réduit d'un bloc pour tenir sous la réserve, centré dans la
       hauteur qui reste (Matt, 26/11 : « la map monde devrait aussi se mettre à l'échelle », comme le globe). */
    var mw = U.$('.mapwrap', st.root);
    mw.style.webkitTransform = mw.style.transform = '';
    st.ms = 1;
    if (full && st.view === 'map' && !reserve) {
      /* Plein écran sans réserve : la carte se rapproche du centre de l'écran entier (l'en-tête paraît vide), de la
         moitié de la hauteur de l'en-tête au plus, et jamais plus que l'espace libre au-dessus d'elle. */
      var hd = U.$('header.top', document.getElementById('app')), hb = hd && document.getElementById('app').className.indexOf(' nochrome') < 0 ? hd.getBoundingClientRect() : null;
      var rr0 = st.root.getBoundingClientRect(), wr0 = mw.getBoundingClientRect();
      var up = hb ? Math.max(0, Math.min(hb.height / 2, wr0.top - rr0.top)) : 0;
      if (up > 0.5) mw.style.webkitTransform = mw.style.transform = 'translate3d(0,' + (-up).toFixed(1) + 'px,0)';
    }
    if (full && st.view === 'map' && reserve) {
      /* La réserve se compte depuis le HAUT DE L'ÉCRAN, où macOS pose son heure, pas depuis le haut de la zone de la
         carte (87 points plus bas sous l'en-tête) : la carte commençait 87 points trop bas, était trop réduite et
         restait collée en bas (Matt, 30/11). Elle est maintenant aussi grande que possible entre la réserve et le bas
         de l'écran, avec la même marge au-dessus et au-dessous. */
      var rr = st.root.getBoundingClientRect(), wr = mw.getBoundingClientRect(), pad = 16;
      var dispo = rr.bottom - reserve - 2 * pad;
      var s = Math.min(1, dispo / Math.max(1, wr.height)), ty = reserve + pad + (dispo - s * wr.height) / 2 - wr.top;
      mw.style.webkitTransformOrigin = mw.style.transformOrigin = '50% 0';
      mw.style.webkitTransform = mw.style.transform = 'translate3d(0,' + ty.toFixed(1) + 'px,0) scale(' + s.toFixed(4) + ')';
      st.ms = s;
    }
  };
  /* Bande des cartes sous la carte : la première carte commence exactement au bord gauche de la carte du monde
     (et la dernière finit à son bord droit), au lieu d'une marge fixe qui la décalait de quelques points. */
  function alignCards() {
    var row = st.root && U.$('.mcards', st.root), card = row && U.$('.mcard', row);
    if (!row || !card) return;
    var m = parseFloat(getComputedStyle(card).marginLeft) || 0;
    var b = st.box.getBoundingClientRect(), r = row.getBoundingClientRect();
    row.style.paddingLeft = Math.max(0, b.left - r.left - m).toFixed(1) + 'px';
    row.style.paddingRight = Math.max(0, r.right - b.right - m).toFixed(1) + 'px';
  }
  M.alignCards = alignCards;

  /* Chaque seconde : aiguilles. Chaque minute (ou si forcé) : ciel de la carte, heures, règle. */
  M.tick = function (force) {
    if (!st.root || !st.infos) return;
    var ms = SM.app.nowMs(), nowS = Math.floor(ms / 1000);
    var minute = Math.floor(ms / 60000);
    // Entre deux minutes, seules les aiguilles des horloges bougent : sans horloges à l'écran (cartes météo, ou plein
    // écran qui les masque), rien à calculer. Avant : l'heure de chaque lieu recalculée chaque seconde, pour rien.
    var hands = st.cards === 'clocks' && !SM.app.mapFull;
    // Horloge du globe en plein écran : ses aiguilles bougent chaque seconde, elles aussi.
    var gcId = gclockPlace(), gcCard = gcId && st.view === 'globe' && SM.app.mapFull ? U.$('.gclock .mcard', st.box) : null;
    if (!force && st.minuteKey === minute && !hands && !gcCard) return;
    var cards = U.$$('.mcards .mcard', st.root), mks = U.$$('.mk', st.box);
    st.infos.forEach(function (ci, i) {
      var wl = I.wall(nowS, ci.tz, ci.w ? ci.w.offset : 0);
      var card = cards[i];
      if (gcCard && ci.p.id === gcId) tickCard(gcCard, ci, wl, ms, nowS, force || st.minuteKey !== minute);
      if (card && hands) {
        var sec = wl.s, mn = wl.mi + sec / 60, hr = (wl.h % 12) + mn / 60;
        var hs = U.$$('line.hh, line.mh, line.sh', card);
        if (hs.length === 3) {
          hs[0].setAttribute('transform', 'rotate(' + (hr * 30).toFixed(2) + ' 50 50)');
          hs[1].setAttribute('transform', 'rotate(' + (mn * 6).toFixed(2) + ' 50 50)');
          hs[2].setAttribute('transform', 'rotate(' + (sec * 6) + ' 50 50)');
        }
      }
      if (force || st.minuteKey !== minute) {
        if (card) {
          var tEl = U.$('.mctime', card), dEl = U.$('.mcday', card), now = U.$('.dbar2 .now', card);
          if (tEl) tEl.textContent = I.hm(wl);
          if (dEl) dEl.textContent = dayLabel(ci.p, nowS) + ', ' + offsetLabel(cityOffsetMin(ci.p, nowS) - (-new Date(ms).getTimezoneOffset()));
          if (now) now.style.left = ((wl.h * 60 + wl.mi) / 1440 * 100).toFixed(2) + '%';
        }
        var mk = mks[i];
        if (mk) U.$('.mktime', mk).textContent = I.hm(wl);
      }
    });
    if (force || st.minuteKey !== minute) {
      st.minuteKey = minute;
      drawSky(ms);
      updateRuler(ms);
    }
  };

  /* ---------- horloge sur le globe en plein écran ---------- */
  /* Une carte horloge (la même que sous la carte) posée dans un coin du globe en plein écran : lieu et coin choisis
     dans les options de la carte (demande de Matt, 26/11). Rien par défaut. Elle reste quand les contrôles sont masqués. */
  /* Réglages activables (Réglages, sous la vitesse du globe) : villes qui pulsent, tour du monde. */
  function pulseOn() { return spinPref('sm.dotPulse', '') === '1'; }
  function tourOn() { return spinPref('sm.globeTour', '') === '1'; }
  M.pulseOn = pulseOn; M.tourOn = tourOn;
  M.setPulse = function (on) {
    try { localStorage.setItem('sm.dotPulse', on ? '1' : ''); } catch (e) { /* rien */ }
    if (st.root) st.root.className = st.root.className.replace(' pulse', '') + (on ? ' pulse' : '');
    refreshDotPreview();
  };
  M.setTour = function (on) {
    try { localStorage.setItem('sm.globeTour', on ? '1' : ''); } catch (e) { /* rien */ }
    tourStop(); if (on) tourStart();
  };

  /* Tour du monde : le globe va d'une ville à l'autre, dans l'ordre de la vue Carte et globe, en 2,5 s, et s'arrête
     8 s sur chacune ; l'horloge du globe plein écran montre la ville du moment. La rotation continue est suspendue
     pendant le tour ; un geste sur le globe le suspend, puis il reprend 8 s après. Jamais avec « Animations : désactivées ». */
  var tour = { t: 0, i: -1, id: '', from: null, to: null, start: 0 };
  var TOUR_GO = 2500, TOUR_STAY = 8000;
  function tourActive() { return tourOn() && st.root && st.view === 'globe' && SM.globe && SM.globe.active() && SM.app.settings.motion !== 'off'; }
  function tourStop() { clearInterval(tour.t); tour.t = 0; tour.id = ''; if (SM.globe && st.root) { applySpin(); gclockFill(); } }
  function tourStart() {
    if (tour.t || !tourActive()) return;
    tour.i = -1; tour.to = null;
    tour.t = setInterval(tourStep, 40);
    tourNext();
  }
  function tourNext() {
    var list = SM.app.ordered('map');
    if (!list.length) return;
    tour.i = (tour.i + 1) % list.length;
    var p = list[tour.i];
    tour.id = p.id;
    tour.from = [SM.globe.lon, SM.globe.lat];
    var dl = ((p.lon - SM.globe.lon + 540) % 360) - 180;   // le plus court chemin
    tour.to = [SM.globe.lon + dl, U.clamp(p.lat, -45, 50)];
    tour.start = Date.now();
    gclockFill();
  }
  function tourStep() {
    if (!tourActive()) { tourStop(); return; }
    if (document.hidden) return;
    SM.globe.spin = 0;
    if (SM.globe.dragging || Date.now() < SM.globe.pausedUntil) { tour.start = Date.now() - TOUR_GO; tour.to = null; return; }
    if (!tour.to) { tour.start = Date.now() - TOUR_GO; tour.to = [SM.globe.lon, SM.globe.lat]; tour.from = tour.to; }
    var t = (Date.now() - tour.start) / TOUR_GO;
    if (t < 1) {
      var e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      SM.globe.lon = ((tour.from[0] + (tour.to[0] - tour.from[0]) * e + 540) % 360) - 180;
      SM.globe.lat = tour.from[1] + (tour.to[1] - tour.from[1]) * e;
      SM.globe.draw();
    } else if (Date.now() - tour.start > TOUR_GO + TOUR_STAY) tourNext();
  }
  M.tourCity = function () { return tour.t ? tour.id : ''; };

  /* Pause du ciel (Matt, 01/12 : « elle reprend là où elle serait si je n'avais rien touché ») : le bouton pause du
     globe arrête aussi tout ce qui passe dans le ciel. Une horloge propre (simNow) ne compte pas le temps de pause :
     l'éclipse, la boucle de simulation, les comètes et objets volants (en vol et à venir) reprennent exactement là où
     ils étaient. Les vrais objets (Station, Hubble, soleil, lune, vraies éclipses) restent à l'heure réelle. */
  var pz = { on: false, since: 0, lost: 0, timers: [] };
  function simNow() { return (pz.on ? pz.since : Date.now()) - pz.lost; }
  function simArm(t) { t.id = setTimeout(function () { var k = pz.timers.indexOf(t); if (k >= 0) pz.timers.splice(k, 1); t.fn(); }, Math.max(0, t.due - simNow())); }
  // Minuterie qui s'arrête pendant la pause ; rend un objet à passer à simCancel.
  function simLater(fn, ms) { var t = { fn: fn, due: simNow() + ms, id: 0 }; pz.timers.push(t); if (!pz.on) simArm(t); return t; }
  function simCancel(t) { if (!t) return; clearTimeout(t.id); var k = pz.timers.indexOf(t); if (k >= 0) pz.timers.splice(k, 1); }
  // Passages en vol : transitions figées à leur position du moment, animations CSS suspendues ; reprise du reste.
  function pzNodes() {
    var out = [];
    [comet && comet.el, fly && fly.el].forEach(function (el) { if (el) { out.push(el); [].push.apply(out, el.querySelectorAll('*')); } });
    return out;
  }
  function pzSet(on) {
    if (on === pz.on) return;
    var nodes = pzNodes();
    if (on) {
      pz.since = Date.now(); pz.on = true;
      pz.timers.forEach(function (t) { clearTimeout(t.id); });
      nodes.forEach(function (n) {
        n.style.webkitAnimationPlayState = n.style.animationPlayState = 'paused';
        if (!n._dur) return;
        var cs = getComputedStyle(n), tr = cs.transform || cs.webkitTransform;
        n._to = n.style.transform || n.style.webkitTransform || '';
        n._left = Math.max(0, n._dur - (simNow() - n._t0));
        n.style.webkitTransitionDuration = n.style.transitionDuration = '0ms';
        setT(n, tr && tr !== 'none' ? tr : n._to);
      });
    } else {
      pz.lost += Date.now() - pz.since; pz.on = false;
      pz.timers.forEach(simArm);
      nodes.forEach(function (n) { if (n._dur) void n.offsetWidth; });
      nodes.forEach(function (n) {
        n.style.webkitAnimationPlayState = n.style.animationPlayState = '';
        if (!n._dur || n._left === undefined) return;
        n._t0 = simNow(); n._dur = n._left; n._left = undefined;
        n.style.webkitTransitionDuration = n.style.transitionDuration = n._dur + 'ms';
        setT(n, n._to);
      });
      if (eclTest && st.root) placeOnGlobe(true);
    }
  }

  /* Comètes du globe (Matt, 30/11 : « de temps en temps, assez rarement, entre 40 s et 3 min, pas abusif ») : elle
     entre par un bord du cadre et sort par un autre, d'un seul trait (Matt, 30/11 : « elles doivent
     systématiquement passer d'un bord à l'autre ») : si elle passe derrière le globe, elle ressort de l'autre côté
     et continue jusqu'au bord. Un seul élément à la fois, déplacé par une transition CSS (le
     compositeur fait tout, aucun calcul par image) et retiré aussitôt après. Jamais avec « Animations : désactivées »,
     ni page cachée.
     Redessinée le 23/12 (Matt : « un peu pareil une comète et une étoile filante ») : tête floue, queues à l'opposé du
     Soleil, 10 à 20 s de passage (son choix) au lieu de 1 à 3 s. */
  var comet = { t: 0, el: null };
  /* Fréquence (Réglages › Comètes, Matt 30/11) : intervalle tiré au hasard entre deux bornes, en secondes. « Normales »
     est le rythme d'origine, 40 s à 3 min. */
  var COMET_GAP = { rare: [120, 360], normal: [40, 180], often: [15, 60] };
  function cometFreq() { var v = spinPref('sm.comets', 'normal'); return v === 'off' || COMET_GAP[v] ? v : 'normal'; }
  function cometLater() {
    simCancel(comet.t); comet.t = 0;
    var g = COMET_GAP[cometFreq()];
    if (g) comet.t = simLater(cometPass, (g[0] + Math.random() * (g[1] - g[0])) * 1000);
  }
  M.cometFreq = cometFreq;
  M.setCometFreq = function (v) {
    try { localStorage.setItem('sm.comets', v); } catch (e) { /* rien */ }
    cometLater();
  };
  function cometPath(W, H) {
    for (var n = 0; n < 40; n++) {
      // Un peu en descente (10 à 40°), vers la droite ou vers la gauche ; départ sur le bord du haut ou sur le bord
      // d'où elle vient, au hasard selon leur longueur.
      var dir = Math.random() < 0.5 ? 1 : -1, a = (10 + Math.random() * 30) * Math.PI / 180;
      var dx = dir * Math.cos(a), dy = Math.sin(a), x, y;
      if (Math.random() * (W + H * 0.8) < W) { x = Math.random() * W; y = 0; } else { x = dir > 0 ? 0 : W; y = Math.random() * H * 0.8; }
      // Sortie : le premier bord atteint (bas, gauche ou droite).
      var t = Math.min((H - y) / dy, dx > 0 ? (W - x) / dx : -x / dx);
      // Trajet trop court (un coin à peine traversé) : on en tire un autre.
      if (t < Math.min(W, H) * 0.3) continue;
      return { x: x, y: y, dx: dx, dy: dy, t: t };
    }
    return null;
  }
  function cometPass(force) {
    if (!force) cometLater();
    if (comet.el && comet.el.parentNode !== st.box) comet.el = null;   // globe refermé pendant le passage
    if (comet.el || !st.root || st.view !== 'globe' || !SM.globe.active() || document.hidden || SM.app.mapHidden) return;
    if (SM.app.settings.motion === 'off' || (!force && cometFreq() === 'off')) return;
    if (!force && (!laneFree() || fly.el)) { simCancel(comet.t); comet.t = simLater(cometPass, Math.max(lane.until - simNow(), 0) + 2500); return; }
    var W = st.box.clientWidth, H = st.box.clientHeight, gk = st.gk || 1;
    if (W < 200 || H < 200) return;
    /* Comètes et météores (Réglages › Agréments visuels, Matt 01/12) : à chaque passage, au hasard parmi ceux qui
       sont allumés : comète, étoile filante, rentrée atmosphérique. */
    if (!force) {
      var mids = METEOR_IDS.filter(function (k) { return onPref(k, true); });
      if (!mids.length) return;
      var mid = mids[Math.floor(Math.random() * mids.length)];
      if (mid !== 'comet') { if (fly.el) return; var mms = mid === 'meteor' ? meteorPass(W, H) : fireballPass(W, H); if (mms) laneTake(mms); return; }
    }
    // Le plus dégagé de quelques tirages : la comète passe derrière la Terre, autant qu'on la voie longtemps.
    var p = null, pf = -1;
    for (var n = 0; n < 10; n++) { var q = cometPath(W, H), qf = q ? cometFree(q) : -1; if (qf > pf) { p = q; pf = qf; } }
    if (!p) return;
    var m = 14 * gk, x0 = p.x - p.dx * m, y0 = p.y - p.dy * m, x1 = p.x + p.dx * (p.t + m), y1 = p.y + p.dy * (p.t + m);
    var dur = Math.round(U.clamp((p.t + 2 * m) / Math.max(W, H) * 20000, 10000, 20000) / speedPref('comet'));
    var el = document.createElement('div'), b = document.createElement('b');
    el.className = 'comet';
    b.appendChild(cometDraw(Math.min((190 + Math.random() * 60) * gk, Math.max(W, H) * 0.3), gk));
    el.appendChild(b);
    setT(el, 'translate3d(' + x0.toFixed(0) + 'px,' + y0.toFixed(0) + 'px,0)');
    skyBehind(el);
    comet.el = el;
    comet.way = { x0: x0, y0: y0, x1: x1, y1: y1, t0: simNow(), dur: dur };
    cometAim();
    laneTake(dur);
    void el.offsetWidth;   // pose de l'état de départ avant la transition
    setDur(el, dur);
    setT(el, 'translate3d(' + x1.toFixed(0) + 'px,' + y1.toFixed(0) + 'px,0)');
    // La queue peut être en avant ou en arrière de la tête : elle apparaît et s'efface en fondu aux deux bords.
    b.className = 'on';
    simLater(function () { b.className = ''; }, dur - 1200);
    simLater(function () { if (el.parentNode) el.parentNode.removeChild(el); if (comet.el === el) comet.el = null; }, dur + 100);
    return dur;
  }
  // Longueur du trajet qui n'est pas derrière la Terre.
  function cometFree(p) {
    var c = st.spC, R = SM.globe.radius(), k = 0;
    if (!c) return p.t;
    for (var i = 0; i <= 20; i++) {
      var x = p.x + p.dx * p.t * i / 20 - c[0], y = p.y + p.dy * p.t * i / 20 - c[1];
      if (x * x + y * y > R * R) k++;
    }
    return p.t * k / 21;
  }
  // Queue à l'opposé du Soleil affiché, à chaque image du globe (spaceBodies) : une rotation, rien d'autre.
  function cometAim() {
    var w = comet.way, s = st.spS;
    if (!comet.el || !w || !s) return;
    var f = U.clamp((simNow() - w.t0) / w.dur, 0, 1), x = w.x0 + (w.x1 - w.x0) * f, y = w.y0 + (w.y1 - w.y0) * f;
    setT(comet.el.firstChild, 'rotate(' + (Math.atan2(y - s[1], x - s[0]) * 180 / Math.PI).toFixed(1) + 'deg)');
  }
  /* Dessin de la comète, une seule fois par passage, dans un petit canevas : la tête à l'origine, la queue vers la
     droite. Des taches fondues superposées, sans filtre de flou (iPad). Comme dans le ciel, deux queues : la poussière,
     large, ivoire et un peu courbe ; le gaz, fin, droit et bleuté. */
  function cometDraw(L, gk) {
    var c = document.createElement('canvas'), q = Math.min(window.devicePixelRatio || 1, 2), pad = 26 * gk, w = L + 2 * pad, h = L * 0.62 + pad;
    c.width = Math.round(w * q); c.height = Math.round(h * q);
    c.style.width = w.toFixed(0) + 'px'; c.style.height = h.toFixed(0) + 'px';
    c.style.left = (-pad).toFixed(0) + 'px'; c.style.top = (-h * 0.42).toFixed(0) + 'px';
    var g = c.getContext('2d');
    g.setTransform(q, 0, 0, q, pad * q, h * 0.42 * q);
    g.globalCompositeOperation = 'lighter';
    function spot(x, y, r, rgb, a) {
      var k = g.createRadialGradient(x, y, 0, x, y, r);
      k.addColorStop(0, 'rgba(' + rgb + ',' + a.toFixed(3) + ')'); k.addColorStop(0.3, 'rgba(' + rgb + ',' + (a * 0.6).toFixed(3) + ')'); k.addColorStop(0.62, 'rgba(' + rgb + ',' + (a * 0.17).toFixed(3) + ')'); k.addColorStop(1, 'rgba(' + rgb + ',0)');
      g.fillStyle = k; g.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
    for (var i = 0; i <= 80; i++) {
      var t = i / 80, u = 1 - t;
      spot(t * L * 0.86, t * t * L * 0.2, (6 + t * 0.19 * L / gk) * gk, '255,238,212', 0.17 * Math.pow(u, 1.4));
      spot(t * L, -t * L * 0.07, (3 + t * 0.035 * L / gk) * gk, '95,160,255', 0.24 * Math.pow(u, 1.3));
    }
    spot(0, 0, 24 * gk, '150,225,215', 0.4);
    spot(0, 0, 11 * gk, '235,250,255', 0.9);
    spot(0, 0, 4 * gk, '255,255,255', 1);
    return c;
  }
  M.comet = function () { cometPass(true); };   // pour les essais
  pzSet(!spinOn());   // globe laissé en pause : le ciel l'est aussi dès l'ouverture
  cometLater();

  /* Agréments du ciel (Réglages › Globe › Agréments visuels, Matt 01/12). Une seule « voie » pour tout ce qui traverse
     le ciel : comète, étoile filante, objets volants, rentrée atmosphérique. Tant qu'un passage est en cours (plus
     1,5 s), aucun autre ne part : deux objets ne sont jamais sur une trajectoire en même temps ; celui qui devait
     partir attend que le ciel soit libre. */
  var lane = { until: 0 };
  function laneFree() { return simNow() > lane.until + 1500; }
  function laneTake(ms) { lane.until = Math.max(lane.until, simNow() + ms); }
  function onPref(id, d) { return spinPref('sm.on.' + id, d ? '1' : '0') === '1'; }
  function sizePref(id) { var v = parseFloat(spinPref('sm.size.' + id, '1')); return v > 0 ? U.clamp(v, 0.5, 3) : 1; }
  function speedPref(id) { var v = parseFloat(spinPref('sm.speed.' + id, '1')); return v >= 0.25 && v <= 3 ? v : 1; }
  function skyReady() { return !!st.root && st.view === 'globe' && SM.globe.active() && !document.hidden && !SM.app.mapHidden && SM.app.settings.motion !== 'off'; }
  // Toujours derrière tous les astres, comme les comètes : inséré avant le soleil (voir cometPass).
  function skyBehind(el) {
    var gcv = U.$('.gcv', st.box), devant = [st.gmoon, st.gback, st.gsun, gcv].filter(function (n) { return n && n.parentNode === st.box; })[0];
    st.box.insertBefore(el, devant || null);
  }
  function setT(el, tr) { el.style.webkitTransform = el.style.transform = tr; }
  function setDur(el, ms, anim) {
    el._t0 = simNow(); el._dur = ms;   // pour la pause du ciel (pzSet)
    el.style.webkitTransitionDuration = el.style.transitionDuration = ms + 'ms';
    if (anim) el.style.webkitAnimationDuration = el.style.animationDuration = ms + 'ms';
  }

  /* Objets volants : fréquence commune, chacun activable avec sa vitesse. Mêmes trajectoires que les comètes (d'un
     bord à l'autre, derrière la Terre), en 3 à 13 s ; l'étoile filante est plus brève qu'une comète, la
     boule de feu frôle le bord de la Terre, devant elle. */
  // Hubble n'en fait plus partie (Matt, 01/12) : il est montré à sa vraie position (Objets volants › Télescope Hubble).
  var FLY_IDS = ['ufo', 'sputnik', 'rocket', 'voyager'], METEOR_IDS = ['comet', 'meteor', 'fireball'];
  var FLY_GAP = { rare: [480, 1200], normal: [180, 480], often: [60, 180] };
  function flyFreq() { var v = spinPref('sm.flyFreq', 'normal'); return v === 'off' || FLY_GAP[v] ? v : 'normal'; }
  var fly = { t: 0, el: null };
  function flyLater(wait) {
    simCancel(fly.t); fly.t = 0;
    var g = FLY_GAP[flyFreq()];
    if (g) fly.t = simLater(flyPass, wait || (g[0] + Math.random() * (g[1] - g[0])) * 1000);
  }
  function flyEnd(el, ms) {
    fly.el = el;
    simLater(function () { if (el.parentNode) el.parentNode.removeChild(el); if (fly.el === el) fly.el = null; }, ms + 150);
  }
  function flyPass(force) {
    var id = typeof force === 'string' ? force : '';
    if (!id) flyLater();
    if (fly.el || !skyReady()) return;
    if (!id) {
      if (flyFreq() === 'off') return;
      var ids = FLY_IDS.filter(function (k) { return onPref(k, true); });
      if (!ids.length) return;
      if (!laneFree() || comet.el) { flyLater(Math.max(lane.until - simNow(), 0) + 2500); return; }
      id = ids[Math.floor(Math.random() * ids.length)];
    }
    var W = st.box.clientWidth, H = st.box.clientHeight;
    if (W < 200 || H < 200) return;
    var ms = id === 'meteor' ? meteorPass(W, H) : id === 'fireball' ? fireballPass(W, H) : objectPass(id, W, H);
    if (ms) laneTake(ms);
  }

  // ----- Dessins (SVG). Une seule pièce à la fois dans le ciel : les identifiants de dégradés ne se croisent pas.
  function svgUfo() {
    var lt = '', cols = ['#ffd75e', '#7dfcff', '#ff7ad1'];
    [[10, 21.2], [17, 22.6], [24.5, 23.4], [32, 23.7], [39.5, 23.4], [47, 22.6], [54, 21.2]].forEach(function (p, i) {
      lt += '<circle class="lt" style="-webkit-animation-delay:' + (i * 0.17).toFixed(2) + 's;animation-delay:' + (i * 0.17).toFixed(2) + 's" cx="' + p[0] + '" cy="' + p[1] + '" r="1.25" fill="' + cols[i % 3] + '"/>';
    });
    return '<svg viewBox="0 0 64 40" aria-hidden="true"><defs>' +
      '<linearGradient id="fy-ub" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f4f7fb"/><stop offset=".42" stop-color="#a4afbd"/><stop offset=".56" stop-color="#5c6777"/><stop offset="1" stop-color="#262c36"/></linearGradient>' +
      '<radialGradient id="fy-ud" cx=".38" cy=".3" r=".75"><stop offset="0" stop-color="#effffc" stop-opacity=".95"/><stop offset=".45" stop-color="#86e8da" stop-opacity=".6"/><stop offset="1" stop-color="#1f7f77" stop-opacity=".45"/></radialGradient>' +
      '<linearGradient id="fy-uf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#c4ffec" stop-opacity=".6"/><stop offset="1" stop-color="#c4ffec" stop-opacity="0"/></linearGradient>' +
      '<radialGradient id="fy-ug" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#a6ffdc" stop-opacity=".75"/><stop offset="1" stop-color="#a6ffdc" stop-opacity="0"/></radialGradient></defs>' +
      '<path class="beam" d="M27.5 25L36.5 25L47 40L17 40Z" fill="url(#fy-uf)"/>' +
      '<ellipse cx="32" cy="26.2" rx="11" ry="3.2" fill="url(#fy-ug)"/>' +
      '<path d="M21 17.5A11 10.5 0 0 1 43 17.5Z" fill="url(#fy-ud)" stroke="#dcfff8" stroke-opacity=".55" stroke-width=".5"/>' +
      '<ellipse cx="28" cy="11.6" rx="3.2" ry="1.5" fill="#fff" opacity=".75" transform="rotate(-28 28 11.6)"/>' +
      '<ellipse cx="32" cy="19.6" rx="26" ry="6.4" fill="url(#fy-ub)"/>' +
      '<ellipse cx="32" cy="17.9" rx="24" ry="2.9" fill="#fbfdff" opacity=".38"/>' +
      '<path d="M6.3 20.4Q32 27.2 57.7 20.4" stroke="#1b2029" stroke-width=".7" fill="none" opacity=".6"/>' +
      '<ellipse cx="32" cy="24.6" rx="8.5" ry="1.9" fill="#1e242d"/>' + lt + '</svg>';
  }
  function svgSputnik() {
    var ant = '';
    [[20.3, 11.2, 77, 2.5], [21.6, 13.2, 79, 10.5], [21.6, 16.8, 79, 19.5], [20.3, 18.8, 77, 27.5]].forEach(function (a) {
      var mx = a[0] + (a[2] - a[0]) * 0.08, my = a[1] + (a[3] - a[1]) * 0.08;
      ant += '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + a[2] + '" y2="' + a[3] + '" stroke="#cfd5dc" stroke-width=".7" stroke-linecap="round"/>' +
        '<line x1="' + a[0] + '" y1="' + a[1] + '" x2="' + mx.toFixed(1) + '" y2="' + my.toFixed(1) + '" stroke="#8d959f" stroke-width="1.8" stroke-linecap="round"/>';
    });
    return '<svg viewBox="0 0 80 30" aria-hidden="true"><defs>' +
      '<radialGradient id="fy-sb" cx=".34" cy=".3" r=".78"><stop offset="0" stop-color="#ffffff"/><stop offset=".22" stop-color="#e8ecf0"/><stop offset=".6" stop-color="#9ba4ae"/><stop offset="1" stop-color="#3b424b"/></radialGradient></defs>' +
      ant + '<circle cx="16" cy="15" r="7" fill="url(#fy-sb)"/>' +
      '<path d="M9.3 15.4A6.7 1.9 0 0 0 22.7 15.4" stroke="#6a727c" stroke-width=".5" fill="none"/>' +
      '<ellipse cx="13.4" cy="12" rx="2" ry="1.2" fill="#fff" opacity=".8" transform="rotate(-30 13.4 12)"/></svg>';
  }
  function svgRocket() {
    return '<svg viewBox="0 0 20 80" aria-hidden="true"><defs>' +
      '<linearGradient id="fy-rw" x1="0" x2="1"><stop offset="0" stop-color="#9097a1"/><stop offset=".35" stop-color="#ffffff"/><stop offset=".7" stop-color="#e3e6ea"/><stop offset="1" stop-color="#868d97"/></linearGradient>' +
      '<linearGradient id="fy-rk" x1="0" x2="1"><stop offset="0" stop-color="#0b0d10"/><stop offset=".4" stop-color="#3b4048"/><stop offset="1" stop-color="#0b0d10"/></linearGradient>' +
      '<linearGradient id="fy-rs" x1="0" x2="1"><stop offset="0" stop-color="#7d848e"/><stop offset=".4" stop-color="#e9ecef"/><stop offset="1" stop-color="#727983"/></linearGradient></defs>' +
      '<line x1="10" y1=".5" x2="10" y2="6" stroke="#c9ced5" stroke-width=".6"/>' +
      '<path d="M8.6 3.4H11.4" stroke="#c9ced5" stroke-width=".5"/>' +
      '<path d="M10 5.2L12.9 12.4H7.1Z" fill="url(#fy-rs)"/>' +
      '<rect x="7.1" y="12.4" width="5.8" height="4" fill="url(#fy-rs)"/>' +
      '<rect x="7.1" y="16.4" width="5.8" height="13.6" fill="url(#fy-rw)"/>' +
      '<rect x="7.1" y="25.4" width="5.8" height="1.8" fill="url(#fy-rk)"/>' +
      '<path d="M7.1 30L5.5 34.4H14.5L12.9 30Z" fill="url(#fy-rw)"/>' +
      '<rect x="5.5" y="34.4" width="9" height="39.6" fill="url(#fy-rw)"/>' +
      '<rect x="5.5" y="34.4" width="9" height="1.4" fill="url(#fy-rk)"/>' +
      '<rect x="5.5" y="50.2" width="9" height="2" fill="url(#fy-rk)"/>' +
      '<rect x="5.5" y="55" width="3.2" height="8" fill="url(#fy-rk)"/><rect x="11.3" y="63" width="3.2" height="8" fill="url(#fy-rk)"/>' +
      '<path d="M5.5 65.5L2.4 74H5.5Z" fill="#1c2026"/><path d="M14.5 65.5L17.6 74H14.5Z" fill="#1c2026"/>' +
      '<path d="M6.6 74H9L8.6 78H7Z" fill="#4a5059"/><path d="M8.8 74H11.2L10.9 78.6H9.1Z" fill="#5a616a"/><path d="M11 74H13.4L13 78H11.4Z" fill="#4a5059"/></svg>';
  }
  function svgFlame() {
    return '<svg viewBox="0 0 20 30" preserveAspectRatio="none" aria-hidden="true"><defs>' +
      '<linearGradient id="fy-ff" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".18" stop-color="#fff3b0"/><stop offset=".45" stop-color="#ffb347"/><stop offset=".75" stop-color="#ff6a2a" stop-opacity=".7"/><stop offset="1" stop-color="#ff4a1a" stop-opacity="0"/></linearGradient></defs>' +
      '<path d="M5 0H15C16 8 14 18 10 30C6 18 4 8 5 0Z" fill="url(#fy-ff)"/>' +
      '<path d="M7.5 0H12.5C13 5 12 10 10 16C8 10 7 5 7.5 0Z" fill="#fff" opacity=".85"/></svg>';
  }
  function svgHubble() {
    var cells = '';
    [0, 27].forEach(function (y) {
      cells += '<rect x="27" y="' + y + '" width="16" height="9" fill="url(#fy-hp)" stroke="#c9a24e" stroke-width=".5"/>';
      for (var i = 1; i < 4; i++) cells += '<line x1="' + (27 + i * 4) + '" y1="' + y + '" x2="' + (27 + i * 4) + '" y2="' + (y + 9) + '" stroke="#0f2246" stroke-width=".35"/>';
      cells += '<line x1="27" y1="' + (y + 4.5) + '" x2="43" y2="' + (y + 4.5) + '" stroke="#0f2246" stroke-width=".35"/>';
      cells += '<rect class="gl" x="27" y="' + y + '" width="16" height="9" fill="#bfe2ff" opacity="0"/>';
    });
    return '<svg viewBox="0 0 70 36" aria-hidden="true"><defs>' +
      '<linearGradient id="fy-hb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f6f8fa"/><stop offset=".45" stop-color="#c3c9d1"/><stop offset="1" stop-color="#6c747e"/></linearGradient>' +
      '<linearGradient id="fy-hp" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2d5aa6"/><stop offset=".5" stop-color="#1b3a75"/><stop offset="1" stop-color="#28508f"/></linearGradient></defs>' +
      '<line x1="35" y1="9" x2="35" y2="11" stroke="#9aa2ab" stroke-width=".8"/><line x1="35" y1="25" x2="35" y2="27" stroke="#9aa2ab" stroke-width=".8"/>' +
      cells +
      '<line x1="22" y1="24.5" x2="18.5" y2="31" stroke="#9aa2ab" stroke-width=".6"/><ellipse cx="18" cy="31.6" rx="2.6" ry="1" fill="#e6e9ed"/>' +
      '<rect x="16" y="11" width="38" height="14" rx="2" fill="url(#fy-hb)"/>' +
      '<rect x="16" y="11" width="10" height="14" rx="2" fill="#d9dee4" opacity=".55"/>' +
      '<line x1="26" y1="11" x2="26" y2="25" stroke="#6d757f" stroke-width=".6"/><line x1="44" y1="11" x2="44" y2="25" stroke="#8a929c" stroke-width=".4"/>' +
      '<rect x="54" y="10.4" width="3" height="15.2" fill="#8d949d"/>' +
      '<ellipse cx="57" cy="18" rx="1" ry="7.2" fill="#0e1217"/>' +
      '<path d="M57 10.4L66 4.2L67.1 5.4L58 11.6Z" fill="#e3e7eb" stroke="#8b929b" stroke-width=".35"/></svg>';
  }
  function svgVoyager() {
    return '<svg viewBox="0 0 70 50" aria-hidden="true"><defs>' +
      '<radialGradient id="fy-vd" cx=".42" cy=".38" r=".7"><stop offset="0" stop-color="#ffffff"/><stop offset=".55" stop-color="#dde1e6"/><stop offset="1" stop-color="#9aa2ac"/></radialGradient></defs>' +
      '<line x1="37" y1="33" x2="69" y2="45" stroke="#b9c0c8" stroke-width=".45"/><rect x="66.5" y="43.3" width="2.4" height="1.2" fill="#c9ced5" transform="rotate(20 67.7 43.9)"/>' +
      '<line x1="24" y1="34" x2="5" y2="45" stroke="#9aa2ab" stroke-width=".9"/>' +
      '<circle cx="16" cy="38.6" r="1.3" fill="#6b727b"/><circle cx="12" cy="40.9" r="1.3" fill="#6b727b"/><circle cx="8" cy="43.2" r="1.3" fill="#6b727b"/>' +
      '<line x1="36" y1="31" x2="52" y2="25" stroke="#9aa2ab" stroke-width=".8"/>' +
      '<rect x="50.5" y="21.5" width="6" height="4.4" rx=".6" fill="#575d66"/><rect x="54.5" y="20.2" width="2.4" height="2.6" fill="#c8ced5"/>' +
      '<path d="M24 30.5H36L38 33L36 35.5H24L22 33Z" fill="#454a52"/><rect x="24" y="30.5" width="12" height="1.5" fill="#c9a24e"/>' +
      '<circle cx="26.6" cy="33.4" r="1.5" fill="#e3bb52" stroke="#a88430" stroke-width=".3"/>' +
      '<line x1="30" y1="29" x2="30" y2="30.5" stroke="#8d949c" stroke-width="1.2"/>' +
      '<ellipse cx="30" cy="16" rx="15.5" ry="12.5" fill="url(#fy-vd)" stroke="#7d858f" stroke-width=".5"/>' +
      '<ellipse cx="30" cy="16" rx="12.5" ry="10" fill="none" stroke="#b5bcc4" stroke-width=".45"/>' +
      '<line x1="18" y1="21" x2="30" y2="15" stroke="#8d949c" stroke-width=".4"/><line x1="42" y1="21" x2="30" y2="15" stroke="#8d949c" stroke-width=".4"/><line x1="30" y1="4" x2="30" y2="15" stroke="#8d949c" stroke-width=".4"/>' +
      '<circle cx="30" cy="15" r="1.7" fill="#8d949c"/></svg>';
  }
  var FLY = {
    ufo: { w: 62, h: 39, k: 3, svg: svgUfo },
    sputnik: { w: 76, h: 28, k: 4, svg: svgSputnik, flip: true },
    rocket: { w: 16, h: 64, k: 2, svg: svgRocket, turn: true, up: true },
    hubble: { w: 76, h: 39, k: 4, svg: svgHubble },
    voyager: { w: 78, h: 56, k: 5, svg: svgVoyager }
  };
  function objectPass(id, W, H) {
    var o = FLY[id], gk = st.gk || 1, p = cometPath(W, H);
    if (!p) return 0;
    // Taille réglable (Réglages › Agréments visuels, Matt 01/12), de 0,5 à 2 fois.
    var zk = sizePref(id), w = Math.round(o.w * gk * zk), h = Math.round(o.h * gk * zk), m = Math.max(w, h);
    var x0 = p.x - p.dx * m, y0 = p.y - p.dy * m, x1 = p.x + p.dx * (p.t + m), y1 = p.y + p.dy * (p.t + m);
    if (o.up) { var tx = x0, ty = y0; x0 = x1; y0 = y1; x1 = tx; y1 = ty; }   // la fusée monte
    var dist = Math.sqrt((x1 - x0) * (x1 - x0) + (y1 - y0) * (y1 - y0));
    var dur = Math.round(U.clamp(dist / Math.max(W, H) * 2000, 1200, 2600) * o.k / speedPref(id));
    var el = document.createElement('div'), b = document.createElement('b'), i = document.createElement('i');
    el.className = 'fly fly-' + id;
    b.style.width = w + 'px'; b.style.height = h + 'px'; b.style.margin = (-h / 2) + 'px 0 0 ' + (-w / 2) + 'px';
    // Fusée : le nez dans le sens du trajet ; Spoutnik : les antennes toujours en arrière.
    if (o.turn) setT(b, 'rotate(' + (Math.atan2(y1 - y0, x1 - x0) * 180 / Math.PI + 90).toFixed(1) + 'deg)');
    else if (o.flip && x1 > x0) setT(b, 'scaleX(-1)');
    i.innerHTML = o.svg() + (id === 'rocket' ? '<s>' + svgFlame() + '</s>' : id === 'sputnik' ? '<s></s>' : '');
    b.appendChild(i); el.appendChild(b);
    setT(el, 'translate3d(' + x0.toFixed(0) + 'px,' + y0.toFixed(0) + 'px,0)');
    skyBehind(el);
    void el.offsetWidth;
    setDur(el, dur);
    setT(el, 'translate3d(' + x1.toFixed(0) + 'px,' + y1.toFixed(0) + 'px,0)');
    flyEnd(el, dur);
    return dur;
  }
  /* Étoile filante : un trait fin qui s'allume et s'éteint en chemin. Trajet choisi en plein ciel (Matt, 23/12 : « on
     voit rien, même pas une demi-seconde ») : tiré au hasard, il partait souvent derrière la Terre, et ne durait que
     0,65 à 0,95 s. On garde le premier tirage entièrement dégagé, sinon le plus dégagé. */
  function meteorPath(W, H) {
    var c = st.spC, R = SM.globe.radius() * 1.06, best = null, N = 12;
    for (var n = 0; n < 80; n++) {
      var dir = Math.random() < 0.5 ? 1 : -1, a = (20 + Math.random() * 30) * Math.PI / 180;
      var p = { x: W * (0.03 + Math.random() * 0.94), y: H * (0.03 + Math.random() * 0.75), dx: dir * Math.cos(a), dy: Math.sin(a),
        run: Math.min(W, H) * (0.35 + Math.random() * 0.15), free: 0 };
      for (var i = 0; i <= N; i++) {
        var x = p.x + p.dx * p.run * i / N, y = p.y + p.dy * p.run * i / N;
        if (x > 0 && x < W && y > 0 && y < H && (!c || Math.sqrt((x - c[0]) * (x - c[0]) + (y - c[1]) * (y - c[1])) > R)) p.free++;
      }
      if (!best || p.free > best.free) best = p;
      if (p.free > N) break;
    }
    return best;
  }
  function meteorPass(W, H) {
    var gk = st.gk || 1, p = meteorPath(W, H), x = p.x, y = p.y, run = Math.round(p.run);
    var len = Math.round((70 + Math.random() * 60) * gk);
    var dur = Math.round((1500 + Math.random() * 500) / speedPref('meteor'));
    var el = document.createElement('div'), tr = document.createElement('i');
    el.className = 'meteor';
    el.style.left = x.toFixed(0) + 'px'; el.style.top = y.toFixed(0) + 'px';
    setT(el, 'rotate(' + (Math.atan2(p.dy, p.dx) * 180 / Math.PI).toFixed(1) + 'deg)');
    tr.style.width = len + 'px';
    el.appendChild(tr);
    skyBehind(el);
    void tr.offsetWidth;
    setDur(tr, dur, true);
    tr.className = 'go';
    setT(tr, 'translate3d(' + run + 'px,0,0)');
    flyEnd(el, dur);
    return dur;
  }
  /* Rentrée atmosphérique (refaite le 01/12 à la demande de Matt : elle filait le long du bord puis ressortait de
     l'atmosphère). Le bolide arrive de l'espace juste au-delà du bord de la Terre, s'allume en entrant dans
     l'atmosphère, puis plonge en biais vers la Terre, devant le globe : sa distance au centre ne fait que diminuer
     (r1 < r0·cos dθ, voir plus bas). Freiné par l'air, il ralentit, rapetisse en se consumant, et s'éteint au-dessus
     du globe. */
  function fireballPass(W, H) {
    var c = st.spC, R = SM.globe.radius(), gk = st.gk || 1;
    if (!c || R < 40) return 0;
    var r0 = R * 1.1, r1 = R * 0.84, dth = (18 + Math.random() * 14) * Math.PI / 180, sg = Math.random() < 0.5 ? 1 : -1;
    // r1 < r0·cos(dθ) : le point d'arrivée est atteint avant le point le plus proche du centre sur la droite, donc
    // le bolide se rapproche de la Terre du début à la fin (0,84 < 1,1 × cos 32° = 0,93).
    for (var n = 0; n < 40; n++) {
      var th = Math.random() * Math.PI * 2, px = c[0] + Math.cos(th) * r0, py = c[1] + Math.sin(th) * r0;
      if (px > 50 && px < W - 50 && py > 50 && py < H - 50) break;
      if (n === 39) return 0;
    }
    var th1 = th + sg * dth, ex = c[0] + Math.cos(th1) * r1, ey = c[1] + Math.sin(th1) * r1;
    var dur = Math.round(3400 / speedPref('fireball'));
    var el = document.createElement('div'), b = document.createElement('b'), u = document.createElement('u');
    el.className = 'fireball';
    var sz = Math.round(11 * gk);
    u.innerHTML = '<i class="tr" style="width:' + Math.round(R * 0.34) + 'px;height:' + Math.max(4, Math.round(6 * gk)) + 'px"></i>' +
      '<i class="hd" style="width:' + sz + 'px;height:' + sz + 'px;margin:' + (-sz / 2) + 'px 0 0 ' + (-sz / 2) + 'px"></i>' +
      '<s style="left:' + Math.round(-14 * gk) + 'px"></s><s style="left:' + Math.round(-24 * gk) + 'px"></s><s style="left:' + Math.round(-35 * gk) + 'px"></s>';
    setT(b, 'rotate(' + (Math.atan2(ey - py, ex - px) * 180 / Math.PI).toFixed(1) + 'deg)');
    b.appendChild(u);
    el.appendChild(b);
    setT(el, 'translate3d(' + px.toFixed(0) + 'px,' + py.toFixed(0) + 'px,0)');
    st.box.appendChild(el);
    void el.offsetWidth;
    setDur(el, dur);
    setDur(u, dur, true);
    [].forEach.call(u.querySelectorAll('.tr'), function (t) { setDur(t, dur, true); });
    u.className = 'go';
    setT(el, 'translate3d(' + ex.toFixed(0) + 'px,' + ey.toFixed(0) + 'px,0)');
    flyEnd(el, dur);
    return dur;
  }
  M.flyFreq = flyFreq;
  M.setFlyFreq = function (v) {
    try { localStorage.setItem('sm.flyFreq', v); } catch (e) { /* rien */ }
    flyLater();
  };
  M.fly = function (id) { flyPass(id || FLY_IDS[Math.floor(Math.random() * FLY_IDS.length)]); };   // pour les essais
  flyLater();

  /* Éclipses de Soleil (Réglages › Globe › Éclipses, Matt 01/12) : aux vraies dates, d'après le catalogue de la NASA
     (heure du maximum, type, grandeur ; eclipse.gsfc.nasa.gov, décennies 2021 et 2031). Le soleil et la lune sont
     dessinés bien plus grands que leur vrai diamètre ; leurs positions calculées les feraient se chevaucher à chaque
     nouvelle lune. En dehors d'une éclipse, la lune est donc tenue à l'écart du disque du soleil ; pendant les 5 heures
     d'une éclipse (2 h 30 de part et d'autre du maximum), elle traverse le disque dans le sens de son vrai mouvement,
     à la taille que donne la grandeur : plus petite que le soleil pour une annulaire (un anneau reste), plus grande
     pour une totale (seule la lueur, comme une couronne), décalée pour une partielle. */
  var ECLIPSES = [
    ['2027-02-06T16:00:47Z', 'A', 0.928], ['2027-08-02T10:07:49Z', 'T', 1.079], ['2028-01-26T15:08:58Z', 'A', 0.921],
    ['2028-07-22T02:56:39Z', 'T', 1.056], ['2029-01-14T17:13:47Z', 'P', 0.871], ['2029-06-12T04:06:13Z', 'P', 0.458],
    ['2029-07-11T15:37:18Z', 'P', 0.230], ['2029-12-05T15:03:57Z', 'P', 0.891], ['2030-06-01T06:29:13Z', 'A', 0.944],
    ['2030-11-25T06:51:37Z', 'T', 1.047], ['2031-05-21T07:16:04Z', 'A', 0.959], ['2031-11-14T21:07:30Z', 'H', 1.011],
    ['2032-05-09T13:26:42Z', 'A', 0.996], ['2032-11-03T05:34:12Z', 'P', 0.855], ['2033-03-30T18:02:35Z', 'T', 1.046],
    ['2033-09-23T13:54:31Z', 'P', 0.689], ['2034-03-20T10:18:45Z', 'T', 1.046], ['2034-09-12T16:19:27Z', 'A', 0.974],
    ['2035-03-09T23:05:53Z', 'A', 0.992], ['2035-09-02T01:56:46Z', 'T', 1.032], ['2036-02-27T04:46:49Z', 'P', 0.629],
    ['2036-07-23T10:32:06Z', 'P', 0.199], ['2036-08-21T17:25:45Z', 'P', 0.862], ['2037-01-16T09:48:55Z', 'P', 0.705],
    ['2037-07-13T02:40:35Z', 'T', 1.041], ['2038-01-05T13:47:10Z', 'A', 0.973], ['2038-07-02T13:32:54Z', 'A', 0.991],
    ['2038-12-26T01:00:10Z', 'T', 1.027], ['2039-06-21T17:12:53Z', 'A', 0.945], ['2039-12-15T16:23:46Z', 'T', 1.036],
    ['2040-05-11T03:43:02Z', 'P', 0.531], ['2040-11-04T19:09:01Z', 'P', 0.807]
  ].map(function (e) { return { T: Date.parse(e[0]), type: e[1], mag: e[2] }; });
  var ECL_W = 2.5 * 3600000, eclTest = null;
  function eclipseNow() {
    if (!onPref('eclipse', true)) return null;
    var e = eclTest, now = e ? simNow() : SM.app.nowMs(), W = e ? e.W : ECL_W;
    if (!e) for (var i = 0; i < ECLIPSES.length; i++) if (Math.abs(now - ECLIPSES[i].T) < W) { e = ECLIPSES[i]; break; }
    if (!e) return null;
    var f = (now - e.T) / W;
    if (Math.abs(f) >= 1) { if (e === eclTest) eclTest = null; return null; }
    return { f: eclSlow(f), mag: e.mag, central: e.type !== 'P', ms: now, u: e.u };
  }
  /* Ralenti au maximum (Matt, 01/12 : pouvoir saisir la lune pile au centre). La lune ralentit en approchant du
     centre (15 % de sa vitesse au maximum), puis accélère en s'éloignant pour rattraper son retard. Vitesse
     g'(f) = 1 − k/2 (cos πf + cos 2πf) : moyenne 1 sur l'éclipse, donc à la sortie la position et la vitesse sont
     exactement les vraies (g(±1) = ±1, g'(±1) = 1, accélération nulle aux deux bouts), et la lune ne recule jamais
     (k < 1). Au plus vite, 1,48 fois la vraie vitesse. */
  var ECL_K = 0.85;
  function eclSlow(f) { return f - ECL_K / 2 * (Math.sin(Math.PI * f) / Math.PI + Math.sin(2 * Math.PI * f) / (2 * Math.PI)); }
  M.eclSlow = eclSlow;   // pour les essais
  function nextEclipse() {
    var now = SM.app.nowMs();
    for (var i = 0; i < ECLIPSES.length; i++) if (ECLIPSES[i].T + ECL_W > now) return ECLIPSES[i];
    return null;
  }
  // Place la lune (b) par rapport au soleil (a) ; rend l'échelle de la lune pendant une éclipse.
  // Pendant une éclipse, c'est la nouvelle lune : tout le disque est sombre (classe ecl) ; couronne à la totalité.
  function eclState(on, tot) {
    if (st.gmoon && st.gmoon._ecl !== on) { st.gmoon._ecl = on; st.gmoon.classList.toggle('ecl', on); }
    if (st.gsun && st.gsun._tot !== tot) { st.gsun._tot = tot; st.gsun.classList.toggle('corona', tot); }
  }
  function eclipsePlace(a, b, R) {
    var rs = st.spSun * 0.07, rm = st.spMoon / 2, gap = (rs + rm) * 1.15, e = eclipseNow();
    if (e) {
      var s = e.central ? e.mag * rs / rm : 1;
      // Sens du vrai mouvement de la lune par rapport au soleil, vu d'ici : une heure plus tard.
      var ux, uy;
      if (e.u) { ux = e.u[0]; uy = e.u[1]; } else {
        var t1 = e.ms + 3600000, a1 = spaceXY(SM.astro.subSolar(t1), R), b1 = spaceXY(SM.astro.subLunar(t1), R);
        ux = (b1.x - a1.x) - (b.x - a.x); uy = (b1.y - a1.y) - (b.y - a.y);
        var ul = Math.sqrt(ux * ux + uy * uy) || 1;
        ux /= ul; uy /= ul;
      }
      // Éclipse centrale : la lune passe exactement sur le centre du soleil (Matt, 01/12 : les centres ne coïncidaient
      // pas ; un écart latéral de 5 % du rayon du soleil la décalait de 1 à 2 points au maximum).
      var along = e.f * (rs + rm * s) * 1.15, perp = e.central ? 0 : Math.max(0, rs + rm * s - e.mag * 2 * rs);
      b.x = a.x + ux * along - uy * perp; b.y = a.y + uy * along + ux * perp;
      // Totalité : le disque du soleil entièrement caché ; la couronne s'allume.
      eclState(true, Math.sqrt(along * along + perp * perp) + rs <= rm * s);
      return s;
    }
    eclState(false, false);
    var dx = b.x - a.x, dy = b.y - a.y, d = Math.sqrt(dx * dx + dy * dy);
    if (d < gap) {
      if (d < 1e-3) { dx = 0; dy = -1; d = 1; }
      b.x = a.x + dx / d * gap; b.y = a.y + dy / d * gap;
    }
    return 1;
  }
  // Pour les essais : une éclipse de « sec » secondes de part et d'autre du maximum, commencée à la fraction f0 (-1 = début).
  M.eclipseTest = function (type, mag, sec, f0) { var W = (sec || 20) * 1000; eclTest = { T: simNow() - (f0 === undefined ? -1 : f0) * W, W: W, type: type || 'T', mag: mag || 1.05 }; };
  M.nextEclipse = nextEclipse;

  /* Images des réglages du ciel (Réglages › Globe › Agréments visuels, Matt 01/12) : chaque réglage montre l'élément
     qu'il règle, à côté de son nom. Les objets volants reprennent leur dessin du ciel, avec des identifiants de
     dégradés propres (aucun conflit avec un objet en vol). */
  function dots(list, fill) {
    return list.map(function (c) { return '<circle cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '" fill="' + (fill || '#fff') + '"/>'; }).join('');
  }
  var FX_ICONS = {
    stars: function () {
      return '<svg viewBox="0 0 34 22"><defs><radialGradient id="fx-sg"><stop offset="0" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs>' +
        '<circle cx="22" cy="6" r="4" fill="url(#fx-sg)"/>' + dots([[6, 7, 1.2], [14, 15, .9], [22, 6, 1.5], [28, 16, 1.1], [16, 4, .6], [9, 17, .7], [31, 8, .7], [3, 13, .6]], '#f4f7ff') + '</svg>';
    },
    twinkle: function () {
      return '<svg viewBox="0 0 34 22"><defs><radialGradient id="fx-tg"><stop offset="0" stop-color="#fff" stop-opacity=".8"/><stop offset="1" stop-color="#cfe0ff" stop-opacity="0"/></radialGradient></defs>' +
        '<circle cx="17" cy="11" r="8" fill="url(#fx-tg)"/><path d="M17 1.5L18.3 9.7L26.5 11L18.3 12.3L17 20.5L15.7 12.3L7.5 11L15.7 9.7Z" fill="#fff"/>' +
        dots([[5, 5, .8], [29, 17, .9], [28, 4, .6]], '#dfe8ff') + '</svg>';
    },
    milkyway: function () {
      return '<svg viewBox="0 0 34 22"><defs><radialGradient id="fx-mg"><stop offset="0" stop-color="#e8eeff" stop-opacity=".75"/><stop offset=".6" stop-color="#b9c8f0" stop-opacity=".25"/><stop offset="1" stop-color="#b9c8f0" stop-opacity="0"/></radialGradient></defs>' +
        '<ellipse cx="17" cy="11" rx="18" ry="5.5" transform="rotate(-28 17 11)" fill="url(#fx-mg)"/>' +
        dots([[10, 14, .5], [13, 11, .6], [17, 10, .5], [21, 8, .7], [24, 6, .5], [15, 13, .4], [20, 11, .4], [6, 5, .6], [29, 17, .6]], '#fff') + '</svg>';
    },
    constellations: function () {
      var p = [[3, 16], [9, 13], [15, 14], [20, 10], [26, 11], [30, 4], [24, 3]];
      return '<svg viewBox="0 0 34 22"><polyline points="' + p.map(function (q) { return q.join(','); }).join(' ') + ' 20,10" fill="none" stroke="#9fb4ff" stroke-width=".8" opacity=".85"/>' +
        dots(p.map(function (q, i) { return [q[0], q[1], i === 3 ? 1.4 : 1.1]; }), '#fff') + '</svg>';
    },
    aurora: function () {
      return '<svg viewBox="0 0 34 22"><defs><linearGradient id="fx-ag" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a7dff" stop-opacity="0"/><stop offset=".45" stop-color="#5dffa8" stop-opacity=".55"/><stop offset="1" stop-color="#5dffa8" stop-opacity="0"/></linearGradient></defs>' +
        '<path d="M1 17C7 6 11 13 17 7S27 12 33 4V22H1Z" fill="url(#fx-ag)"/><path d="M1 17C7 6 11 13 17 7S27 12 33 4" fill="none" stroke="#b9ffd9" stroke-width="1.2"/>' +
        '<path d="M2 20C8 12 12 17 18 12S27 15 32 10" fill="none" stroke="#7dffc0" stroke-width=".7" opacity=".6"/></svg>';
    },
    comet: function () {
      return '<svg viewBox="0 0 34 22"><defs><linearGradient id="fx-cg" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#96beff" stop-opacity="0"/><stop offset=".7" stop-color="#bed7ff" stop-opacity=".55"/><stop offset="1" stop-color="#fff"/></linearGradient>' +
        '<radialGradient id="fx-ch"><stop offset="0" stop-color="#fff"/><stop offset=".4" stop-color="#d6e6ff" stop-opacity=".6"/><stop offset="1" stop-color="#d6e6ff" stop-opacity="0"/></radialGradient></defs>' +
        '<path d="M2 20L27 6.2L28.8 9Z" fill="url(#fx-cg)"/><circle cx="28" cy="7.5" r="4.5" fill="url(#fx-ch)"/><circle cx="28" cy="7.5" r="1.4" fill="#fff"/></svg>';
    },
    eclipse: function () {
      return '<svg viewBox="0 0 34 22"><defs><radialGradient id="fx-eg"><stop offset=".5" stop-color="#fff" stop-opacity=".95"/><stop offset=".62" stop-color="#e4ecff" stop-opacity=".55"/><stop offset="1" stop-color="#c8d7ff" stop-opacity="0"/></radialGradient></defs>' +
        '<circle cx="17" cy="11" r="11" fill="url(#fx-eg)"/><circle cx="17" cy="11" r="5.6" fill="#05070c"/></svg>';
    },
    flyers: function () {
      return '<svg viewBox="0 0 34 22"><path d="M2 18Q16 0 30 10" fill="none" stroke="#9fb4ff" stroke-width=".9" stroke-dasharray="2 2"/><circle cx="30" cy="10" r="1.8" fill="#fff"/>' +
        dots([[8, 5, .6], [24, 18, .7], [15, 16, .5]], '#dfe8ff') + '</svg>';
    },
    meteor: function () {
      return '<svg viewBox="0 0 34 22"><defs><linearGradient id="fx-mt" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c8dcff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient></defs>' +
        '<path d="M3 3L28 17" stroke="url(#fx-mt)" stroke-width="1.4" stroke-linecap="round"/><circle cx="28" cy="17" r="1.2" fill="#fff"/>' + dots([[8, 16, .6], [26, 4, .7]], '#dfe8ff') + '</svg>';
    },
    fireball: function () {
      return '<svg viewBox="0 0 34 22"><defs><linearGradient id="fx-ft" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff3214" stop-opacity="0"/><stop offset=".55" stop-color="#ff6e1e" stop-opacity=".6"/><stop offset="1" stop-color="#ffd78c"/></linearGradient>' +
        '<radialGradient id="fx-fh"><stop offset="0" stop-color="#fff"/><stop offset=".35" stop-color="#fff4c2"/><stop offset=".7" stop-color="#ffb04a"/><stop offset="1" stop-color="#ff7a2a" stop-opacity="0"/></radialGradient></defs>' +
        '<path d="M1 9.6L25 9.2V12.8L1 12.4Z" fill="url(#fx-ft)" transform="rotate(-12 17 11)"/><circle cx="26" cy="8.6" r="6" fill="url(#fx-fh)"/>' +
        '<circle cx="15" cy="12.6" r=".8" fill="#ffd08a"/><circle cx="9" cy="14" r=".6" fill="#ffd08a"/></svg>';
    },
    iss: function () { return ISS_SVG; },
    trailPast: function () {
      return '<svg viewBox="0 0 34 22"><defs><linearGradient id="fx-tp" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#cfe0ff" stop-opacity="0"/><stop offset="1" stop-color="#cfe0ff"/></linearGradient></defs>' +
        '<path d="M2 18Q14 2 28 9" fill="none" stroke="url(#fx-tp)" stroke-width="1.4" stroke-linecap="round"/><circle cx="29" cy="9.6" r="2" fill="#fff"/></svg>';
    },
    trailNext: function () {
      return '<svg viewBox="0 0 34 22"><path d="M8 13Q20 3 32 12" fill="none" stroke="#cfe0ff" stroke-width="1.3" stroke-dasharray="2.2 2.4" opacity=".8"/><circle cx="7" cy="13.5" r="2" fill="#fff"/></svg>';
    },
    rocket: function () {
      // Couchée, le nez à droite, flamme comprise.
      return '<svg viewBox="0 0 130 30"><g transform="translate(118 5) rotate(90)">' +
        svgRocket().replace('<svg ', '<svg x="0" y="0" width="20" height="80" ').replace(/fy-/g, 'fi-rocket-') +
        svgFlame().replace('<svg ', '<svg x="0" y="77" width="20" height="30" ').replace(/fy-/g, 'fi-rocket-') + '</g></svg>';
    }
  };
  M.fxIcon = function (id) {
    if (FX_ICONS[id]) return FX_ICONS[id]();
    return FLY[id] ? FLY[id].svg().replace(/fy-/g, 'fi-' + id + '-') : '';
  };

  /* Télescope Hubble à sa vraie position (Réglages › Agréments visuels › Satellites réels, Matt 01/12). Ses éléments
     d'orbite viennent de CelesTrak (gp.php, n° 20580), relus toutes les 12 heures et gardés dans l'appareil ; la
     position est calculée ici, à chaque image : orbite de Kepler, aplatissement de la Terre (J2), freinage de l'air,
     temps sidéral exact. Contrôlé le 01/12 sur l'ISS contre wheretheiss.at : 20 à 66 km d'écart, moins d'un
     demi-degré sur le globe. Mêmes réglages que la Station : point ou icône, taille, étiquette, trajets. */
  var hst = { el: null, key: '', o: null, loaded: false, at: 0, busy: false, svg: null, past: [], next: [], grid: '', pts: [], fut: [] };
  function hstOn() { return onPref('hubbleReal', true); }
  function hstStyle() { return spinPref('sm.hstStyle', 'icon') === 'dot' ? 'dot' : 'icon'; }
  function hstSize() { var v = parseFloat(spinPref('sm.hstSize', '1')); return v >= 0.5 && v <= 3 ? v : 1; }
  function hstLabel() { return spinPref('sm.hstLabel', '1') === '1'; }
  function hstMin(k, d) { var v = parseInt(spinPref(k, String(d)), 10); return v >= 5 && v <= 94 ? v : d; }
  function hstTrail() { return spinPref('sm.hstTrail', '1') === '1'; }
  function hstNext() { return spinPref('sm.hstNext', '0') === '1'; }
  // Date des éléments : « 2026-12-01T03:31:32.668896 », lue à la main (Safari 12 refuse plus de 3 décimales).
  function orbEpoch(s) {
    var m = /^(\d+)-(\d+)-(\d+)T(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(s || '');
    return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], 0) + parseFloat(m[6]) * 1000 : NaN;
  }
  function orbFrom(g) {
    var D = Math.PI / 180, mu = 398600.4418, J2 = 1.08262668e-3, Re = 6378.137;
    var n = g.MEAN_MOTION * 2 * Math.PI / 86400, a = Math.pow(mu / (n * n), 1 / 3), e = g.ECCENTRICITY, i = g.INCLINATION * D;
    var p = a * (1 - e * e), k = 1.5 * J2 * (Re / p) * (Re / p) * n, c = Math.cos(i), t0 = orbEpoch(g.EPOCH);
    if (!(n > 0) || isNaN(t0)) return null;
    return { t0: t0, n: n, a: a, e: e, i: i, O0: g.RA_OF_ASC_NODE * D, w0: g.ARG_OF_PERICENTER * D, M0: g.MEAN_ANOMALY * D,
      Od: -k * c, wd: k * (2.5 * c * c - 0.5), Md: k * Math.sqrt(1 - e * e) * (1.5 * c * c - 0.5), nd: g.MEAN_MOTION_DOT || 0 };
  }
  function orbAt(o, ms) {
    var dt = (ms - o.t0) / 1000, dd = dt / 86400;
    var M = o.M0 + (o.n + o.Md) * dt + 2 * Math.PI * o.nd * dd * dd, O = o.O0 + o.Od * dt, w = o.w0 + o.wd * dt, E = M;
    for (var j = 0; j < 5; j++) E = E - (E - o.e * Math.sin(E) - M) / (1 - o.e * Math.cos(E));
    var nu = 2 * Math.atan2(Math.sqrt(1 + o.e) * Math.sin(E / 2), Math.sqrt(1 - o.e) * Math.cos(E / 2)), u = w + nu, r = o.a * (1 - o.e * Math.cos(E));
    var cu = Math.cos(u), su = Math.sin(u), cO = Math.cos(O), sO = Math.sin(O), ci = Math.cos(o.i);
    var x = r * (cO * cu - sO * su * ci), y = r * (sO * cu + cO * su * ci), z = r * su * Math.sin(o.i);
    // Temps sidéral exact (la formule courte d'astro.js décale la longitude d'un demi-degré).
    var gm = (280.46061837 + 360.98564736629 * (ms / 86400000 - 10957.5)) * Math.PI / 180;
    var lon = (Math.atan2(y, x) - gm) * 180 / Math.PI, gc = Math.atan2(z, Math.sqrt(x * x + y * y));
    return { lat: Math.atan(Math.tan(gc) / 0.99330562) * 180 / Math.PI, lon: ((lon % 360) + 540) % 360 - 180, alt: r - 6371 };
  }
  function hstLoad() {
    if (!hst.loaded) {
      hst.loaded = true;
      try { var c = JSON.parse(localStorage.getItem('sm.hstElems') || 'null'); if (c && c.g) { hst.o = orbFrom(c.g); hst.at = c.at || 0; } } catch (e) { /* rien */ }
    }
    if (hst.busy || !navigator.onLine || Date.now() - hst.at < 12 * 3600000) return;
    hst.busy = true; hst.at = Date.now();
    fetch('https://celestrak.org/NORAD/elements/gp.php?CATNR=20580&FORMAT=json', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (rows) {
      var g = rows && rows[0], o = g && orbFrom(g);
      if (!o) throw new Error('éléments illisibles');
      hst.o = o; hst.grid = '';
      try { localStorage.setItem('sm.hstElems', JSON.stringify({ g: g, at: Date.now() })); } catch (e) { /* rien */ }
      SM.diag.info('hubble ' + g.EPOCH);
    }).catch(function (e) { SM.diag.warn('hubble: ' + e.message); hst.at = Date.now() - 12 * 3600000 + 10 * 60000; })
      .then(function () { hst.busy = false; });
  }
  function hstPlace(cx, cy) {
    if (!hstOn()) { if (hst.el) hst.el.style.display = 'none'; if (hst.svg) hst.svg.style.display = 'none'; return; }
    hstLoad();
    if (!hst.o) return;
    if (!hst.el || hst.el.parentNode !== st.box) {
      hst.el = document.createElement('div'); hst.el.className = 'giss ghst';
      st.box.appendChild(hst.el);
      hst.key = '';
    }
    var z = hstSize(), icon = hstStyle() === 'icon', ik = hstStyle() + '|' + z + '|' + hstLabel();
    if (hst.key !== ik) {
      hst.key = ik;
      hst.el.innerHTML = (icon ? '<b style="width:' + Math.round(34 * z) + 'px;height:' + Math.round(18 * z) + 'px;margin:' + (-9 * z).toFixed(1) + 'px 0 0 ' + (-17 * z).toFixed(1) + 'px">' + svgHubble().replace(/fy-/g, 'hs-') + '</b>'
        : '<i style="width:' + Math.round(6 * z) + 'px;height:' + Math.round(6 * z) + 'px;margin:' + (-3 * z).toFixed(1) + 'px 0 0 ' + (-3 * z).toFixed(1) + 'px"></i>') +
        (hstLabel() ? '<span style="left:' + Math.round((icon ? 19 : 5) * z + 3) + 'px">Hubble</span>' : '');
    }
    var now = Date.now(), p = orbAt(hst.o, now);
    var q = SM.globe.project(p.lat, p.lon), k = 1 + p.alt / 6371, R = SM.globe.radius();
    var x = q.x * k, y = q.y * k, hidden = q.z < 0 && Math.sqrt(x * x + y * y) < R, disp = hidden ? 'none' : '';
    if (hst.el.style.display !== disp) hst.el.style.display = disp;
    if (!hidden) hst.el.style.webkitTransform = hst.el.style.transform = 'translate3d(' + (cx + x).toFixed(1) + 'px,' + (cy + y).toFixed(1) + 'px,0)';
    hstTrails(cx, cy, p, now);
  }
  // Trajets : un point toutes les 30 s, recalculés quand la grille avance ou qu'une durée change ; la tête suit Hubble.
  function hstTrails(cx, cy, head, now) {
    var showP = hstTrail(), showN = hstNext();
    if (!showP && !showN) { if (hst.svg) hst.svg.style.display = 'none'; return; }
    if (!hst.svg || hst.svg.parentNode !== st.box) {
      hst.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      hst.svg.setAttribute('class', 'gisstrail');
      hst.past = trailPaths(hst.svg, false); hst.next = trailPaths(hst.svg, true);
      st.box.insertBefore(hst.svg, hst.el && hst.el.parentNode === st.box ? hst.el : null);
    }
    hst.svg.style.display = '';
    var g = Math.floor(now / 30000), pm = hstMin('sm.hstTrailMin', 15), fm = hstMin('sm.hstNextMin', 30), gk = g + '|' + pm + '|' + fm;
    if (hst.grid !== gk) {
      hst.grid = gk; hst.pts = []; hst.fut = [];
      for (var t = g * 30000; t >= now - pm * 60000; t -= 30000) hst.pts.push(orbAt(hst.o, t));
      for (t = (g + 1) * 30000; t <= now + fm * 60000; t += 30000) hst.fut.push(orbAt(hst.o, t));
    }
    var h = { lat: head.lat, lon: head.lon, alt: head.alt };
    trailBands(hst.past, showP ? [h].concat(hst.pts) : [h], cx, cy, 0.75);
    trailBands(hst.next, showN ? [h].concat(hst.fut) : [h], cx, cy, 0.6);
  }
  M.hstPrefs = function () {
    return { style: hstStyle(), size: hstSize(), label: hstLabel(), trail: hstTrail(), trailMin: hstMin('sm.hstTrailMin', 15), next: hstNext(), nextMin: hstMin('sm.hstNextMin', 30) };
  };

  /* Constellations (Réglages › Agréments visuels › Constellations, Matt 01/12) : une liste choisie (toutes par défaut),
     et deux façons de l'afficher : Permanent (toute la liste) ou Aléatoire (8 tirées dans la liste, renouvelées toutes
     les 5 min à 24 h). */
  var CONST_EVERY = [5, 10, 15, 30, 60, 120, 240, 480, 720, 1440], CONST_N = 8, cst = { key: null, at: 0 };
  function constMode() { return spinPref('sm.constMode', 'fixed') === 'random' ? 'random' : 'fixed'; }
  function constEvery() { var v = parseInt(spinPref('sm.constEvery', '3'), 10); return v >= 0 && v < CONST_EVERY.length ? v : 3; }
  function constIds() {
    var seen = {}, out = [];
    (SM.SKYDATA ? SM.SKYDATA.lineIds : []).forEach(function (k) { if (!seen[k]) { seen[k] = true; out.push(k); } });
    return out;
  }
  function constChosen() {
    var all = constIds(), v = spinPref('sm.constPick', null);
    return v === null ? all : v.split(',').filter(function (k) { return all.indexOf(k) >= 0; });
  }
  // Nombre affiché à la fois en Aléatoire : de 1 à la taille de la liste moins un (toute la liste, c'est Permanent).
  function constCount(pool) { var v = parseInt(spinPref('sm.constCount', '8'), 10) || 8; return Math.max(1, Math.min(v, pool - 1)); }
  /* À tour de rôle : la liste choisie est mélangée une fois ; chaque renouvellement montre les suivantes, et on ne
     revoit les premières qu'après les avoir toutes montrées (puis nouveau mélange). */
  function constRandom(force) {
    var pool = constChosen(), pk = pool.join(','), n = constCount(pool.length), r = null;
    if (pool.length < 2) return pool;
    try { r = JSON.parse(localStorage.getItem('sm.constRnd') || 'null'); } catch (e) { /* rien */ }
    var stale = !r || !r.order || r.pool !== pk || r.n !== n;
    if (stale || force || Date.now() - r.at > CONST_EVERY[constEvery()] * 60000) {
      if (stale) {
        var order = pool.slice();
        for (var a = order.length - 1; a > 0; a--) { var b = Math.floor(Math.random() * (a + 1)), x = order[a]; order[a] = order[b]; order[b] = x; }
        r = { pool: pk, n: n, order: order, pos: 0 };
      }
      var ids = [];
      for (var k = 0; k < n; k++) ids.push(r.order[(r.pos + k) % r.order.length]);
      r.pos = (r.pos + n) % r.order.length; r.ids = ids; r.at = Date.now();   // la suite reprend juste après
      try { localStorage.setItem('sm.constRnd', JSON.stringify(r)); } catch (e) { /* rien */ }
    }
    return r.ids;
  }
  M.setConstCount = function (v) {
    try { localStorage.setItem('sm.constCount', String(v)); } catch (e) { /* rien */ }
    constApply(true);
  };
  function constSelection() { return constMode() === 'random' ? constRandom(false) : constChosen(); }
  // Appelé par skyDraw : au plus une fois par seconde, et seulement si l'affichage a changé.
  function constApply(force) {
    if (!SM.starsky || !SM.starsky.setConstellations || (!force && Date.now() - cst.at < 1000)) return;
    cst.at = Date.now();
    var sel = constSelection(), key = sel.join(',');
    if (force || cst.key !== key) { cst.key = key; SM.starsky.setConstellations(sel); }
  }
  function constSave(list) {
    try { localStorage.setItem('sm.constPick', list.join(',')); } catch (e) { /* rien */ }
    constApply(true);
    if (st.root && st.view === 'globe') placeOnGlobe(true);
  }
  M.constPrefs = function () {
    var N = SM.starsky && SM.starsky.NAMES || {}, fr = SM.i18n.lang === 'fr';
    var ids = constIds().sort(function (a, b) { var x = N[a] ? N[a][fr ? 0 : 1] : a, y = N[b] ? N[b][fr ? 0 : 1] : b; return x.localeCompare(y, fr ? 'fr' : 'en'); });
    var ch = constChosen();
    return { mode: constMode(), every: constEvery(), everyMin: CONST_EVERY[constEvery()], chosen: ch, count: constCount(ch.length), ids: ids,
      names: ids.map(function (k) { return N[k] ? N[k][fr ? 0 : 1] : k; }) };
  };
  M.setConstMode = function (m) {
    try { localStorage.setItem('sm.constMode', m); } catch (e) { /* rien */ }
    if (m === 'random') constRandom(true);
    constApply(true);
    if (st.root && st.view === 'globe') placeOnGlobe(true);
  };
  M.setConstAll = function (on) { constSave(on ? constIds() : []); };
  M.toggleConst = function (id) {
    var sel = constChosen(), i = sel.indexOf(id);
    if (i >= 0) sel.splice(i, 1); else sel.push(id);
    constSave(sel);
  };
  M.setConstEvery = function (i) {
    try { localStorage.setItem('sm.constEvery', String(i)); } catch (e) { /* rien */ }
    constApply(true);
  };
  /* Simulation du ciel (Matt, 01/12) : ▶ ajoute un élément (comète, ovni, éclipse totale…) à la simulation, ■ l'en
     retire. Les éléments ajoutés passent l'un après l'autre, en boucle, sans attendre leur fréquence ; les réglages
     peuvent rester ouverts ou être fermés pour voir le globe. Tant qu'elle tourne, un bouton « ■ Arrêter la
     simulation » reste en bas de l'écran. Rien n'est enregistré : un rechargement l'arrête aussi. L'éclipse de
     simulation dure 20 s, le Soleil placé dans le coin libre en haut à droite du globe, la Lune venant de la gauche. */
  var sim = { set: [], t: 0, i: 0, btn: null };
  var DEMO_IDS = ['comet', 'meteor', 'fireball', 'ufo', 'sputnik', 'rocket', 'voyager', 'eclipse:T'];
  function demoReady() { return !!st.root && st.view === 'globe' && SM.globe.active(); }
  function demoRun(id) {
    if (!demoReady()) return 0;
    var kind = id.split(':')[0];
    if (kind === 'eclipse') return eclipseDemo(id.split(':')[1] || 'T');
    if (SM.app.settings.motion === 'off') { SM.app.toast(SM.i18n.t().demoMotionOff); return 0; }
    // Ce qui passe déjà s'efface : l'élément part tout de suite.
    [comet.el, fly.el].forEach(function (el) { if (el && el.parentNode) el.parentNode.removeChild(el); });
    comet.el = null; fly.el = null;
    if (kind === 'comet') { return cometPass(true) || 0; }
    flyPass(kind);
    return { meteor: 1500, fireball: 4000, rocket: 6000, ufo: 9000, sputnik: 11000, voyager: 14000 }[kind] || 8000;
  }
  function eclipseDemo(type) {
    var c = st.spC || [st.w / 2, st.h / 2], R = SM.globe.radius(), vx = st.w - c[0], vy = -c[1], cd = Math.sqrt(vx * vx + vy * vy) || 1;
    var d = Math.max(R * 1.45, (R * 1.32 + cd * 0.82) / 2), mag = { A: 0.93, T: 1.05, P: 0.6 }[type] || 1.05;
    // Départ juste à l'intérieur de la fenêtre : au bord exact, le premier dessin (même milliseconde) la croyait finie.
    eclTest = { T: simNow() + 9700, W: 10000, type: type, mag: mag, u: [0.97, 0.24], place: [vx / cd * d, vy / cd * d] };
    placeOnGlobe(true);
    return 21000;
  }
  function simStep() {
    simCancel(sim.t); sim.t = 0;
    if (!sim.set.length) return;
    var id = sim.set[sim.i % sim.set.length];
    sim.i++;
    // Globe pas encore prêt (il vient de s'ouvrir) : on réessaie un peu plus tard, sans sauter l'élément.
    var ms = demoReady() ? demoRun(id) : 0;
    if (!ms) sim.i--;
    sim.t = simLater(simStep, ms ? ms + 1500 : 800);
  }
  function simButton() {
    var tt = SM.i18n.t();
    if (!sim.set.length) { if (sim.btn && sim.btn.parentNode) sim.btn.parentNode.removeChild(sim.btn); sim.btn = null; return; }
    if (!sim.btn) {
      sim.btn = document.createElement('button');
      sim.btn.className = 'simstop';
      sim.btn.onclick = function () { M.simStop(); };
      document.body.appendChild(sim.btn);
    }
    sim.btn.textContent = '■ ' + tt.simStop + ' · ' + sim.set.length;
  }
  function simChanged() {
    simButton();
    if (SM.settings && SM.settings.refresh) SM.settings.refresh();
  }
  M.simHas = function (id) { return sim.set.indexOf(id) >= 0; };
  M.simOn = function () { return sim.set.length > 0; };
  M.simToggle = function (id) {
    var k = sim.set.indexOf(id);
    if (k >= 0) sim.set.splice(k, 1);
    else {
      sim.set.push(id);
      // Le nouvel élément passe tout de suite, puis la boucle reprend.
      sim.i = sim.set.length - 1;
      simCancel(sim.t); sim.t = simLater(simStep, demoReady() ? 300 : 1500);
    }
    if (!sim.set.length) { simCancel(sim.t); sim.t = 0; }
    simChanged();
  };
  // Tout défiler : tous les éléments allumés.
  M.simAll = function () {
    sim.set = DEMO_IDS.filter(function (k) { return onPref(k.split(':')[0], true); });
    sim.i = 0;
    simCancel(sim.t); sim.t = simLater(simStep, demoReady() ? 300 : 1500);
    simChanged();
  };
  M.simStop = function () {
    sim.set = []; simCancel(sim.t); sim.t = 0;
    if (eclTest && eclTest.place) { eclTest = null; placeOnGlobe(true); }
    simChanged();
  };
  M.constNext = function () { constRandom(true); constApply(true); };

  M.fxPrefs = function () {
    var on = {}, sp = {};
    ['twinkle', 'eclipse', 'hubbleReal'].concat(METEOR_IDS, FLY_IDS).forEach(function (k) { on[k] = onPref(k, true); });
    ['twinkle'].concat(METEOR_IDS, FLY_IDS).forEach(function (k) { sp[k] = speedPref(k); });
    var sz = {};
    FLY_IDS.forEach(function (k) { sz[k] = sizePref(k); });
    return { freq: flyFreq(), on: on, speed: sp, size: sz, ids: FLY_IDS, meteors: METEOR_IDS };
  };
  M.setFx = function (id, on) {
    try { localStorage.setItem('sm.on.' + id, on ? '1' : '0'); } catch (e) { /* rien */ }
    if (st.root && st.view === 'globe') placeOnGlobe(true);
  };

  function gclockPlace() { var tc = tour.t && tour.id; if (tc) return tc; var v = spinPref('sm.globeClock', ''); return v && SM.app.places.some(function (p) { return p.id === v; }) ? v : ''; }
  function gclockPos() { var v = spinPref('sm.globeClockPos', 'br'); return /^(tl|tr|bl|br)$/.test(v) ? v : 'br'; }
  function osclockOn() { return spinPref('sm.osClock', '') === '1'; }
  M.realSkyOn = realSky;
  M.milkyWayOn = milkyWay;
  M.auroraOn = function () { return auroraOn(); };
  M.issOn = function () { return issOn(); };
  M.skyPrefs = function () { return { motion: starMotion(), mwA: mwOpacity(), issStyle: issStyle(), issSize: issSize(), issLabel: issLabel(), issTrail: issTrail(), issTrailMin: issTrailMin(), issNext: issNext(), issNextMin: issNextMin() }; };
  M.constNames = function () { return { mode: cnMode(), hover: cnHover() }; };
  M.setSkyValue = function (key, v) {
    try { localStorage.setItem(key, String(v)); } catch (e) { /* rien */ }
    if (key === 'sm.constNames' || key === 'sm.constHover') { cn.shown = {}; cn.hover = ''; cnRender(); }
    if (st.root && st.view === 'globe') placeOnGlobe(true);
  };
  M.constLinesOn = function () { return spinPref('sm.constLines', '') === '1'; };
  M.setSkyPref = function (key, on) {
    try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) { /* rien */ }
    if (!st.root || st.view !== 'globe') return;
    if (key === 'sm.realSky') { drawSpace(); st.spKey = ''; }
    if (key === 'sm.aurora') { aurora.at = 0; SM.globe.setAurora(aurora.kp || 0, on && aurora.kp !== null); }
    placeOnGlobe(true);
  };
  M.osClockOn = function () { return osclockOn(); };
  /* Aperçu de l'économiseur (Réglages › Général) : la page se comporte comme dans l'économiseur, et l'heure que macOS
     y pose est simulée en haut de l'écran pour voir la place qu'elle prend. Pour cette ouverture de l'app seulement :
     rien n'est enregistré, un rechargement l'éteint. */
  var saverPreview = false, demo = { el: null, t: 0 };
  function saverMode() { return !!window.__websaver || saverPreview; }
  M.saverPreview = function () { return saverPreview; };
  M.setSaverPreview = function (on) {
    saverPreview = !!on;
    if (st.root) M.resize(true);
    else osDemo(0);
  };
  function osDemoFill() {
    if (!demo.el) return;
    var d = new Date(), w = { h: d.getHours(), mi: d.getMinutes() };
    demo.el.innerHTML = '<span class="osd-date">' + U.esc(d.toLocaleDateString(I.lang === 'fr' ? 'fr-FR' : 'en-GB', { weekday: 'long', day: 'numeric', month: 'long' })) + '</span>' +
      '<span class="osd-time">' + I.hm(w) + '</span>';
  }
  function osDemo(reserve) {
    var show = saverPreview && reserve > 0;
    if (!show) {
      clearInterval(demo.t); demo.t = 0;
      if (demo.el && demo.el.parentNode) demo.el.parentNode.removeChild(demo.el);
      demo.el = null;
      return;
    }
    if (!demo.el) {
      demo.el = document.createElement('div');
      demo.el.className = 'osdemo';
      // Dans #app, juste avant le voile : au-dessus de la carte et de l'en-tête (comme la vraie heure de macOS), sous le voile et les feuilles (Matt, 30/11 :
      // l'heure passait par-dessus la feuille Réglages).
      var ui = document.getElementById('ui'), veil = document.getElementById('veil');
      if (veil && veil.parentNode) veil.parentNode.insertBefore(demo.el, veil); else (ui || document.body).appendChild(demo.el);
      demo.t = setInterval(osDemoFill, 15000);
    }
    demo.el.style.height = reserve + 'px';
    osDemoFill();
  }
  M.setOsClock = function (on) {
    try { localStorage.setItem('sm.osClock', on ? '1' : ''); } catch (err) { /* rien */ }
    if (st.root) M.resize(true);
  };
  function gclockHTML() {
    var tt = I.t(), cur = spinPref('sm.globeClock', ''), pos = gclockPos();
    if (!SM.app.places.some(function (p) { return p.id === cur; })) cur = '';
    var opts = '<option value="">' + U.esc(tt.gclockNone) + '</option>' + SM.app.ordered('map').map(function (p) {
      return '<option value="' + U.esc(p.id) + '"' + (p.id === cur ? ' selected' : '') + '>' + U.esc(I.place(p).name) + '</option>';
    }).join('');
    var arrows = { tl: '↖', tr: '↗', bl: '↙', br: '↘' };
    return '<div class="seg mgclock"><select class="gcsel" aria-label="' + U.esc(tt.gclock) + '">' + opts + '</select>' +
      ['tl', 'tr', 'bl', 'br'].map(function (k) {
        // Flèches de position masquées quand aucune horloge n'est choisie (Matt, 30/11).
        return '<button data-gcpos="' + k + '"' + (k === pos ? ' class="on"' : '') + (cur ? '' : ' style="display:none"') + ' aria-label="' + U.esc(tt.gclockPos[k]) + '">' + arrows[k] + '</button>';
      }).join('') + '</div>';
  }
  M.gclockHTML = gclockHTML;
  function gclockFill() {
    var box = st.box && U.$('.gclock', st.box);
    if (!box) return;
    var id = gclockPlace(), ci = id && st.infos ? st.infos.filter(function (x) { return x.p.id === id; })[0] : null;
    box.className = 'gclock pos-' + gclockPos() + (ci ? ' on' : '');
    box.innerHTML = ci ? cardHTML(ci, true) : '';
    if (ci) { var nowS = Math.floor(SM.app.nowMs() / 1000); tickCard(U.$('.mcard', box), ci, I.wall(nowS, ci.tz, ci.w ? ci.w.offset : 0), SM.app.nowMs(), nowS, true); }
  }
  function tickCard(card, ci, wl, ms, nowS, full) {
    var sec = wl.s, mn = wl.mi + sec / 60, hr = (wl.h % 12) + mn / 60;
    var hs = U.$$('line.hh, line.mh, line.sh', card);
    if (hs.length === 3) {
      hs[0].setAttribute('transform', 'rotate(' + (hr * 30).toFixed(2) + ' 50 50)');
      hs[1].setAttribute('transform', 'rotate(' + (mn * 6).toFixed(2) + ' 50 50)');
      hs[2].setAttribute('transform', 'rotate(' + (sec * 6) + ' 50 50)');
    }
    if (!full) return;
    var tEl = U.$('.mctime', card), dEl = U.$('.mcday', card), now = U.$('.dbar2 .now', card);
    if (tEl) tEl.textContent = I.hm(wl);
    if (dEl) dEl.textContent = dayLabel(ci.p, nowS) + ', ' + offsetLabel(cityOffsetMin(ci.p, nowS) - (-new Date(ms).getTimezoneOffset()));
    if (now) now.style.left = ((wl.h * 60 + wl.mi) / 1440 * 100).toFixed(2) + '%';
  }
  document.addEventListener('change', function (e) {
    if (!e.target.classList || !e.target.classList.contains('gcsel')) return;
    try { localStorage.setItem('sm.globeClock', e.target.value); } catch (err) { /* rien */ }
    var show = e.target.value ? '' : 'none';
    U.$$('[data-gcpos]').forEach(function (x) { x.style.display = show; });
    gclockFill(); M.tick(true);
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-gcpos]');
    if (!b) return;
    try { localStorage.setItem('sm.globeClockPos', b.getAttribute('data-gcpos')); } catch (err) { /* rien */ }
    U.$$('[data-gcpos]').forEach(function (x) { x.className = x === b ? 'on' : ''; });
    gclockFill();
    e.stopPropagation();
  }, true);

  M.active = function () { return !!(st.root && document.body.contains(st.root)); };
  M.leave = function () { SM.globe.detach(); if (SM.starsky) SM.starsky.detach(); freeLayers(); free(st.cv); free(st.gback); st.gback = st.gsun = st.gmoon = st.gmshade = null; st.root = null; st.infos = null; st.cv = st.ctx = null; st.w = st.h = 0; };

  /* Lecture / pause de la rotation du globe, comme sur la carte de Travel Hub : deux boutons en pastille en bas à
     gauche du globe, et la vitesse (0,5× à 2×) qui se déplie au survol de la souris. Choix retenus d'une fois à l'autre. */
  function spinPref(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } }
  function spinOn() { return spinPref('sm.globeSpin', '1') === '1'; }
  function spinSpeed() { var v = parseFloat(spinPref('sm.globeSpeed', '1')) || 1; return U.clamp(Math.round(v * 2) / 2, 0.5, 2); }
  function applySpin() {
    var motion = SM.app.settings.motion, base = motion === 'off' ? 0 : (motion === 'reduced' ? 0.6 : 2);
    SM.globe.spin = spinOn() ? base * spinSpeed() : 0;
    pzSet(!spinOn());
  }
  /* Un seul bouton (Matt, 01/12 : les deux pastilles lecture et pause étaient « nulles ») : il montre ce qu'il fait,
     pause pendant la rotation, lecture pendant la pause, et bascule à chaque appui. */
  function spinBtn(on, tt) {
    return '<button data-gspin="' + (on ? '0' : '1') + '" aria-label="' + U.esc(on ? tt.rotPause : tt.rotPlay) + '">' + IC.ui(on ? 'pause' : 'play') + '</button>';
  }
  function spinHTML() {
    var on = spinOn(), sp = spinSpeed(), tt = I.t();
    return '<div class="gctl">' + spinBtn(on, tt) +
      '<span class="gspeed"><i></i>' + [0.5, 1, 1.5, 2].map(function (v) {
        return '<button data-gspeed="' + v + '"' + (v === sp ? ' class="on"' : '') + '>' + String(v).replace('.', I.lang === 'fr' ? ',' : '.') + '×</button>';
      }).join('') + '</span></div>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-gspin], [data-gspeed]');
    if (!b) return;
    try {
      if (b.hasAttribute('data-gspin')) localStorage.setItem('sm.globeSpin', b.getAttribute('data-gspin'));
      else localStorage.setItem('sm.globeSpeed', b.getAttribute('data-gspeed'));
    } catch (err) { /* rien */ }
    applySpin();
    var on = spinOn(), sp = String(spinSpeed());
    U.$$('[data-gspin]').forEach(function (x) { x.outerHTML = spinBtn(on, I.t()); });
    U.$$('[data-gspeed]').forEach(function (x) { x.className = x.getAttribute('data-gspeed') === sp ? 'on' : ''; });
    e.stopPropagation();
  }, true);

  /* ---------- points des lieux : couleur et clignotement (réglages de la carte et du globe) ---------- */
  var DOT_COLORS = ['temp', '#ffffff', '#ffd23f', '#ff8a3d', '#ff4d6d', '#c77dff', '#4dd2ff', '#5cf28c'];
  function dotColor() { var v = spinPref('sm.dotColor', 'temp'); return DOT_COLORS.indexOf(v) >= 0 ? v : 'temp'; }
  function dotBlink() { return spinPref('sm.dotBlink', '1') === '1'; }
  // Halo : la lueur orangée autour des lieux où il fait nuit.
  function dotHalo() { return spinPref('sm.dotHalo', '1') === '1'; }
  function dotsHTML(part) {
    var tt = I.t(), cur = dotColor(), on = dotBlink(), halo = dotHalo();
    var look = '<button data-dblink="' + (on ? '0' : '1') + '"' + (on ? ' class="on"' : '') + '>' + tt.dotBlink + '</button>' +
      '<button data-dhalo="' + (halo ? '0' : '1') + '"' + (halo ? ' class="on"' : '') + '>' + tt.dotHalo + '</button>' +
      '<button data-dpulse="' + (pulseOn() ? '0' : '1') + '"' + (pulseOn() ? ' class="on"' : '') + '>' + tt.dotPulse + '</button>';
    if (part === 'look') return '<div class="seg mdots">' + look + '</div>';
    return '<div class="seg mdots">' + (part === 'color' ? '' : look) +
      '<span class="dsw">' + DOT_COLORS.map(function (c) {
        // « border-box » : le dégradé couvre aussi la bordure. Sinon il se répète sous elle, et la pastille montre un carré dans un cercle.
        var bg = c === 'temp' ? 'linear-gradient(135deg,#4dd2ff,#5cf28c 35%,#ffd23f 65%,#ff4d6d) border-box' : c;
        return '<button data-dcolor="' + c + '"' + (c === cur ? ' class="on"' : '') + ' aria-label="' + U.esc(c === 'temp' ? tt.dotTemp : c) + '" style="background:' + bg + '"></button>';
      }).join('') + '</span></div>';
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-dcolor], [data-dblink], [data-dhalo], [data-dpulse]');
    // Sans carte à l'écran aussi (Réglages ouverts depuis une ville) : avant, ces boutons ne faisaient alors rien.
    if (!b) return;
    if (b.hasAttribute('data-dpulse')) {
      var pl = b.getAttribute('data-dpulse') === '1';
      M.setPulse(pl);
      U.$$('[data-dpulse]').forEach(function (x) { x.setAttribute('data-dpulse', pl ? '0' : '1'); x.className = pl ? 'on' : ''; x.setAttribute('aria-pressed', pl ? 'true' : 'false'); });
      e.stopPropagation();
      return;
    }
    try {
      if (b.hasAttribute('data-dcolor')) localStorage.setItem('sm.dotColor', b.getAttribute('data-dcolor'));
      else if (b.hasAttribute('data-dhalo')) localStorage.setItem('sm.dotHalo', b.getAttribute('data-dhalo'));
      else localStorage.setItem('sm.dotBlink', b.getAttribute('data-dblink'));
    } catch (err) { /* rien */ }
    var on = dotBlink(), cur = dotColor();
    var halo = dotHalo();
    if (st.root) st.root.className = st.root.className.replace(' noblink', '').replace(' nohalo', '') + (on ? '' : ' noblink') + (halo ? '' : ' nohalo');
    U.$$('[data-dhalo]').forEach(function (x) { x.setAttribute('data-dhalo', halo ? '0' : '1'); x.className = halo ? 'on' : ''; });
    U.$$('[data-dblink]').forEach(function (x) { x.setAttribute('data-dblink', on ? '0' : '1'); x.className = on ? 'on' : ''; });
    U.$$('[data-dcolor]').forEach(function (x) { x.className = x.getAttribute('data-dcolor') === cur ? 'on' : ''; });
    U.$$('[data-dhalo], [data-dblink], [data-dcolor]').forEach(function (x) { x.setAttribute('aria-pressed', x.className === 'on' ? 'true' : 'false'); });
    // Couleur des points : les marqueurs sont redessinés avec la nouvelle couleur.
    if (b.hasAttribute('data-dcolor') && st.root) M.refresh();
    refreshDotPreview();
    e.stopPropagation();
  }, true);

  /* Points des lieux proportionnels à la carte : 1,2 % de sa largeur (12 points sur l'iPad), entre 6 et 14 points,
     multipliés par le réglage « Taille des points » (Réglages, de ×0,4 à ×3). Ce réglage est propre à l'appareil :
     il est rangé à part (sm.dotScale) et ne part pas dans la sauvegarde. L'anneau qui clignote et le halo de nuit
     suivent le même facteur. */
  var DOT_MIN = 0.5, DOT_MAX = 3;   // mêmes bornes que toutes les tailles des Réglages (audit du 03/12)
  function dotScale() { var v = parseFloat(spinPref('sm.dotScale', '1')); return v > 0 ? U.clamp(v, DOT_MIN, DOT_MAX) : 1; }
  function dotSize() {
    if (!st.box || !st.w) return;
    var k = dotScale();
    k *= st.view === 'globe' ? (st.gk || 1) : 1;
    st.box.style.setProperty('--dot', Math.max(3, Math.round(U.clamp(st.w * 0.0121, 6, 14) * k)) + 'px');
    st.box.style.setProperty('--dotk', String(k));
    st.box.style.setProperty('--lblkmap', String(labelSize('map')));
  }
  /* Taille des étiquettes (Matt, 01/12), deux réglages séparés, de ×0,6 à ×2 : tout le contenu d'une étiquette
     (icône, textes, marges, coins) grandit ou rétrécit d'un bloc. Carte : la taille de police de l'étiquette
     (--lblkmap, CSS en em), le placement automatique est refait à la nouvelle taille. Globe : le facteur d'échelle
     des étiquettes (gkLab), qui s'ajoute à celui de l'économiseur (st.gk) ; les écarts réglés à la main suivent. Comme
     la taille des points, propre à l'appareil : hors de la sauvegarde, mais dans les modèles d'économiseur. */
  var LBL_MIN = 0.5, LBL_MAX = 3;   // mêmes bornes que toutes les tailles des Réglages (audit du 03/12)
  function labelSize(v) {
    var x = parseFloat(spinPref(v === 'globe' ? 'sm.labelSizeGlobe' : 'sm.labelSizeMap', '1'));
    return x > 0 ? U.clamp(x, LBL_MIN, LBL_MAX) : 1;
  }
  function gkLab() { return (st.gk || 1) * labelSize('globe'); }
  M.labelSize = labelSize;
  M.setLabelSize = function (v, k) {
    try { localStorage.setItem(v === 'globe' ? 'sm.labelSizeGlobe' : 'sm.labelSizeMap', String(U.clamp(Math.round(k * 100) / 100, LBL_MIN, LBL_MAX))); } catch (e) { /* rien */ }
    if (!st.root || !st.w) return;
    dotSize();
    if (st.view === 'globe') placeOnGlobe(true); else layoutLabels();
  };
  // Clignotement, halo et couleur des points : affichés dans les Réglages, à côté de la taille (demande de Matt, 26/11).
  M.dotsHTML = dotsHTML;
  M.dotScale = dotScale;
  /* Vitesse de rotation du globe : une seule échelle, celle de la pastille du globe (×0,5, ×1, ×1,5, ×2), dans les
     Réglages comme sur le globe (sm.globeSpeed ; audit du 03/12 : le curseur allait de ×0,25 à ×3 et la pastille ne
     montrait alors aucun choix). Une ancienne valeur hors palier est ramenée au plus proche. */
  M.spinSpeed = function () { return spinSpeed(); };
  M.setSpinSpeed = function (v) {
    v = U.clamp(Math.round(v * 2) / 2, 0.5, 2);
    try { localStorage.setItem('sm.globeSpeed', String(v)); } catch (e) { /* rien */ }
    if (SM.globe) applySpin();
    U.$$('[data-gspeed]').forEach(function (x) { x.className = parseFloat(x.getAttribute('data-gspeed')) === v ? 'on' : ''; });
  };
  M.setDotScale = function (k) {
    try { localStorage.setItem('sm.dotScale', String(U.clamp(k, DOT_MIN, DOT_MAX))); } catch (e) { /* rien */ }
    dotSize();
    refreshDotPreview();
  };

  /* Aperçu des points dans les Réglages (Matt, 30/11) : le vrai point de la ville favorite (lieu de démarrage), avec sa
     vraie étiquette, dessiné par le même code que la carte (markerHTML) et avec les mêmes réglages : taille, couleur,
     clignotement, halo de nuit, pulsation. Refait à chaque changement de l'un d'eux. Taille de base : celle d'un
     point sur l'iPad (12 points), multipliée par le réglage. */
  function dotPreviewHTML() {
    var places = SM.app.places, fav = SM.store.startPlace(), p = null;
    places.forEach(function (q) { if (q.id === fav) p = q; });
    p = p || places[0];
    if (!p) return '';
    var ms = SM.app.nowMs(), ci = cityInfo(p, ms), k = dotScale();
    var cls = 'dprev' + (dotBlink() ? '' : ' noblink') + (dotHalo() ? '' : ' nohalo') + (pulseOn() ? ' pulse' : '');
    var html = markerHTML(ci, 0).replace('<small class="mktime"></small>', '<small class="mktime">' + I.hm(ci.wl) + '</small>');
    return '<div class="' + cls + '" style="--dot:' + Math.max(3, Math.round(12 * k)) + 'px;--dotk:' + k + '">' + html + '</div>';
  }
  function refreshDotPreview() {
    var box = U.$$('.dprevbox');
    if (!box.length) return;
    var h = dotPreviewHTML();
    box.forEach(function (b) { b.innerHTML = h; });
  }
  M.dotPreviewHTML = dotPreviewHTML;

  /* Page de la carte et du globe, plein écran ou non : un appui sur un endroit vide (carte, en-tête entre les boutons,
     marges ; ni lieu, ni étiquette, ni bouton, ni carte de ville) masque tous les contrôles, l'appui suivant les remontre. Un glissement (rotation du globe) ne compte pas. Quitter la carte
     les remontre (appClass réécrit les classes de #app). */
  var tapXY = null;
  function tapStart(e) { var t = e.touches ? e.touches[0] : e; tapXY = t ? [t.clientX, t.clientY] : null; }
  document.addEventListener('touchstart', tapStart, true);
  document.addEventListener('mousedown', tapStart, true);
  document.addEventListener('click', function (e) {
    var app = document.getElementById('app'), t = e.target;
    // Toutes les vues (ville, mosaïque, carte), n'importe où, sauf sur ce qui fait déjà quelque chose (bouton, lieu,
    // étiquette, carte de ville, bloc qui ouvre une feuille, heure par heure, jours, mode édition, feuille ouverte).
    if (!app || !t.closest || /\bopen\b/.test((document.getElementById('sheet') || {}).className || '') || (SM.ui && SM.ui.editing)) return;
    if (t.closest('button, a, input, select, textarea, label, [data-act], [data-place], [data-sheet], [data-hview], [data-edit], [data-add], [data-remove], ' +
      '.mk, .mkg, .mkl, .gctl, #hbar, .sheet, #dots i, .drow, .retry, .status, .hscroll, .tminus, .tslot, .lcard, .mcard')) return;
    if (tapXY && Math.abs(e.clientX - tapXY[0]) + Math.abs(e.clientY - tapXY[1]) > 10) return;
    if (M.labelDragging()) return;
    var off = app.className.indexOf(' nochrome') >= 0;
    app.className = off ? app.className.replace(' nochrome', '') : app.className.replace(' nobar', '') + ' nochrome' + (navigator.standalone ? '' : ' nobar');
    // Paysage : la carte reprend ou rend la hauteur de l'en-tête.
    M.resize();
  });

  M.labelDragging = function () { return !!(drag && drag.moved) || Date.now() - draggedAt < 400; };
  SM.map = M;
})();
