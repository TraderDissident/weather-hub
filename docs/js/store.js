/* Lieux, réglages et dernières données, conservés dans l'iPad. */
(function () {
  function read(key, fallback) {
    try {
      var v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) {
      SM.diag.warn('cannot store ' + key);
      return false;
    }
  }

  var S = {};

  /* Modèles d'économiseur (Matt, 01/12). Web Saver pose window.__websaver avant nos scripts, après avoir recopié toutes
     les clés « sm. » du profil Comet. Si un modèle est choisi (Réglages › Général › Économiseur d'écran), la page de
     l'économiseur prend ses réglages à la place de ceux du navigateur : on navigue librement dans Comet sans toucher
     l'économiseur. Sans modèle choisi : comme avant, l'affichage du navigateur. Ne touche jamais au navigateur. */
  (function () {
    if (!window.__websaver) return;
    try {
      localStorage.removeItem('sm.saverEdit');
      var m = JSON.parse(localStorage.getItem('sm.saverModels') || 'null');
      var cur = m && m.active && (m.list || []).filter(function (x) { return x.id === m.active; })[0];
      if (!cur || !cur.data) return;
      var drop = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('sm.') === 0 && !/^sm\.(w\.|log|alive|mapSize|saverModels|saverEdit)/.test(k)) drop.push(k);
      }
      drop.forEach(function (k) { localStorage.removeItem(k); });
      Object.keys(cur.data).forEach(function (k) { if (typeof cur.data[k] === 'string') localStorage.setItem(k, cur.data[k]); });
      window.__websaverModel = cur.name;
    } catch (e) { /* stockage indisponible : affichage du navigateur */ }
  })();

  S.places = function () {
    var p = read('sm.places', null);
    if (!p || !p.length) p = SM.DEFAULT_PLACES.slice();
    // Les lieux d'origine enregistrés avant la 1.1.0 n'avaient leurs noms qu'en français.
    p.forEach(function (q) {
      SM.DEFAULT_PLACES.forEach(function (d) { if (d.id === q.id && !q.names) q.names = d.names; });
    });
    // 1.10.0 puis 1.11.0 (Singapour, Tokyo) : les nouveaux lieux d'origine rejoignent la liste déjà enregistrée, le tout rangé d'ouest en est.
    if (read('sm.defaults', 1) < 3) {
      SM.DEFAULT_PLACES.forEach(function (d) { if (!p.some(function (q) { return q.id === d.id; })) p.push(d); });
      p.sort(function (a, b) { return a.lon - b.lon; });
      write('sm.places', p);
      write('sm.defaults', 3);
    }
    // 1.24.0 : Bordeaux retiré, Anchorage (Alaska) ajouté en tête de liste, sans toucher à l'ordre choisi pour le reste.
    if (read('sm.defaults', 1) < 4) {
      p = p.filter(function (q) { return q.id !== 'bordeaux'; });
      if (!p.some(function (q) { return q.id === 'anchorage'; })) p.unshift(SM.DEFAULT_PLACES[0]);
      write('sm.places', p);
      write('sm.defaults', 4);
      if (read('sm.current', null) === 'bordeaux') write('sm.current', 'anchorage');
      if (read('sm.start', null) === 'bordeaux') write('sm.start', null);
      try { localStorage.removeItem('sm.w.bordeaux'); } catch (e) { /* rien */ }
    }
    return p;
  };
  S.savePlaces = function (list) { write('sm.places', list); };
  // Ordre des lieux propre à une vue ('list' : mosaïque, 'map' : carte et globe) : liste d'identifiants, ou null.
  S.order = function (view) { var o = read('sm.order.' + view, null); return o && o.length ? o : null; };
  S.saveOrder = function (view, ids) { write('sm.order.' + view, ids); };

  S.settings = function () {
    var s = read('sm.settings', {});
    // Avant la 1.1.0, la langue par défaut suivait l'iPad ; sans choix explicite, on passe à l'anglais.
    if (s.lang === 'auto' && !s.langChosen) delete s.lang;
    var out = { langChosen: !!s.langChosen };
    Object.keys(SM.DEFAULT_SETTINGS).forEach(function (k) { out[k] = s[k] !== undefined ? s[k] : SM.DEFAULT_SETTINGS[k]; });
    return out;
  };
  S.saveSettings = function (s) { write('sm.settings', s); };

  S.current = function () { return read('sm.current', null); };
  S.saveCurrent = function (id) { write('sm.current', id); };

  S.mode = function () { return read('sm.mode', 'place'); };
  S.saveMode = function (m) { write('sm.mode', m); };

  S.startPlace = function () { return read('sm.start', null); };
  S.saveStartPlace = function (id) { write('sm.start', id); };

  S.weather = function (id) { return read('sm.w.' + id, null); };
  /* Météo d'un lieu, gardée pour l'affichage hors connexion. Stockage plein (Comet de Matt, 20/12 : plus rien
     d'enregistré depuis le 08/12, d'où des « Données anciennes » de 12 jours et des heures vides hors connexion) :
     on libère la place en retirant la météo la plus ancienne des autres lieux, puis on réessaie, jusqu'à réussir. */
  S.saveWeather = function (id, w) {
    var l = SM.diag.step('weather save'), key = 'sm.w.' + id, json = JSON.stringify(w);
    for (var tries = 0; tries < 40; tries++) {
      try { localStorage.setItem(key, json); break; } catch (e) {
        var oldest = null, at = Infinity;
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (!k || k.indexOf('sm.w.') !== 0 || k === key) continue;
          var t = 0;
          try { t = (JSON.parse(localStorage.getItem(k)) || {}).fetchedAt || 0; } catch (err) { t = 0; }
          if (t < at) { at = t; oldest = k; }
        }
        if (!oldest) { SM.diag.warn('cannot store ' + key + ' (storage full)'); break; }
        SM.diag.warn('storage full: dropped ' + oldest + ' to keep ' + key);
        localStorage.removeItem(oldest);
      }
    }
    SM.diag.done(l);
  };
  S.dropWeather = function (id) { try { localStorage.removeItem('sm.w.' + id); } catch (e) { /* rien */ } };

  SM.store = S;
})();
