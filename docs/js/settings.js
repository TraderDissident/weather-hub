/* Écrans Réglages et Diagnostic (avec la démonstration du ciel). */
(function () {
  var U = SM.U, I = SM.i18n;
  function t() { return I.t(); }

  function seg(key, options, value) {
    return '<div class="seg" data-key="' + key + '">' + options.map(function (o) {
      return '<button data-v="' + U.esc(String(o[0])) + '"' + (String(o[0]) === String(value) ? ' class="on"' : '') + '>' + U.esc(o[1]) + '</button>';
    }).join('') + '</div>';
  }
  function field(label, html, icon) {
    return '<div class="field"><label>' + U.esc(label) + (icon ? (icon.charAt(0) === '<' && icon.indexOf('class="ficon') > 0 ? icon : '<span class="ficon" aria-hidden="true">' + icon + '</span>') : '') + '</label>' + html + '</div>';
  }
  /* Image d'un objet à taille réglable : elle suit le curseur de taille (Matt, 01/12). key : repère pour la mise à jour en direct. */
  function icz(key, svg, z) { return '<span class="ficon" aria-hidden="true" data-ficon="' + key + '" style="' + iczStyle(z) + '">' + svg + '</span>'; }
  function iczStyle(z) { return 'width:' + (2.6 * z).toFixed(2) + 'rem;height:' + (1.6 * z).toFixed(2) + 'rem'; }
  function iczSet(key, z) { var e = document.querySelector('[data-ficon="' + key + '"]'); if (e) e.setAttribute('style', iczStyle(z)); }
  function ic(id) { return SM.map && SM.map.fxIcon ? SM.map.fxIcon(id) : ''; }

  /* Champ d'heure de Travel Hub (TimePickerField) : un bouton avec une horloge, qui ouvre deux colonnes,
     heures puis minutes, avec « Maintenant ». Choisir l'heure garde les minutes ; choisir les minutes referme. */
  var CLOCK = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
  function timeField(key, value) {
    return '<div class="tp"><button type="button" class="tpbtn" data-tp="' + key + '">' + CLOCK + '<span>' + U.hhmm(value) + '</span></button></div>';
  }
  function timePop(key) {
    var tt = t(), v = U.hhmm(SM.app.settings[key]), h = v.slice(0, 2), m = v.slice(3);
    function col(kind, label, items, sel) {
      return '<div class="tpcol"><p>' + U.esc(label) + '</p><div class="tplist" data-kind="' + kind + '">' + items.map(function (x) {
        return '<button type="button" data-' + kind + '="' + x + '"' + (x === sel ? ' class="on"' : '') + '>' + x + '</button>';
      }).join('') + '</div></div>';
    }
    var hours = [], mins = [];
    for (var i = 0; i < 24; i++) hours.push(U.pad(i));
    for (var j = 0; j < 60; j++) mins.push(U.pad(j));
    // 00 aux deux bouts des minutes, comme dans Travel Hub : après 59, l'heure revient.
    mins.push('00');
    return '<div class="tppop" data-for="' + key + '"><div class="tpcols">' + col('h', tt.tpHours, hours, h) + col('m', tt.tpMinutes, mins, m) + '</div>' +
      '<div class="tpfoot"><button type="button" data-tpnow="1">' + U.esc(tt.tpNow) + '</button></div></div>';
  }

  /* Réglages rangés par sujet, un onglet par sujet (Matt, 30/11 : « transforme les réglages en onglets aussi, pas en
     rubriques d'un même long réglage ; si pas assez de place, onglets scrollables »). Depuis l'audit du 03/12 :
       Général (langue, animations, défilement, confort · Horloges · Nuit · Économiseur sur le Mac seulement)
       · Carte et globe (Carte : style et cartes du bas, aussi dans le panneau de la carte · Globe · Étiquettes
         · Points des villes) · Ciel (le réel : ciel étoilé, Soleil et Lune, Station spatiale, Hubble) · Passages
         (au hasard : comètes et étoiles filantes, objets volants, démonstration) · Application (sauvegarde, version,
         diagnostic).
     L'onglet choisi est gardé tant que l'app reste ouverte. */
  var STABS = ['general', 'globe', 'sky', 'pass', 'app'], stab = 'general', tabsScroll = 0;
  function tabsBar() {
    var tt = t(), names = { general: tt.grpGeneral, globe: tt.grpMapGlobe, sky: tt.grpSkyTab, pass: tt.grpPassTab, app: tt.grpApp };
    return '<div class="tabs stabs" role="tablist">' + STABS.map(function (k) {
      return '<button role="tab" data-stab="' + k + '"' + (k === stab ? ' class="on" aria-selected="true"' : '') + '>' + U.esc(names[k]) + '</button>';
    }).join('') + '</div>';
  }
  function yesNo(attr, on) {
    var tt = t();
    return '<div class="seg"><button ' + attr + '="1"' + (on ? ' class="on"' : '') + '>' + U.esc(tt.yes) + '</button><button ' + attr + '="0"' + (!on ? ' class="on"' : '') + '>' + U.esc(tt.no) + '</button></div>';
  }
  /* Audit des Réglages (Matt, 03/12 : « corrige tout »). Règles communes à tous les onglets :
     - chaque curseur a un nom et montre sa valeur (rng) ; mêmes plages partout : tailles de ×0,5 à ×3, vitesses des
       agréments de ×0,25 à ×3, rotation du globe aux paliers de sa pastille (×0,5 à ×2) ;
     - ce qui dépend d'un réglage éteint reste à sa place, grisé (dim), au lieu de disparaître : la page ne change
       plus de longueur sous le doigt ;
     - les interrupteurs indépendants (Halo, étiquette « ISS », Au survol…) ont une case à cocher, les choix
       exclusifs n'en ont pas (CSS) ;
     - les réglages propres à l'appareil portent la mention « cet appareil » (fieldDev) ;
     - ce qui ne sert que sur le Mac (économiseur, survol à la souris) n'apparaît que là où il sert. */
  var EV = [5, 10, 15, 30, 60, 120, 240, 480, 720, 1440];
  function everyText(m) { return m < 60 ? m + ' min' : (m / 60) + ' h'; }
  function fmtVal(kind, v) {
    v = parseFloat(v);
    // Même écriture que la pastille du globe : 1,5×.
    if (kind === 'x') return String(Math.round(v * 100) / 100).replace('.', I.lang === 'fr' ? ',' : '.') + '×';
    if (kind === 'pct') return Math.round(v * 100) + ' %';
    if (kind === 'min') return Math.round(v) + ' min';
    if (kind === 'every') return everyText(EV[Math.round(v)] || 5);
    return String(Math.round(v));
  }
  // Curseur : son nom (vide quand c'est déjà le titre du réglage) et sa valeur au-dessus, ses extrémités en dessous.
  function rng(o) {
    return '<div class="rhead"><span>' + U.esc(o.name || '') + '</span><b class="rval">' + U.esc(fmtVal(o.fmt, o.value)) + '</b></div>' +
      '<input type="range" class="vrange" ' + o.attr + ' data-fmt="' + o.fmt + '" aria-label="' + U.esc(o.aria || o.name || '') + '" min="' + o.min + '" max="' + o.max + '" step="' + o.step + '" value="' + o.value + '">' +
      '<div class="vends"><span>' + U.esc(o.ends[0]) + '</span><span>' + U.esc(o.ends[1]) + '</span></div>';
  }
  function speedRng(attr, v) { var tt = t(); return rng({ name: tt.speedName, attr: attr, fmt: 'x', min: 0.25, max: 3, step: 0.25, value: v || 1, ends: [tt.slower, tt.faster] }); }
  function sizeRng(attr, v, name) { var tt = t(); return rng({ name: name === undefined ? tt.sizeName : name, aria: tt.sizeName, attr: attr, fmt: 'x', min: 0.5, max: 3, step: 0.1, value: v || 1, ends: [tt.sizeSmaller, tt.sizeBigger] }); }
  // Dépendant d'un réglage éteint : visible, grisé, inactif (les contrôles sont désactivés après le dessin).
  function dim(on, html) { return '<div class="subset' + (on ? '' : ' dim') + '">' + html + '</div>'; }
  // Réglage propre à l'appareil (hors sauvegarde) : mention à côté de son nom.
  function fieldDev(label, html) {
    return '<div class="field"><label>' + U.esc(label) + '<span class="devtag">' + U.esc(t().thisDevice) + '</span></label>' + html + '</div>';
  }
  // Mac de bureau (et son économiseur) : seuls endroits où l'économiseur et ses modèles servent.
  function macDesktop() { return !!window.__websaver || (/Mac/.test(navigator.platform || '') && !(navigator.maxTouchPoints > 1)); }
  // Souris : « Au survol » ne fait rien sur un écran tactile.
  function canHover() { return !!(window.matchMedia && window.matchMedia('(hover: hover)').matches); }
  function trailField(label, hint, attr, rattr, on, min, icon, max) {
    var tt = t();
    return field(label, yesNo(attr, on) + dim(on, rng({ name: tt.pathLength, attr: rattr + '="1"', fmt: 'min', min: 5, max: max, step: 1, value: min, ends: ['5 min', max + ' min'] })) +
      '<p class="about">' + U.esc(hint) + '</p>', icon);
  }
  // Agréments visuels : Oui / Non, puis la vitesse et la taille, côte à côte.
  function onOff(id, on) {
    var tt = t();
    return '<div class="seg"><button data-fx="' + id + ':1"' + (on ? ' class="on"' : '') + '>' + U.esc(tt.yes) + '</button><button data-fx="' + id + ':0"' + (!on ? ' class="on"' : '') + '>' + U.esc(tt.no) + '</button></div>';
  }
  // Bouton ▶ : voir l'élément tout de suite (démo du ciel), sans attendre sa fréquence.
  var PLAYABLE = { comet: 1, meteor: 1, fireball: 1, ufo: 1, sputnik: 1, rocket: 1, voyager: 1 };
  function simOn(id) { return !!(SM.map && SM.map.simHas && SM.map.simHas(id)); }
  function playBtn(id) {
    var on = simOn(id), txt = on ? '■ ' + t().simItemStop : '▶ ' + t().demoSee;
    return '<button class="fplay' + (on ? ' on' : '') + '" data-play="' + id + '">' + U.esc(txt) + '</button>';
  }
  /* Objets qui passent (Passages) : vitesse et taille repliées sous une ligne qui montre leurs valeurs, dépliée au
     toucher (Matt, 03/12 : l'onglet restait trop long). Ce qui est déplié le reste tant que l'app est ouverte. */
  var fxOpen = {};
  function fxSummary(id, fp) {
    var tt = t(), z = fp.size && fp.size[id];
    return tt.speedName + ' ' + fmtVal('x', fp.speed[id] || 1) + (z !== undefined ? ' · ' + tt.sizeName + ' ' + fmtVal('x', z) : '');
  }
  function fxField(label, id, fp, speed, hint) {
    var on = fp.on[id] !== false;
    var row = PLAYABLE[id] ? '<div class="playrow">' + onOff(id, on) + playBtn(id) + '</div>' : onOff(id, on);
    var z = fp.size && fp.size[id], sized = z !== undefined;
    var sl = (speed ? '<div>' + speedRng('data-fxsp="' + id + '"', fp.speed[id]) + '</div>' : '') + (sized ? '<div>' + sizeRng('data-fxsz="' + id + '"', z) + '</div>' : '');
    var body = sl ? dim(on, '<div class="rpair">' + sl + '</div>') : '';
    if (sl && PLAYABLE[id]) body = '<details class="fxmore" data-fold="' + id + '"' + (fxOpen[id] ? ' open' : '') + '><summary><span class="fxsum">' + U.esc(fxSummary(id, fp)) + '</span></summary>' + body + '</details>';
    return field(label, row + body + (hint ? '<p class="about">' + U.esc(hint) + '</p>' : ''), sized ? icz(id, ic(id), z) : ic(id));
  }
  function eclipseText(e) {
    var tt = t(), d = new Date(e.T), m = tt.months[d.getMonth()];
    var day = SM.i18n.lang === 'fr' ? d.getDate() + ' ' + m + ' ' + d.getFullYear() : m + ' ' + d.getDate() + ', ' + d.getFullYear();
    return tt.eclNext + ' ' + day + ', ' + tt['ecl' + e.type] + '.';
  }
  /* Constellations, dans l'ordre où on les décide : lesquelles (liste repliée), comment (Permanent ou Aléatoire, et sa
     minuterie), puis leurs noms. */
  var constOpen = false;
  function constHTML(c) {
    var tt = t(), h = '<p class="vlabel">' + U.esc(tt.constWhich) + '</p>' +
      '<button class="btn cpick" data-cpick="1">' + U.esc(tt.constPick) + ' · ' + c.chosen.length + ' ' + U.esc(tt.of) + ' ' + c.ids.length + (constOpen ? ' ▴' : ' ▾') + '</button>';
    if (constOpen) h += '<div class="cchips"><button class="call" data-call="1">' + U.esc(tt.constAll) + '</button><button class="call" data-call="0">' + U.esc(tt.constNone) + '</button>' +
      c.ids.map(function (k, i) {
        return '<button data-cst="' + k + '"' + (c.chosen.indexOf(k) >= 0 ? ' class="on"' : '') + '>' + U.esc(c.names[i]) + '</button>';
      }).join('') + '</div>';
    h += '<p class="vlabel">' + U.esc(tt.constShow) + '</p><div class="seg">' + [['fixed', tt.constFixed], ['random', tt.constRandom]].map(function (o) {
      return '<button data-cmode="' + o[0] + '"' + (c.mode === o[0] ? ' class="on"' : '') + '>' + U.esc(o[1]) + '</button>';
    }).join('') + '</div>';
    // Aléatoire : combien à la fois (1 à la liste moins un), puis toutes les combien ; il faut au moins 2 constellations.
    if (c.mode === 'random' && c.chosen.length < 2) h += '<p class="about">' + U.esc(tt.constNeedTwo) + '</p>';
    else if (c.mode === 'random') h +=
      rng({ name: tt.constCount, attr: 'data-ccount="1"', fmt: 'n', min: 1, max: c.chosen.length - 1, step: 1, value: c.count, ends: ['1', String(c.chosen.length - 1)] }) +
      rng({ name: tt.constEvery, attr: 'data-cevery="1"', fmt: 'every', min: 0, max: 9, step: 1, value: c.every, ends: ['5 min', '24 h'] }) +
      '<p class="about">' + U.esc(tt.constRandomHint.replace('{n}', c.count).replace('{t}', everyText(c.everyMin)).replace('{k}', Math.ceil(c.chosen.length / c.count))) + '</p>' +
      '<div class="btnrow"><button class="btn" data-cnext="1">▶ ' + U.esc(tt.constNext) + '</button></div>';
    // Noms (Matt, 01/12) : Aucun, Au passage, Au survol, Toujours ; Au survol (case à cocher) s'ajoute à Au passage,
    // et n'est proposé qu'avec une souris.
    var cnm = SM.map && SM.map.constNames ? SM.map.constNames() : { mode: 'off', hover: false };
    var cnb = function (o) { return '<button data-cnames="' + o[0] + '"' + (cnm.mode === o[0] ? ' class="on"' : '') + '>' + U.esc(o[1]) + '</button>'; };
    h += '<p class="vlabel">' + U.esc(tt.constNames) + '</p><div class="seg">' + cnb(['off', tt.constNamesOff]) + cnb(['pass', tt.constNamesPass]) +
      (canHover() ? '<button data-chover="' + (cnm.hover ? '0' : '1') + '"' + (cnm.hover ? ' class="on"' : '') + '>' + U.esc(tt.constNamesHover) + '</button>' : '') +
      cnb(['always', tt.constNamesAlways]) + '</div>' +
      '<p class="about">' + U.esc(canHover() ? tt.constNamesHint : tt.constNamesHintTouch) + '</p>';
    return h;
  }
  function settingsHTML() {
    var tt = t(), s = SM.app.settings, M = SM.map || {};
    var html = tabsBar();
    // Animations arrêtées : rien ne bouge dans le ciel ; dit en tête des onglets Ciel et Passages.
    var motionNote = s.motion === 'off' ? '<p class="about warn">' + U.esc(tt.motionOffNote) + '</p>' : '';
    // ----- Général : réglages d'ensemble, horloges, nuit, puis l'économiseur (Mac seulement) en bas.
    if (stab === 'general') {
      html +=
        // Chaque onglet commence par un titre de section (Matt, 26/12).
        '<h3 class="ssub">' + U.esc(tt.grpDisplay) + '</h3>' +
        field(tt.language, seg('lang', [['en', 'English'], ['fr', 'Français'], ['auto', tt.auto]], s.lang)) +
        field(tt.motion, seg('motion', [['auto', tt.auto], ['reduced', tt.reduced], ['off', tt.motionOff]], s.motion)) +
        field(tt.carousel, seg('carousel', [[0, tt.no], [30, tt.every(30)], [60, tt.every(60)], [300, tt.every(300)]], s.carousel)) +
        // Confort : réglage du contenu (la note de bien-être), rangé avec l'ensemble et non plus avec l'entretien.
        field(tt.comfort, '<p class="about">' + U.esc(tt.calibrationHint) + '</p>' +
          '<div class="btnrow"><button class="btn" data-open="calib">' + tt.calibration + '</button></div>') +
        // Horloges réunies : celle d'un lieu et celle du globe en plein écran.
        '<h3 class="ssub">' + U.esc(tt.grpClocks) + '</h3>' +
        field(tt.seconds, seg('seconds', [[true, tt.yes], [false, tt.no]], s.seconds) + '<p class="about">' + U.esc(tt.secondsHint) + '</p>') +
        field(tt.gclock, (M.gclockHTML ? M.gclockHTML() : '') + '<p class="about">' + U.esc(tt.gclockHint) + '</p>') +
        '<h3 class="ssub">' + U.esc(tt.grpNight) + '</h3>' +
        field(tt.veil, seg('veil', [['off', tt.no], ['auto', tt.auto], ['hours', tt.hours]], s.veil) + '<p class="about">' + U.esc(tt.veilModeHint) + '</p>') +
        dim(s.veil === 'hours', '<div class="twocol">' + field(tt.from, timeField('veilFrom', s.veilFrom)) + field(tt.to, timeField('veilTo', s.veilTo)) + '</div>') +
        dim(s.veil !== 'off', field(tt.level, rng({ aria: tt.level, attr: 'data-key="veilLevel"', fmt: 'pct', min: 0.2, max: 0.85, step: 0.05, value: s.veilLevel, ends: [tt.lighter, tt.darker] })));
      if (macDesktop()) html += '<h3 class="ssub">' + U.esc(tt.grpSaver) + '</h3>' +
        field(tt.mdlTitle, modelsHTML()) +
        field(tt.osClock, yesNo('data-osc', M.osClockOn ? M.osClockOn() : false) + '<p class="about">' + U.esc(tt.osClockHint) + '</p>') +
        field(tt.saverPreview, yesNo('data-savprev', M.saverPreview ? M.saverPreview() : false) + '<p class="about">' + U.esc(tt.saverPreviewHint) + '</p>');
    }
    // ----- Carte et globe : la carte (style, cartes du bas), le globe, les étiquettes, les points des villes.
    if (stab === 'globe') {
      var vs = M.spinSpeed ? M.spinSpeed() : 1, dk = M.dotScale ? M.dotScale() : 1, mst = 'nature', mcd = 'clocks';
      try { mst = localStorage.getItem('sm.mapStyle') || 'nature'; mcd = localStorage.getItem('sm.mapCards') || 'clocks'; } catch (e) { /* rien */ }
      html += '<h3 class="ssub">' + U.esc(tt.grpMap) + '</h3>' +
        field(tt.mapStyleLabel, '<div class="seg">' + ['nature', 'satellite', 'flat', 'atlas', 'neon'].map(function (k) {
          return '<button data-mapstyle="' + k + '"' + (k === mst ? ' class="on"' : '') + '>' + U.esc(tt.mapStyles[k]) + '</button>';
        }).join('') + '</div>') +
        field(tt.mapCardsLabel, '<div class="seg">' + [['clocks', tt.clocks], ['weather', tt.weatherCards]].map(function (o) {
          return '<button data-mapcards="' + o[0] + '"' + (o[0] === mcd ? ' class="on"' : '') + '>' + U.esc(o[1]) + '</button>';
        }).join('') + '</div>') +
        '<h3 class="ssub">' + U.esc(tt.grpGlobe) + '</h3>' +
        // Mêmes paliers que la pastille du globe (×0,5 à ×2).
        field(tt.spinSpeed, rng({ aria: tt.spinSpeed, attr: 'data-spin="1"', fmt: 'x', min: 0.5, max: 2, step: 0.5, value: vs, ends: [tt.slower, tt.faster] })) +
        field(tt.tour, yesNo('data-tour', M.tourOn ? M.tourOn() : false) + '<p class="about">' + U.esc(tt.tourHint) + '</p>') +
        '<h3 class="ssub">' + U.esc(tt.grpLabels) + '</h3>' +
        ['map', 'globe'].map(function (v) {
          return fieldDev(v === 'map' ? tt.labelSizeMap : tt.labelSizeGlobe, sizeRng('data-lsize="' + v + '"', M.labelSize ? M.labelSize(v) : 1, '') +
            (v === 'globe' ? '<p class="about">' + U.esc(tt.labelSizeHint) + '</p>' : ''));
        }).join('') +
        '<h3 class="ssub">' + U.esc(tt.grpDots) + '</h3>' +
        fieldDev(tt.dotSizeName, sizeRng('data-dot="1"', dk, '')) +
        field(tt.dotLook, (M.dotsHTML ? M.dotsHTML('look') : '') + '<p class="about">' + U.esc(tt.pulseHint) + '</p>') +
        field(tt.dotColorLabel, M.dotsHTML ? M.dotsHTML('color') : '') +
        field(tt.dotPreview, '<div class="dprevbox">' + (M.dotPreviewHTML ? M.dotPreviewHTML() : '') + '</div>');
    }
    /* ----- Ciel et Passages (Matt, 03/12 : l'onglet Agréments visuels faisait plus de huit écrans) : deux onglets, deux
       niveaux de titres. Chaque élément s'active ou se coupe ; ce qui bouge de lui-même a sa vitesse ; ce qui est réel
       va à sa vraie vitesse (éclipses, Station, Hubble). */
    var cf = M.cometFreq ? M.cometFreq() : 'normal';
    var kp = M.skyPrefs ? M.skyPrefs() : { motion: 'normal', mwA: 1, issStyle: 'dot', issSize: 1, issLabel: true };
    var fp = M.fxPrefs ? M.fxPrefs() : { freq: 'normal', on: {}, speed: {}, ids: [] };
    var hp = M.hstPrefs ? M.hstPrefs() : { style: 'icon', size: 1, label: true, trail: true, trailMin: 15, next: false, nextMin: 30 };
    // Même vocabulaire pour les deux fréquences : Jamais, Rarement, Parfois, Souvent.
    function freqSeg(attr, cur) {
      return '<div class="seg">' + [['off', tt.freqNever], ['rare', tt.freqRare], ['normal', tt.freqSome], ['often', tt.freqOften]].map(function (o) {
        return '<button ' + attr + '="' + o[0] + '"' + (cur === o[0] ? ' class="on"' : '') + '>' + U.esc(o[1]) + '</button>';
      }).join('') + '</div>';
    }
    function sub(title, icon) { return '<h3 class="ssub">' + U.esc(title) + (icon || '') + '</h3>'; }
    // Apparence : Point ou Icône (choix exclusif), l'étiquette (case à cocher), puis la taille.
    function look(attrStyle, style, attrLabel, label, labelText, attrSize, size) {
      return field(tt.look, '<div class="seg">' + [['dot', tt.issDot], ['icon', tt.issIcon]].map(function (o) {
        return '<button ' + attrStyle + '="' + o[0] + '"' + (style === o[0] ? ' class="on"' : '') + '>' + U.esc(o[1]) + '</button>';
      }).join('') + '<button ' + attrLabel + '="' + (label ? '0' : '1') + '"' + (label ? ' class="on"' : '') + '>' + U.esc(labelText) + '</button></div>' +
        sizeRng(attrSize + '="1"', size));
    }
    if (stab === 'sky') {
      var mwOn = M.milkyWayOn ? M.milkyWayOn() : true, clOn = M.constLinesOn ? M.constLinesOn() : false, issOn = M.issOn ? M.issOn() : true;
      html += motionNote +
        sub(tt.grpSky) +
        field(tt.starMotion, '<div class="seg">' + [['fixed', tt.smFixed], ['vslow', tt.smVslow], ['slow', tt.smSlow], ['normal', tt.smNormal]].map(function (o) {
          return '<button data-smot="' + o[0] + '"' + (kp.motion === o[0] ? ' class="on"' : '') + '>' + U.esc(o[1]) + '</button>';
        }).join('') + '</div><p class="about">' + U.esc(tt.starMotionHint) + '</p>', ic('stars')) +
        fxField(tt.twinkle, 'twinkle', fp, true, '') +
        field(tt.milkyWay, yesNo('data-mway', mwOn) +
          dim(mwOn, rng({ name: tt.intensity, attr: 'data-mwop="1"', fmt: 'x', min: 0.2, max: 2, step: 0.1, value: kp.mwA, ends: [tt.fainter, tt.brighter] })), ic('milkyway')) +
        field(tt.constLines, yesNo('data-clines', clOn) + (M.constPrefs ? dim(clOn, constHTML(M.constPrefs())) : ''), ic('constellations')) +
        field(tt.aurora, yesNo('data-aur', M.auroraOn ? M.auroraOn() : true) + '<p class="about">' + U.esc(tt.auroraHint) + '</p>', ic('aurora')) +
        sub(tt.grpSunMoon) +
        field(tt.eclipse, onOff('eclipse', fp.on.eclipse) + '<p class="about">' + U.esc(tt.eclipseHint) + (M.nextEclipse && M.nextEclipse() ? ' ' + U.esc(eclipseText(M.nextEclipse())) : '') + '</p>' +
          '<p class="vlabel">' + U.esc(tt.eclDemo) + '</p><div class="btnrow">' + [['A', tt.eclShowA], ['T', tt.eclShowT], ['P', tt.eclShowP]].map(function (o) {
            var on = simOn('eclipse:' + o[0]);
            return '<button class="btn' + (on ? ' simon' : '') + '" data-play="eclipse:' + o[0] + '">' + (on ? '■ ' : '▶ ') + U.esc(o[1]) + '</button>';
          }).join('') + '</div>', ic('eclipse')) +
        // Satellites réels, à leur vraie place (Matt, 03/12 : avec le ciel réel ; Passages garde ce qui passe au hasard).
        sub(tt.grpIss, icz('iss', ic('iss'), kp.issSize)) +
        field(tt.show, yesNo('data-iss', issOn) + '<p class="about">' + U.esc(tt.issHint) + '</p>') +
        dim(issOn, look('data-isst', kp.issStyle, 'data-issl', kp.issLabel, tt.issLabel, 'data-issz', kp.issSize) +
          trailField(tt.pathPast, tt.issTrailHint, 'data-isstr', 'data-isspm', kp.issTrail, kp.issTrailMin, ic('trailPast'), 92) +
          trailField(tt.pathNext, tt.issNextHint, 'data-issnx', 'data-issfm', kp.issNext, kp.issNextMin, ic('trailNext'), 92)) +
        sub(tt.grpHst, icz('hubble', ic('hubble'), hp.size)) +
        field(tt.show, onOff('hubbleReal', fp.on.hubbleReal) + '<p class="about">' + U.esc(tt.hstHint) + '</p>') +
        dim(fp.on.hubbleReal, look('data-hsts', hp.style, 'data-hstl', hp.label, tt.hstLabel, 'data-hstz', hp.size) +
          trailField(tt.pathPast, tt.hstTrailHint, 'data-hsttr', 'data-hstpm', hp.trail, hp.trailMin, ic('trailPast'), 94) +
          trailField(tt.pathNext, tt.hstNextHint, 'data-hstnx', 'data-hstfm', hp.next, hp.nextMin, ic('trailNext'), 94));
    }
    if (stab === 'pass') {
      var simAll = !!(SM.map && SM.map.simOn && SM.map.simOn());
      html += motionNote +
        sub(tt.grpMeteors) +
        field(tt.frequency, freqSeg('data-comets', cf) + '<p class="about">' + U.esc(tt.meteorsHint) + '</p>') +
        // Toujours affichés, même à Jamais : ▶ Voir reste possible (Matt, 03/12).
        fxField(tt.comets, 'comet', fp, true, tt.cometHint) + fxField(tt.fly_meteor, 'meteor', fp, true, tt.fly_meteorHint) +
        fxField(tt.fly_fireball, 'fireball', fp, true, tt.fly_fireballHint) +
        sub(tt.grpFlyers) +
        field(tt.frequency, freqSeg('data-flyf', fp.freq) + '<p class="about">' + U.esc(tt.flyersHint) + '</p>') +
        fp.ids.map(function (id) { return fxField(tt['fly_' + id], id, fp, true, tt['fly_' + id + 'Hint']); }).join('') +
        // Démonstration : tous les passages allumés l'un après l'autre (avant : seulement dans Diagnostic).
        sub(tt.demoTitle) +
        field(tt.demoAllLabel, '<div class="btnrow"><button class="btn' + (simAll ? ' simon' : '') + '" data-skyall="' + (simAll ? '0' : '1') + '">' +
          U.esc(simAll ? '■ ' + tt.simStop : '▶ ' + tt.demoAll) + '</button></div><p class="about">' + U.esc(tt.demoSkyHint) + '</p>');
    }
    // ----- Application : l'entretien (sauvegarde, version, diagnostic).
    if (stab === 'app') html +=
      '<h3 class="ssub">' + U.esc(tt.grpData) + '</h3>' +
      field(tt.backup, '<p class="about">' + U.esc(tt.backupHint) + '</p>' +
        '<div class="btnrow"><button class="btn" data-bk="export">' + tt.exportData + '</button><button class="btn" data-bk="import">' + tt.importData + '</button></div>') +
      // À propos : la version, si elle est la dernière, et ses boutons ; les sources à part (Matt, 14/12).
      '<h3 class="ssub">' + U.esc(tt.grpInfo) + '</h3>' +
      field(tt.about, '<p class="about">' + tt.version + ' ' + SM.VERSION + '</p>' +
        '<p class="about" id="latestVer">' + U.esc(tt.checking) + '</p>' +
        // Actif seulement si une autre version est en ligne (showLatest) : grisé pendant la vérification, hors ligne, à jour.
        '<div class="btnrow"><button class="btn" data-update="1" disabled>' + tt.forceUpdate + '</button>' +
        '<button class="btn" data-open="diag">' + tt.diagnostic + '</button></div>') +
      field(tt.credits, '<p class="about">' + U.esc(tt.source) + '<br>' + U.esc(tt.mapCredit) + '<br>' + U.esc(tt.skyCredit) + '<br>' + U.esc(tt.liveCredit) + '</p>');
    return html;
  }

  function parse(key, v) {
    if (key === 'carousel') return parseInt(v, 10);
    if (key === 'veilLevel') return parseFloat(v);
    if (key === 'seconds') return v === 'true';
    return v;
  }

  var curBody = null, curKind = '';
  function bindSettings(body) {
    curBody = body; curKind = 's';
    body.innerHTML = settingsHTML();
    showLatest();
    // Accessibilité : l'onglet montré, l'état de chaque bouton de choix ; les réglages grisés sont aussi inactifs.
    body.setAttribute('role', 'tabpanel');
    var onTab = U.$('.stabs .on', body);
    if (onTab) body.setAttribute('aria-label', onTab.textContent);
    U.$$('.stabs button', body).forEach(function (b) { b.setAttribute('aria-selected', b.classList.contains('on') ? 'true' : 'false'); });
    U.$$('.seg button', body).forEach(function (b) { b.setAttribute('aria-pressed', b.classList.contains('on') ? 'true' : 'false'); });
    U.$$('.subset.dim input, .subset.dim button, .subset.dim select', body).forEach(function (x) { x.disabled = true; x.setAttribute('tabindex', '-1'); });
    // Valeur affichée au-dessus de chaque curseur, suivie pendant le glissé.
    U.$$('.vrange[data-fmt]', body).forEach(function (r) {
      var out = r.previousElementSibling && r.previousElementSibling.querySelector('.rval');
      if (out) r.addEventListener('input', function () { out.textContent = fmtVal(r.getAttribute('data-fmt'), r.value); });
      // Ligne repliée d'un objet : elle suit ses curseurs.
      var fold = r.closest('details.fxmore'), sum = fold && fold.querySelector('.fxsum');
      if (sum) r.addEventListener('input', function () {
        sum.textContent = U.$$('.vrange', fold).map(function (x) { return x.getAttribute('aria-label') + ' ' + fmtVal('x', x.value); }).join(' · ');
      });
    });
    U.$$('details.fxmore', body).forEach(function (d) {
      d.addEventListener('toggle', function () { fxOpen[d.getAttribute('data-fold')] = d.open; });
    });
    /* Barre d'onglets immobile (Matt, 01/12 : « tous les titres des onglets bougent selon la sélection ») : la feuille
       est redessinée à chaque choix ; la barre reprend sa position de défilement, et ne bouge que si l'onglet actif
       dépasse du bord, juste assez pour le montrer en entier. */
    var bar = U.$('.stabs', body), on = bar && U.$('.on', bar);
    if (bar) {
      bar.scrollLeft = tabsScroll;
      if (on && bar.scrollWidth > bar.clientWidth) {
        if (on.offsetLeft < bar.scrollLeft) bar.scrollLeft = on.offsetLeft;
        else if (on.offsetLeft + on.offsetWidth > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = on.offsetLeft + on.offsetWidth - bar.clientWidth;
      }
      tabsScroll = bar.scrollLeft;
      bar.onscroll = function () { tabsScroll = bar.scrollLeft; };
    }
    body.onclick = function (e) {
      var sb = e.target.closest('[data-stab]');
      if (sb) {
        if (sb.getAttribute('data-stab') === stab) return;
        stab = sb.getAttribute('data-stab');
        bindSettings(body);
        /* Dessin neuf de toute la feuille : chez Tatiana (Chrome, 26/12), le bas de « Passages » montrait encore un
           morceau de « Ciel » (« Sun and Moon »), jamais redessiné. Retirée puis remise dans la même tâche, la feuille
           perd ses anciennes images sans clignoter ; la barre d'onglets y perd sa position, on la remet. */
        var keep = tabsScroll, sbar = U.$('.stabs', body);
        body.style.display = 'none';
        void body.offsetHeight;
        body.style.display = '';
        if (sbar) sbar.scrollLeft = keep;
        body.scrollTop = 0;
        return;
      }
      var pl = e.target.closest('[data-play]');
      if (pl) { e.preventDefault(); SM.app.sim(pl.getAttribute('data-play')); return; }
      // Tous les passages allumés (Passages › Démonstration), ou arrêt de la simulation.
      var sa = e.target.closest('[data-skyall]');
      if (sa) {
        if (sa.getAttribute('data-skyall') === '1') SM.app.sim('all'); else if (SM.map) SM.map.simStop();
        var top0 = body.scrollTop; bindSettings(body); body.scrollTop = top0;
        return;
      }
      // Carte : style et cartes du bas, mêmes réglages que le panneau des options de la carte (enregistrés même carte fermée).
      var ms = e.target.closest('[data-mapstyle], [data-mapcards]');
      if (ms) {
        var isStyle = ms.hasAttribute('data-mapstyle'), mv = ms.getAttribute(isStyle ? 'data-mapstyle' : 'data-mapcards');
        try { localStorage.setItem(isStyle ? 'sm.mapStyle' : 'sm.mapCards', mv); } catch (err) { /* rien */ }
        if (SM.map && SM.map.active && SM.map.active()) { if (isStyle) SM.map.setStyle(mv); else SM.map.setCards(mv); }
        var top1 = body.scrollTop; bindSettings(body); body.scrollTop = top1;
        return;
      }
      var tp = e.target.closest('[data-tour], [data-osc], [data-savprev], [data-comets], [data-smot], [data-mway], [data-clines], [data-aur], [data-iss], [data-isst], [data-issl], [data-isstr], [data-issnx], [data-fx], [data-flyf], [data-hsts], [data-hstl], [data-hsttr], [data-hstnx], [data-cmode], [data-cst], [data-cpick], [data-call], [data-cnext], [data-cnames], [data-chover]');
      if (tp && SM.map) {
        // La feuille est redessinée à la même hauteur de défilement.
        var top = body.scrollTop;
        if (tp.hasAttribute('data-comets')) SM.map.setCometFreq(tp.getAttribute('data-comets'));
        else if (tp.hasAttribute('data-tour')) SM.map.setTour(tp.getAttribute('data-tour') === '1');
        else if (tp.hasAttribute('data-smot')) SM.map.setSkyValue('sm.starMotion', tp.getAttribute('data-smot'));
        else if (tp.hasAttribute('data-cmode')) SM.map.setConstMode(tp.getAttribute('data-cmode'));
        else if (tp.hasAttribute('data-cst')) SM.map.toggleConst(tp.getAttribute('data-cst'));
        else if (tp.hasAttribute('data-cpick')) constOpen = !constOpen;
        else if (tp.hasAttribute('data-cnext')) SM.map.constNext();
        else if (tp.hasAttribute('data-cnames')) SM.map.setSkyValue('sm.constNames', tp.getAttribute('data-cnames'));
        else if (tp.hasAttribute('data-chover')) SM.map.setSkyValue('sm.constHover', tp.getAttribute('data-chover'));
        else if (tp.hasAttribute('data-call')) SM.map.setConstAll(tp.getAttribute('data-call') === '1');
        else if (tp.hasAttribute('data-hsts')) SM.map.setSkyValue('sm.hstStyle', tp.getAttribute('data-hsts'));
        else if (tp.hasAttribute('data-hstl')) SM.map.setSkyValue('sm.hstLabel', tp.getAttribute('data-hstl') === '1' ? '1' : '0');
        else if (tp.hasAttribute('data-hsttr')) SM.map.setSkyValue('sm.hstTrail', tp.getAttribute('data-hsttr') === '1' ? '1' : '0');
        else if (tp.hasAttribute('data-hstnx')) SM.map.setSkyValue('sm.hstNext', tp.getAttribute('data-hstnx') === '1' ? '1' : '0');
        else if (tp.hasAttribute('data-fx')) { var kv = tp.getAttribute('data-fx').split(':'); SM.map.setFx(kv[0], kv[1] === '1'); }
        else if (tp.hasAttribute('data-flyf')) SM.map.setFlyFreq(tp.getAttribute('data-flyf'));
        else if (tp.hasAttribute('data-isst')) SM.map.setSkyValue('sm.issStyle', tp.getAttribute('data-isst'));
        else if (tp.hasAttribute('data-isstr')) SM.map.setSkyValue('sm.issTrail', tp.getAttribute('data-isstr') === '1' ? '1' : '0');
        else if (tp.hasAttribute('data-issnx')) SM.map.setSkyValue('sm.issNext', tp.getAttribute('data-issnx') === '1' ? '1' : '0');
        else if (tp.hasAttribute('data-issl')) SM.map.setSkyValue('sm.issLabel', tp.getAttribute('data-issl') === '1' ? '1' : '0');
        else if (tp.hasAttribute('data-aur')) SM.map.setSkyPref('sm.aurora', tp.getAttribute('data-aur') === '1');
        else if (tp.hasAttribute('data-iss')) SM.map.setSkyPref('sm.iss', tp.getAttribute('data-iss') === '1');
        else if (tp.hasAttribute('data-clines')) SM.map.setSkyPref('sm.constLines', tp.getAttribute('data-clines') === '1');
        else if (tp.hasAttribute('data-mway')) SM.map.setSkyPref('sm.milkyWay', tp.getAttribute('data-mway') === '1');
        else if (tp.hasAttribute('data-savprev')) SM.map.setSaverPreview(tp.getAttribute('data-savprev') === '1');
        else SM.map.setOsClock(tp.getAttribute('data-osc') === '1');
        bindSettings(body);
        body.scrollTop = top;
        return;
      }
      var b = e.target.closest('.seg button');
      if (b && b.parentNode.hasAttribute('data-key')) {
        var key = b.parentNode.getAttribute('data-key');
        var top2 = body.scrollTop;
        SM.app.setSetting(key, parse(key, b.getAttribute('data-v')));
        bindSettings(body);
        body.scrollTop = top2;
        return;
      }
      var op = e.target.closest('[data-open]');
      if (op) { SM.app.open(op.getAttribute('data-open')); return; }
      // Champ d'heure.
      var pop = U.$('.tppop', body), tb = e.target.closest('.tpbtn');
      if (tb) {
        var k = tb.getAttribute('data-tp'), was = pop && pop.getAttribute('data-for') === k;
        if (pop) pop.parentNode.removeChild(pop);
        if (was) return;
        tb.parentNode.insertAdjacentHTML('beforeend', timePop(k));
        // Chaque colonne montre la valeur choisie en son milieu.
        U.$$('.tplist', body).forEach(function (l) {
          var on = U.$('.on', l);
          if (on) l.scrollTop = on.offsetTop - l.clientHeight / 2 + on.offsetHeight / 2;
        });
        return;
      }
      if (pop && e.target.closest('.tppop')) {
        var key2 = pop.getAttribute('data-for'), cur = U.hhmm(SM.app.settings[key2]);
        var bh = e.target.closest('[data-h]'), bm = e.target.closest('[data-m]'), now = e.target.closest('[data-tpnow]');
        if (bh) {
          SM.app.setSetting(key2, bh.getAttribute('data-h') + ':' + cur.slice(3));
          U.$$('[data-h]', pop).forEach(function (x) { x.className = x === bh ? 'on' : ''; });
          U.$('.tpbtn[data-tp="' + key2 + '"] span', body).textContent = U.hhmm(SM.app.settings[key2]);
        } else if (bm || now) {
          var d = new Date();
          SM.app.setSetting(key2, now ? U.pad(d.getHours()) + ':' + U.pad(d.getMinutes()) : cur.slice(0, 2) + ':' + bm.getAttribute('data-m'));
          var top3 = body.scrollTop; bindSettings(body); body.scrollTop = top3;
        }
        return;
      }
      if (pop) pop.parentNode.removeChild(pop);
    };
    U.$$('.vrange', body).forEach(function (r) {
      if (r.hasAttribute('data-spin')) {
        r.oninput = r.onchange = function () { if (SM.map && SM.map.setSpinSpeed) SM.map.setSpinSpeed(parseFloat(r.value)); };
        return;
      }
      if (r.hasAttribute('data-mwop') || r.hasAttribute('data-issz')) {
        var sk = r.hasAttribute('data-mwop') ? 'sm.mwOpacity' : 'sm.issSize';
        r.oninput = r.onchange = function () { if (sk === 'sm.issSize') iczSet('iss', parseFloat(r.value)); if (SM.map && SM.map.setSkyValue) SM.map.setSkyValue(sk, parseFloat(r.value)); };
        return;
      }
      if (r.hasAttribute('data-ccount')) {
        var cc = r.nextElementSibling && r.nextElementSibling.querySelector('b');
        r.oninput = function () { if (cc) cc.textContent = r.value; };
        r.onchange = function () { if (SM.map && SM.map.setConstCount) SM.map.setConstCount(+r.value); var top = body.scrollTop; bindSettings(body); body.scrollTop = top; };
        return;
      }
      if (r.hasAttribute('data-cevery')) {
        var cl = r.nextElementSibling && r.nextElementSibling.querySelector('b'), EV = [5, 10, 15, 30, 60, 120, 240, 480, 720, 1440];
        r.oninput = r.onchange = function () {
          if (cl) cl.textContent = everyText(EV[+r.value]);
          if (SM.map && SM.map.setConstEvery) SM.map.setConstEvery(+r.value);
        };
        return;
      }
      if (r.hasAttribute('data-hstz') || r.hasAttribute('data-hstpm') || r.hasAttribute('data-hstfm')) {
        var hk = r.hasAttribute('data-hstz') ? 'sm.hstSize' : r.hasAttribute('data-hstpm') ? 'sm.hstTrailMin' : 'sm.hstNextMin', hl = r.nextElementSibling && r.nextElementSibling.querySelector('b');
        r.oninput = r.onchange = function () {
          if (hk === 'sm.hstSize') iczSet('hubble', parseFloat(r.value)); else if (hl) hl.textContent = r.value + ' min';
          if (SM.map && SM.map.setSkyValue) SM.map.setSkyValue(hk, parseFloat(r.value));
        };
        return;
      }
      if (r.hasAttribute('data-fxsz')) {
        var zid = r.getAttribute('data-fxsz');
        r.oninput = r.onchange = function () { iczSet(zid, parseFloat(r.value)); if (SM.map && SM.map.setSkyValue) SM.map.setSkyValue('sm.size.' + zid, parseFloat(r.value)); };
        return;
      }
      if (r.hasAttribute('data-fxsp')) {
        var fk = 'sm.speed.' + r.getAttribute('data-fxsp');
        r.oninput = r.onchange = function () { if (SM.map && SM.map.setSkyValue) SM.map.setSkyValue(fk, parseFloat(r.value)); };
        return;
      }
      if (r.hasAttribute('data-isspm') || r.hasAttribute('data-issfm')) {
        var tk = r.hasAttribute('data-isspm') ? 'sm.issTrailMin' : 'sm.issNextMin', lab = r.nextElementSibling && r.nextElementSibling.querySelector('b');
        r.oninput = r.onchange = function () {
          if (lab) lab.textContent = r.value + ' min';
          if (SM.map && SM.map.setSkyValue) SM.map.setSkyValue(tk, parseInt(r.value, 10));
        };
        return;
      }
      if (r.hasAttribute('data-lsize')) {
        r.oninput = r.onchange = function () { if (SM.map && SM.map.setLabelSize) SM.map.setLabelSize(r.getAttribute('data-lsize'), parseFloat(r.value)); };
        return;
      }
      if (r.hasAttribute('data-dot')) {
        r.oninput = r.onchange = function () { if (SM.map && SM.map.setDotScale) SM.map.setDotScale(parseFloat(r.value)); };
        return;
      }
      // Curseur sans gestionnaire propre : il ne fait rien (avant, il réglait par défaut l'assombrissement de nuit).
      var key = r.getAttribute('data-key');
      if (!key) return;
      var save = function () { SM.app.setSetting(key, parseFloat(r.value)); };
      r.oninput = save; r.onchange = save;
    });
    U.$$('select[data-key]', body).forEach(function (sel) {
      sel.onchange = function () { SM.app.setSetting(sel.getAttribute('data-key'), parse(sel.getAttribute('data-key'), sel.value)); };
    });
  }

  /* ---------- diagnostic ---------- */
  function diagHTML() {
    var tt = t(), g = tt.diag, d = SM.diag, demo = SM.app.demo;
    var rows = [
      [g.version, SM.VERSION],
      [g.browser, navigator.userAgent],
      [g.screen, screen.width + '×' + screen.height + ' · ' + g.window + ' ' + innerWidth + '×' + innerHeight + ' · ×' + (window.devicePixelRatio || 1)],
      [g.home, navigator.standalone ? tt.yes : tt.no],
      [g.anim, (SM.sky.fps || '–') + ' ' + g.fps + ' · ' + g.quality + ' ' + SM.sky.quality() + ' · ' + g.motion[SM.app.settings.motion]],
      [g.lastCall, d.lastFetch || '–'],
      [g.network, navigator.onLine ? g.online : g.offline],
      [g.uptime, Math.round((Date.now() - d.started) / 60000) + ' min'],
      [g.errors, d.errors()]
    ];
    var times = ['reel', 'nuit', 'aube', 'lever', 'matin', 'midi', 'soir', 'coucher', 'crepuscule'];
    var weathers = Object.keys(tt.demoWeathers);
    return '<table class="kv">' + rows.map(function (r) { return '<tr><th>' + r[0] + '</th><td>' + U.esc(r[1]) + '</td></tr>'; }).join('') + '</table>' +
      field(tt.demo + ' · ' + tt.demoTime, '<div class="seg" data-demo="time">' + times.map(function (k) {
        var on = (k === 'reel' && !demo.time && !demo.cycle) || demo.time === k;
        return '<button data-v="' + k + '"' + (on ? ' class="on"' : '') + '>' + (k === 'reel' ? tt.demoWeathers.reel : tt.demoTimes[k]) + '</button>';
      }).join('') + '<button data-v="cycle"' + (demo.cycle ? ' class="on"' : '') + '>' + tt.demoCycle + '</button></div>') +
      field(tt.demo + ' · ' + tt.demoWeather, '<div class="seg" data-demo="weather">' + weathers.map(function (k) {
        var on = (k === 'reel' && !demo.weather) || demo.weather === k;
        return '<button data-v="' + k + '"' + (on ? ' class="on"' : '') + '>' + tt.demoWeathers[k] + '</button>';
      }).join('') + '</div>') +
      // La démo du ciel est dans Réglages › Passages › Démonstration (Matt, 03/12 : elle était en double ici).
      '<div class="btnrow"><button class="btn" data-x="log">' + tt.openLog + ' (' + d.count() + ')</button><button class="btn" data-x="reload">' + tt.reload + '</button></div>';
  }

  function bindDiag(body) {
    curBody = body; curKind = 'd';
    body.innerHTML = diagHTML();
    body.onclick = function (e) {
      var b = e.target.closest('[data-demo] button');
      if (b) {
        var which = b.parentNode.getAttribute('data-demo'), v = b.getAttribute('data-v');
        if (which === 'time') SM.app.setDemo({ time: v === 'reel' || v === 'cycle' ? null : v, cycle: v === 'cycle' });
        else SM.app.setDemo({ weather: v === 'reel' ? null : v });
        bindDiag(body);
        return;
      }
      var sk = e.target.closest('[data-sky]');
      if (sk) { SM.app.sim(sk.getAttribute('data-sky')); return; }
      var sa = e.target.closest('[data-skyall]');
      if (sa) {
        if (sa.getAttribute('data-skyall') === '1') SM.app.sim('all');
        else if (SM.map) SM.map.simStop();
        return;
      }
      var x = e.target.closest('[data-x]');
      if (!x) return;
      if (x.getAttribute('data-x') === 'reload') location.reload();
      if (x.getAttribute('data-x') === 'log') openLog();
    };
  }

  /* Journal en plein écran : toutes les lignes des 7 derniers jours, les plus récentes en haut, avec Copier
     (tout le journal et l'état de l'appareil dans le presse-papiers), Vider et Fermer. */
  function openLog() {
    var tt = t(), old = document.getElementById('logview');
    if (old) old.parentNode.removeChild(old);
    var v = document.createElement('div');
    v.id = 'logview';
    var lines = SM.diag.lines().reverse();
    v.innerHTML = '<header><h2>' + U.esc(tt.logTitle) + '</h2><span class="lgn">' + lines.length + ' · ' + tt.logKept + '</span>' +
      '<button class="btn" data-lg="copy">' + U.esc(tt.copy) + '</button><button class="btn" data-lg="clear">' + U.esc(tt.clearLog) + '</button>' +
      '<button class="btn" data-lg="close">' + U.esc(tt.close) + '</button></header>' +
      '<div class="lgbody">' + lines.map(function (l) {
        var lv = l.charAt(15);
        return '<div class="lgl' + (lv === '✕' ? ' e' : (lv === '!' ? ' w' : '')) + '">' + U.esc(l) + '</div>';
      }).join('') + '</div>';
    document.body.appendChild(v);
    v.onclick = function (e) {
      var b = e.target.closest('[data-lg]');
      if (!b) return;
      var act = b.getAttribute('data-lg');
      if (act === 'close') v.parentNode.removeChild(v);
      if (act === 'clear') { SM.diag.clear(); openLog(); }
      if (act === 'copy') copyText(SM.diag.report(), function (ok) { b.textContent = ok ? tt.copied : tt.copyFailed; setTimeout(function () { b.textContent = tt.copy; }, 2000); });
    };
  }
  // Presse-papiers : l'API moderne si elle existe, sinon une zone de texte sélectionnée (Safari 12).
  function copyText(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
      return;
    }
    done(legacyCopy(text));
  }
  function legacyCopy(text) {
    var ta = document.createElement('textarea'), ok = false;
    ta.value = text; ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px';
    document.body.appendChild(ta);
    try {
      var range = document.createRange();
      range.selectNodeContents(ta);
      var sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  // Bouton « Forcer la mise à jour » et version en ligne, lue à l'ouverture des réglages.
  document.addEventListener('click', function (e) {
    var ub = e.target.closest && e.target.closest('[data-update]');
    if (ub && !ub.disabled) SM.update.forceIfNewer();
    var bk = e.target.closest && e.target.closest('[data-bk]');
    if (bk) openBackup(bk.getAttribute('data-bk'));
    var mb = e.target.closest && e.target.closest('[data-mdl]');
    if (mb && !mb.disabled) mdlAction(mb.getAttribute('data-mdl'), mb.getAttribute('data-id'));
  });

  /* ---------- fenêtre de dialogue de l'app ----------
     Matt, 01/12 : jamais les fenêtres du navigateur (alert, confirm, prompt), qui affichent « traderdissident.github.io
     says » dans le style du système. o : { text, input (valeur de départ d'un champ), ok (libellé), cancel (libellé,
     ou false pour un simple message), danger (bouton rouge) } ; done(valeur) n'est appelé que sur le bouton principal,
     avec le texte saisi ou true. Entrée valide, Échap ou un appui hors de la carte annule. Les touches ne vont pas à
     l'app tant que la fenêtre est ouverte (Échap fermerait sinon aussi les réglages). */
  function dlg(o, done) {
    var tt = t(), old = document.getElementById('dlg');
    if (old) old.parentNode.removeChild(old);
    var v = document.createElement('div');
    v.id = 'dlg';
    v.innerHTML = '<div class="dlg-in" role="dialog" aria-modal="true"><p>' + U.esc(o.text) + '</p>' +
      (o.input !== undefined ? '<input type="text" class="dlg-f" autocomplete="off" autocorrect="off" autocapitalize="sentences" spellcheck="false">' : '') +
      '<div class="dlg-b">' + (o.cancel === false ? '' : '<button data-d="no">' + U.esc(o.cancel || tt.mdlCancel) + '</button>') +
      '<button data-d="ok" class="' + (o.danger ? 'danger' : 'ok') + '">' + U.esc(o.ok || tt.dlgOk) + '</button></div></div>';
    document.body.appendChild(v);
    var f = v.querySelector('.dlg-f');
    if (f) f.value = o.input;
    setTimeout(function () { if (f) { f.focus(); f.select(); } else v.querySelector('[data-d="ok"]').focus(); }, 40);
    function key(e) {
      e.stopPropagation();
      if (e.keyCode === 27) { e.preventDefault(); end(false); } else if (e.keyCode === 13) { e.preventDefault(); end(true); }
    }
    function end(ok) {
      document.removeEventListener('keydown', key, true);
      if (v.parentNode) v.parentNode.removeChild(v);
      if (ok && done) done(f ? f.value : true);
    }
    document.addEventListener('keydown', key, true);
    v.onclick = function (e) {
      e.stopPropagation();
      if (e.target === v) { end(false); return; }
      var b = e.target.closest('[data-d]');
      if (b) end(b.getAttribute('data-d') === 'ok');
    };
  }

  /* ---------- économiseurs d'écran du Mac (Matt, 01/12, refait le 26/12) ----------
     Une seule rubrique : « Ajouter l'affichage actuel » enregistre sous un nom tout l'affichage et tous les réglages du
     moment dans sm.saverModels = { list: [{ id, name, at, data }] }, puis l'envoie à l'app « Weather Hub Saver » (projet
     Web Saver), qui crée un économiseur séparé dans Réglages Système. La liste garde chaque affichage pour le modifier ou
     le renvoyer. Le choix d'un modèle « utilisé » (relais Comet) a disparu : on choisit dans Réglages Système.
     Modifier : les réglages du navigateur sont mis de côté (sm.saverEdit), l'affichage est chargé, une barre en bas de
     l'écran propose Enregistrer ou Annuler ; dans les deux cas, les réglages du navigateur reviennent. */
  var MDL_SKIP = /^sm\.(w\.|log|alive|mapSize|saverModels|saverEdit)/;
  function mdlSnapshot() {
    var d = {};
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('sm.') === 0 && !MDL_SKIP.test(k)) d[k] = localStorage.getItem(k);
    }
    return d;
  }
  function mdlRestore(d) {
    var drop = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('sm.') === 0 && !MDL_SKIP.test(k)) drop.push(k);
    }
    drop.forEach(function (k) { localStorage.removeItem(k); });
    Object.keys(d || {}).forEach(function (k) { if (typeof d[k] === 'string') localStorage.setItem(k, d[k]); });
  }
  function mdlAll() {
    var m = null;
    try { m = JSON.parse(localStorage.getItem('sm.saverModels') || 'null'); } catch (e) { m = null; }
    return m && m.list ? m : { active: null, list: [] };
  }
  function mdlSave(m) {
    try { localStorage.setItem('sm.saverModels', JSON.stringify(m)); return true; } catch (e) { dlg({ text: t().mdlFull, cancel: false }); return false; }
  }
  function mdlEditing() { try { return JSON.parse(localStorage.getItem('sm.saverEdit') || 'null'); } catch (e) { return null; } }
  function mdlFind(m, id) { return m.list.filter(function (x) { return x.id === id; })[0]; }
  // Résumé d'un modèle : vue, nombre de lieux, date.
  function mdlSummary(x) {
    var tt = t(), d = x.data || {}, mode = 'place', v, n = 0;
    try { mode = JSON.parse(d['sm.mode'] || '"place"'); } catch (e) { mode = 'place'; }
    try { n = (JSON.parse(d['sm.places'] || '[]') || []).length; } catch (e) { n = 0; }
    if (mode === 'map') v = (d['sm.mapView'] === 'globe' ? tt.viewGlobe : tt.viewMap) + (d['sm.mapFull'] === '1' ? ' ' + tt.mdlFullTag : '');
    else v = mode === 'list' ? tt.allPlaces : tt.cityView;
    var at = new Date(x.at), when = at.getDate() + '/' + U.pad(at.getMonth() + 1) + ' ' + U.pad(at.getHours()) + ':' + U.pad(at.getMinutes());
    return v + ' · ' + tt.mdlPlaces.replace('%1', n) + ' · ' + when;
  }
  function modelsHTML() {
    var tt = t(), m = mdlAll(), ed = mdlEditing(), off = ed ? ' disabled' : '';
    var h = '<p class="about">' + U.esc(tt.mdlHint) + '</p>' +
      '<div class="btnrow"><button class="btn" data-mdl="new"' + off + '>' + U.esc(tt.mdlAdd) + '</button></div>';
    if (!m.list.length) return h;
    h += '<div class="mlist">';
    m.list.forEach(function (x) {
      var mine = ed && ed.id === x.id;
      h += '<div class="mrow"><div class="mtxt"><b>' + U.esc(x.name + (mine ? ' · ' + tt.mdlEditingShort : '')) + '</b><small>' + U.esc(mdlSummary(x)) + '</small></div>' +
        '<div class="mbtns"><button data-mdl="mac" data-id="' + x.id + '"' + off + '>' + U.esc(tt.mdlMac) + '</button>' +
        '<button data-mdl="edit" data-id="' + x.id + '"' + off + '>' + U.esc(tt.mdlEdit) + '</button>' +
        '<button data-mdl="del" data-id="' + x.id + '"' + off + '>' + U.esc(tt.mdlDelete) + '</button></div></div>';
    });
    return h + '</div>';
  }
  function mdlDefaultName() {
    var tt = t(), x = { at: Date.now(), data: mdlSnapshot() };
    return mdlSummary(x).split(' · ').slice(0, 2).join(' · ');
  }
  /* Une page ne peut pas écrire dans les économiseurs du Mac : l'affichage part vers l'app « Weather Hub Saver » par son
     adresse à elle, qui confirme. Aucune page ne peut savoir si une app est installée : si la fenêtre garde la main, on
     dit quoi faire. */
  function mdlToMac(x) {
    var left = false, a = document.createElement('a');
    function away() { left = true; }
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', away);
    a.href = 'weatherhub-saver://add?name=' + encodeURIComponent(x.name) + '&data=' + encodeURIComponent(JSON.stringify(x.data));
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    setTimeout(function () {
      window.removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', away);
      if (!left && document.hasFocus() && !document.getElementById('dlg')) dlg({ text: t().mdlMacNone, cancel: false });
    }, 3000);
  }
  function mdlAction(act, id) {
    var tt = t(), m = mdlAll(), x = id ? mdlFind(m, id) : null;
    if (act === 'new') {
      dlg({ text: tt.mdlName, input: mdlDefaultName(), ok: tt.mdlMac }, function (name) {
        // Mêmes règles que l'app (Fabrique.nomPropre) : le nom devient un nom de fichier.
        name = (name.replace(/[/:]/g, '-').replace(/^[ .]+/, '').slice(0, 60).trim()) || mdlDefaultName();
        var m2 = mdlAll(), y = m2.list.filter(function (z) { return z.name === name; })[0];
        var put = function () {
          if (y) { y.data = mdlSnapshot(); y.at = Date.now(); } else m2.list.push(y = { id: 'm' + Date.now().toString(36), name: name, at: Date.now(), data: mdlSnapshot() });
          if (!mdlSave(m2)) return;
          refresh();
          mdlToMac(y);
        };
        if (y) dlg({ text: tt.mdlReplaceQ.replace('%1', name), ok: tt.mdlReplace }, put); else put();
      });
    } else if (!x) {
      return;
    } else if (act === 'mac') {
      mdlToMac(x);
    } else if (act === 'del') {
      dlg({ text: tt.mdlDeleteQ.replace('%1', x.name), ok: tt.mdlDelete, danger: true }, function () {
        m.list = m.list.filter(function (y) { return y.id !== x.id; });
        if (m.active === x.id) m.active = null;
        mdlSave(m);
        refresh();
      });
    } else if (act === 'edit') {
      if (mdlEditing()) return;
      // Les réglages du navigateur sont mis de côté avant de charger l'affichage ; ils reviennent à la fin.
      try { localStorage.setItem('sm.saverEdit', JSON.stringify({ id: x.id, backup: mdlSnapshot() })); } catch (e) { dlg({ text: tt.mdlFull, cancel: false }); return; }
      mdlRestore(x.data);
      location.reload();
    }
  }
  // Barre de modification d'un modèle, en bas de l'écran, sur toutes les vues (jamais dans l'économiseur).
  function mdlBar() {
    // Après « Enregistrer » et le rechargement : l'économiseur du Mac garde l'ancien affichage tant qu'on ne le renvoie pas.
    var done = null;
    try { done = sessionStorage.getItem('mdlDone'); sessionStorage.removeItem('mdlDone'); } catch (e) { done = null; }
    var dx = done && mdlFind(mdlAll(), done);
    if (dx) dlg({ text: t().mdlUpdateQ.replace('%1', dx.name), ok: t().mdlUpdate, cancel: t().mdlLater }, function () { mdlToMac(dx); });
    var ed = mdlEditing(), old = document.getElementById('mdlbar');
    if (old) old.parentNode.removeChild(old);
    document.body.classList.toggle('mdledit', !!ed);
    if (!ed || window.__websaver) return;
    var tt = t(), x = mdlFind(mdlAll(), ed.id);
    var bar = document.createElement('div');
    bar.id = 'mdlbar';
    bar.innerHTML = '<span>' + U.esc(tt.mdlEditing.replace('%1', x ? x.name : '?')) + '</span>' +
      '<button data-mb="save">' + U.esc(tt.mdlSaveBtn) + '</button><button data-mb="cancel">' + U.esc(tt.mdlCancel) + '</button>';
    bar.onclick = function (e) {
      var b = e.target.closest('[data-mb]');
      if (!b) return;
      var m = mdlAll(), y = mdlFind(m, ed.id);
      var back = function () { mdlRestore(ed.backup); localStorage.removeItem('sm.saverEdit'); location.reload(); };
      if (b.getAttribute('data-mb') === 'save') {
        if (y) { y.data = mdlSnapshot(); y.at = Date.now(); if (!mdlSave(m)) return; try { sessionStorage.setItem('mdlDone', y.id); } catch (e2) { /* rien */ } }
        back();
      } else dlg({ text: tt.mdlCancelQ.replace('%1', y ? y.name : '?'), ok: tt.dlgDiscard, cancel: tt.dlgKeep, danger: true }, back);
    };
    document.body.appendChild(bar);
  }
  // Après le démarrage de l'app (A.init, qui fixe la langue) : setTimeout passe après tous les DOMContentLoaded.
  function mdlLater() { setTimeout(mdlBar, 0); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mdlLater); else mdlLater();

  /* ---------- sauvegarde : export et import ---------- */
  /* Tout ce qui est propre à Matt : lieux et leur ordre, lieu de démarrage, réglages, blocs de détails, vue, réglages
     de la carte et du globe (style, vue, cartes du bas, plein écran, rotation, points), étiquettes placées à la main.
     Laissé de côté : la météo en mémoire, le journal et ce qui dépend de l'appareil (taille de la carte, taille des points). */
  function backupKeys() {
    var out = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('sm.') === 0 && !/^sm\.(w\.|log|alive|mapSize|dotScale|labelSize|saverEdit)/.test(k)) out.push(k);
    }
    return out.sort();
  }
  function exportText() {
    var data = {};
    backupKeys().forEach(function (k) { data[k] = localStorage.getItem(k); });
    return JSON.stringify({ app: 'weather-hub', version: SM.VERSION, date: new Date().toISOString(), data: data }, null, 1);
  }
  // Plein écran, sur le modèle du journal : le texte de la sauvegarde, à copier (ou télécharger sur un ordinateur),
  // ou une zone où coller une sauvegarde pour l'appliquer.
  function openBackup(mode) {
    var tt = t(), old = document.getElementById('bkview');
    if (old) old.parentNode.removeChild(old);
    var v = document.createElement('div');
    v.id = 'bkview';
    var txt = mode === 'export' ? exportText() : '';
    v.innerHTML = '<header><h2>' + U.esc(mode === 'export' ? tt.exportData : tt.importData) + '</h2><span class="lgn">' +
      U.esc(mode === 'export' ? tt.exportHint : tt.importHint) + '</span>' +
      (mode === 'export' ? '<button class="btn" data-b="copy">' + U.esc(tt.copy) + '</button><button class="btn" data-b="file">' + U.esc(tt.download) + '</button>'
        : '<button class="btn" data-b="apply">' + U.esc(tt.importApply) + '</button>') +
      '<button class="btn" data-b="close">' + U.esc(tt.close) + '</button></header>' +
      '<textarea class="bktext" spellcheck="false" autocorrect="off" autocapitalize="off"' + (mode === 'export' ? ' readonly' : '') + '></textarea>';
    document.body.appendChild(v);
    var area = v.querySelector('.bktext');
    area.value = txt;
    v.onclick = function (e) {
      var b = e.target.closest('[data-b]');
      if (!b) return;
      var act = b.getAttribute('data-b');
      if (act === 'close') v.parentNode.removeChild(v);
      if (act === 'copy') copyText(txt, function (ok) { b.textContent = ok ? tt.copied : tt.copyFailed; setTimeout(function () { b.textContent = tt.copy; }, 2000); });
      if (act === 'file') {
        var a = document.createElement('a'), d = new Date();
        a.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(txt);
        a.download = 'weather-hub-' + d.getFullYear() + '-' + U.pad(d.getMonth() + 1) + '-' + U.pad(d.getDate()) + '.json';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
      }
      if (act === 'apply') applyBackup(area.value, b);
    };
  }
  function applyBackup(text, btn) {
    var tt = t(), obj = null;
    try { obj = JSON.parse(text); } catch (e) { obj = null; }
    // Les sauvegardes d'avant le nouveau nom (« station-meteo ») restent lisibles.
    var data = obj && (obj.app === 'weather-hub' || obj.app === 'station-meteo') && obj.data;
    var keys = data ? Object.keys(data).filter(function (k) { return k.indexOf('sm.') === 0 && !/^sm\.(w\.|log|alive|mapSize|dotScale|labelSize)/.test(k) && typeof data[k] === 'string'; }) : [];
    if (!keys.length) { btn.textContent = tt.importBad; setTimeout(function () { btn.textContent = tt.importApply; }, 2500); return; }
    var places = null;
    try { places = JSON.parse(data['sm.places'] || 'null'); } catch (e) { places = null; }
    if (data['sm.places'] && !(places && places.length)) { btn.textContent = tt.importBad; setTimeout(function () { btn.textContent = tt.importApply; }, 2500); return; }
    dlg({ text: tt.importConfirm, ok: tt.importApply, danger: true }, function () {
      // Les réglages de la sauvegarde remplacent ceux de l'appareil ; la météo en mémoire et le journal restent.
      backupKeys().forEach(function (k) { localStorage.removeItem(k); });
      keys.forEach(function (k) { localStorage.setItem(k, data[k]); });
      SM.diag.info('backup imported · ' + keys.length + ' keys · from v' + (obj.version || '?'));
      SM.diag.flush();
      location.reload();
    });
  }
  function showLatest() {
    var tt = t();
    SM.update.latestVersion().then(function (v) {
      var p = document.getElementById('latestVer'), b = document.querySelector('[data-update]');
      var newer = !!v && v !== SM.VERSION;
      if (p) p.textContent = !v ? tt.onlineUnknown : (newer ? tt.updateAvail.replace('%1', v) : tt.upToDate);
      if (b) b.disabled = !newer;
    }).catch(function () {
      var p = document.getElementById('latestVer');
      if (p) p.textContent = tt.onlineUnknown;
    });
  }

  function refresh() {
    if (document.getElementById('mdlbar')) mdlBar();   // langue changée : la barre de modification suit
    if (!curBody || (SM.app.sheet !== 'settings' && SM.app.sheet !== 'diag')) return;
    var top = curBody.scrollTop;
    if (curKind === 's' && SM.app.sheet === 'settings') bindSettings(curBody);
    else if (curKind === 'd' && SM.app.sheet === 'diag') bindDiag(curBody);
    curBody.scrollTop = top;
  }
  SM.settings = { open: bindSettings, openDiag: bindDiag, copyText: copyText, refresh: refresh };
})();
