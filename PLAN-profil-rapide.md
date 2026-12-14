# Plan · profil rapide, ciel en direct, nuages sans cercles

Établi le 14/12/2026 (version en ligne : 1.62.6). Rien n'est encore modifié.
Règles du projet : Safari 12 seulement dans `docs/` (`tools/check.sh` bloquant), ne jamais réduire les animations,
version par `node tools/version/monter.mjs`, publication par `tools/publier.sh`, vérification au simulateur avant
de dire « vérifié », en nommant l'appareil.

## Constats (lus dans le code)

- `docs/js/app.js`, `show()` puis `skyLater()` : à un changement de ville, l'écran est posé tout de suite, le ciel
  460 ms après l'arrivée, et jamais tant que `busy()` est vrai (geste ou transition). En défilement rapide le délai
  est repoussé à chaque page : le ciel de la ville de départ reste jusqu'à l'arrêt. Choix fait pour l'iPad mini
  (nuit vers jour : 800 à 900 ms de blocage mesurés).
- `load()` et `loadNear()` : seules la ville affichée et ses voisines sont chargées. `loadAll()` (toutes les villes,
  350 ms entre deux requêtes) ne tourne qu'à l'ouverture de la carte ou de la mosaïque.
- `A.oldIOS` (iOS 12 et avant) existe déjà dans `app.js` (ligne 135).
- `docs/js/sky.js`, `makeCloud()` et `paintCloud()` : un nuage est fait de 11 à 17 disques. Chaque disque a son
  propre dégradé (opacité 0,9 au centre, 0,6 à 55 % du rayon, 0 au bord, avec une cassure à 55 %) et sa propre
  couleur (selon sa hauteur), et il est peint par-dessus les précédents. Le bord et la cassure de chaque disque
  restent donc visibles dans le nuage : ce sont les cercles signalés par Matt.

## Étape 1 · Deux profils

- `A.fast = !A.oldIOS`, calculé une fois au démarrage. Écrit dans le journal de diagnostic.
- Profil lent (iPad mini, iOS 12) : aucun changement de comportement. Tout ce qui suit est derrière `A.fast`,
  sauf l'étape 4 si sa mesure le permet.

## Étape 2 · Ciel en direct (profil rapide)

- Dans `show()` : avec `A.fast`, appeler `scene(false)` avant `render()` même quand `dir` est non nul, à la place
  de `panelFor()` + `skyLater()`.
- Vérifier que `SM.sky.apply()` accepte d'être rappelé pendant un fondu en cours (défilement de 5 villes en 1 s) :
  pas de fondus empilés, pas de couche laissée à mi-opacité. `SM.sky.busy` ne doit pas retarder le ciel en profil
  rapide.
- Sans données pour la ville (pas encore chargée) : le ciel se cale quand même sur l'heure solaire du lieu
  (`sceneOf` le fait déjà : jour ou nuit juste, météo par défaut), puis se corrige à l'arrivée des données.

## Étape 3 · Toutes les villes chargées (profil rapide)

- Avec `A.fast` : `loadAll()` 1,5 s après le premier affichage, puis à chaque échéance de `SM.REFRESH_MS`
  (15 min), et au retour sur l'app si des données sont périmées.
- Page cachée : ne rien charger (reprendre au retour).
- Ordre : les voisines de la ville affichée d'abord, puis le reste.
- Volume : 20 villes × 96 passages = environ 1 900 requêtes par jour en ouverture continue, sous la limite
  gratuite d'Open-Meteo (10 000 par jour). Regarder si la qualité de l'air suit `SM.AIR_REFRESH_MS` (ne pas la
  recharger plus souvent qu'aujourd'hui).

## Étape 4 · Nuages sans cercles

- Dans `paintCloud()`, remplacer la peinture disque par disque par un champ unique :
  1. densité de chaque disque avec une courbe lisse, sans cassure (par exemple `s = 1 - t`, puis `s*s*(3 - 2*s)`) ;
  2. réunion des disques sans bord : `d = 1 - Π(1 - d_i)` (ou somme bornée) ;
  3. couleur prise sur la hauteur du point dans le nuage (clair en haut, ombre en bas), et non par disque ;
  4. opacité finale = `d × alpha`.
- Garder la silhouette (mêmes `puffs`), les tailles `CW`/`CH` et la sortie PNG : rien d'autre ne change dans le
  moteur, aucune animation n'est touchée.
- Mesurer le temps de `paintCloud()` avant et après (journal `SM.diag`). Coût égal ou inférieur : pour les deux
  profils. Plus cher : profil rapide seulement, l'iPad garde le dessin actuel.
- Contrôle visuel : captures avant et après, agrandies, de jour (Marrakech couvert) et de nuit.

## Étape 5 · Vérifications

- iPhone simulé iOS 26.5 (735FD3CE…) et iOS 27 (641A8217…) : défilement rapide d'une ville de nuit vers une ville
  de jour, captures pendant le geste ; chaque ville traversée doit montrer son ciel.
- iPad simulé (7695ED9E…, iOS 26) avec profil lent forcé (drapeau d'essai local, retiré avant publication) :
  lignes `show …` du journal identiques à aujourd'hui (ciel après l'entrée de l'écran).
- Limite : aucun simulateur iOS 12. La vitesse réelle de l'iPad mini ne peut pas être mesurée ici ; le profil lent
  ne doit donc recevoir aucune ligne de code nouvelle sur son chemin, hors étape 4 si elle est plus rapide.
- `zsh tools/check.sh`, puis une seule livraison (correctif ou nouveauté selon monter.mjs), puis version en ligne.

## Hors plan (à décider par Matt)

- Ciel qui suit le doigt pendant le glissement (fondu progressif entre deux villes).
- Réglage manuel du profil dans les Réglages.
