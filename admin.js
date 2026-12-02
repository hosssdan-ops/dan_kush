/* Espace admin : photos, cadrage, visites, réglages. */
(function () {
  'use strict';

  var COTE_MAX = 2560;   // la photo est ramenée à 2560 px de grand côté avant l'envoi
  var QUALITE = 0.86;

  var csrf = document.querySelector('meta[name="csrf"]').getAttribute('content');
  var racine = document.getElementById('application');
  var etat = null;
  var jourChoisi = null;
  var zones = {};

  // ───────────────────────── Outils ─────────────────────────

  function h(nom, attributs) {
    var element = document.createElement(nom);
    Object.keys(attributs || {}).forEach(function (cle) {
      var valeur = attributs[cle];
      if (valeur === null || valeur === undefined || valeur === false) return;
      if (cle === 'class') element.className = valeur;
      else if (cle.slice(0, 2) === 'on') element.addEventListener(cle.slice(2), valeur);
      else element.setAttribute(cle, valeur === true ? '' : valeur);
    });
    for (var i = 2; i < arguments.length; i++) ajouter(element, arguments[i]);
    return element;
  }

  function ajouter(parent, enfant) {
    if (enfant === null || enfant === undefined || enfant === false) return;
    if (Array.isArray(enfant)) enfant.forEach(function (e) { ajouter(parent, e); });
    else parent.appendChild(typeof enfant === 'object' ? enfant : document.createTextNode(String(enfant)));
  }

  function vider(element) {
    while (element.firstChild) element.removeChild(element.firstChild);
    return element;
  }

  function nombre(n) { return Number(n).toLocaleString('fr-FR'); }

  function pluriel(n, mot) { return nombre(n) + ' ' + mot + (n >= 2 ? 's' : ''); }

  function poids(octets) {
    if (octets >= 1048576) return (octets / 1048576).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Mo';
    return Math.max(1, Math.round(octets / 1024)).toLocaleString('fr-FR') + ' Ko';
  }

  function dateDuJour(iso) {
    var p = iso.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]));
  }

  function jourCourt(iso) {
    return dateDuJour(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  }

  function jourLong(iso) {
    return dateDuJour(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  }

  function dateAjout(secondes) {
    return new Date(secondes * 1000).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  }

  function lire(reponse) {
    return reponse.json().catch(function () { return {}; }).then(function (donnees) {
      if (reponse.status === 401 && donnees.erreur === 'deconnecte') {
        window.location.href = '/';
        throw new Error('Votre session a expiré.');
      }
      if (!reponse.ok) throw new Error(donnees.message || 'Le site ne répond pas. Réessayez.');
      return donnees;
    });
  }

  function api(chemin, corps) {
    return fetch(chemin, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'X-Requested-With': 'fetch', 'X-CSRF': csrf, 'Content-Type': 'application/json' },
      body: JSON.stringify(corps || {})
    }).then(lire, function () {
      throw new Error('Connexion perdue. Vérifiez votre réseau puis réessayez.');
    });
  }

  // ───────────────────────── Préparation et envoi d'une photo ─────────────────────────

  // La photo est redessinée par le téléphone : bonne orientation, taille raisonnable,
  // et plus aucune donnée cachée (lieu de la prise de vue, modèle d'appareil).
  function preparer(fichier) {
    return new Promise(function (resoudre, rejeter) {
      var adresse = URL.createObjectURL(fichier);
      var image = new Image();
      image.onload = function () {
        try {
          var l = image.naturalWidth, ht = image.naturalHeight;
          var k = Math.min(1, COTE_MAX / Math.max(l, ht));
          var toile = document.createElement('canvas');
          toile.width = Math.max(1, Math.round(l * k));
          toile.height = Math.max(1, Math.round(ht * k));
          var dessin = toile.getContext('2d');
          dessin.fillStyle = '#ffffff';
          dessin.fillRect(0, 0, toile.width, toile.height);
          dessin.drawImage(image, 0, 0, toile.width, toile.height);
          var couleur = couleurMoyenne(toile);
          toile.toBlob(function (blob) {
            URL.revokeObjectURL(adresse);
            if (blob) resoudre({ blob: blob, couleur: couleur });
            else rejeter(new Error('Cette photo n’a pas pu être préparée. Essayez-en une autre.'));
          }, 'image/jpeg', QUALITE);
        } catch (e) {
          URL.revokeObjectURL(adresse);
          rejeter(new Error('Cette photo n’a pas pu être préparée. Essayez-en une autre.'));
        }
      };
      image.onerror = function () {
        URL.revokeObjectURL(adresse);
        rejeter(new Error('Ce fichier n’est pas une photo lisible. Choisissez une image JPEG, PNG ou HEIC.'));
      };
      image.src = adresse;
    });
  }

  // Couleur d'ensemble de la photo : elle habille la page pendant le chargement.
  function couleurMoyenne(toile) {
    try {
      var petit = document.createElement('canvas');
      petit.width = petit.height = 24;
      var dessin = petit.getContext('2d');
      dessin.drawImage(toile, 0, 0, 24, 24);
      var points = dessin.getImageData(0, 0, 24, 24).data;
      var r = 0, v = 0, b = 0, n = points.length / 4;
      for (var i = 0; i < points.length; i += 4) { r += points[i]; v += points[i + 1]; b += points[i + 2]; }
      return '#' + [r, v, b].map(function (c) {
        return ('0' + Math.round(c / n).toString(16)).slice(-2);
      }).join('');
    } catch (e) {
      return '#111111';
    }
  }

  function envoyer(chemin, photo, surAvancee) {
    return new Promise(function (resoudre, rejeter) {
      var x = new XMLHttpRequest();
      x.open('POST', chemin);
      x.setRequestHeader('X-Requested-With', 'fetch');
      x.setRequestHeader('X-CSRF', csrf);
      x.setRequestHeader('X-Couleur', photo.couleur);
      x.setRequestHeader('Content-Type', 'image/jpeg');
      x.upload.onprogress = function (e) {
        if (e.lengthComputable) surAvancee(e.loaded / e.total);
      };
      x.onload = function () {
        var donnees = {};
        try { donnees = JSON.parse(x.responseText); } catch (e) { /* réponse vide */ }
        if (x.status === 401 && donnees.erreur === 'deconnecte') { window.location.href = '/'; return; }
        if (x.status >= 200 && x.status < 300) resoudre(donnees);
        else rejeter(new Error(donnees.message || 'L’envoi a échoué. Réessayez.'));
      };
      x.onerror = function () { rejeter(new Error('Connexion perdue pendant l’envoi. Réessayez.')); };
      x.send(photo.blob);
    });
  }

  var envoiEnCours = false;

  function televerser(fichiers, idRemplacee) {
    if (envoiEnCours || !fichiers.length) return;
    envoiEnCours = true;
    dire('photos', '');
    var total = fichiers.length;
    var reussies = 0;
    var suite = Promise.resolve();

    fichiers.forEach(function (fichier, rang) {
      suite = suite.then(function () {
        var prefixe = total > 1 ? 'Photo ' + (rang + 1) + ' sur ' + total + ' : ' : '';
        avancee(prefixe + 'préparation…', 0);
        return preparer(fichier).then(function (photo) {
          var chemin = idRemplacee ? '/api/admin/photos/' + idRemplacee + '/remplacer' : '/api/admin/photos';
          return envoyer(chemin, photo, function (part) {
            avancee(prefixe + 'envoi… ' + Math.round(part * 100) + ' %', part);
          });
        }).then(function (nouvelEtat) {
          etat = nouvelEtat;
          reussies++;
          dessinerPhotos();
        });
      });
    });

    suite.then(function () {
      envoiEnCours = false;
      avancee(null);
      dessinerPhotos();
      dire('photos', idRemplacee ? 'Photo remplacée. Elle est déjà en ligne.'
        : (reussies > 1 ? reussies + ' photos ajoutées. Elles sont déjà en ligne.' : 'Photo ajoutée. Elle est déjà en ligne.'));
    }, function (erreur) {
      envoiEnCours = false;
      avancee(null);
      dessinerPhotos();
      dire('photos', erreur.message, true);
    });
  }

  function avancee(texte, part) {
    var zone = zones.envoi;
    if (texte === null) { zone.hidden = true; return; }
    zone.hidden = false;
    zone.querySelector('p').textContent = texte;
    zone.querySelector('.jauge span').style.width = Math.round((part || 0) * 100) + '%';
    zones.ajouter.disabled = true;
  }

  function dire(zone, texte, erreur) {
    var element = zones['message-' + zone];
    element.textContent = texte || '';
    element.className = 'message' + (erreur ? ' erreur' : (zone === 'photos' ? '' : ' ok'));
    element.setAttribute('role', erreur ? 'alert' : 'status');
  }

  // ───────────────────────── Structure de la page ─────────────────────────

  var choixAjout = h('input', { type: 'file', accept: 'image/*', multiple: true, class: 'hors-ecran', tabindex: '-1', 'aria-hidden': 'true' });
  var choixRemplacement = h('input', { type: 'file', accept: 'image/*', class: 'hors-ecran', tabindex: '-1', 'aria-hidden': 'true' });
  var idARemplacer = null;

  choixAjout.addEventListener('change', function () {
    var fichiers = Array.prototype.slice.call(choixAjout.files || []);
    choixAjout.value = '';
    televerser(fichiers, null);
  });
  choixRemplacement.addEventListener('change', function () {
    var fichiers = Array.prototype.slice.call(choixRemplacement.files || []);
    choixRemplacement.value = '';
    televerser(fichiers.slice(0, 1), idARemplacer);
  });

  function marque() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 22 22');
    svg.setAttribute('width', '22');
    svg.setAttribute('height', '22');
    svg.setAttribute('aria-hidden', 'true');
    var cadre = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    cadre.setAttribute('x', '1.5'); cadre.setAttribute('y', '3.5');
    cadre.setAttribute('width', '19'); cadre.setAttribute('height', '15');
    cadre.setAttribute('rx', '3'); cadre.setAttribute('fill', 'none');
    cadre.setAttribute('stroke', '#171717'); cadre.setAttribute('stroke-width', '2');
    var coin = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    coin.setAttribute('d', 'M13 3.5h4.5a3 3 0 0 1 3 3V11H13z'); // le coin en haut à droite : l'entrée de l'admin
    coin.setAttribute('fill', '#0e7c66');
    svg.appendChild(cadre);
    svg.appendChild(coin);
    return svg;
  }

  function construire() {
    vider(racine);
    zones.nom = h('span', {});
    zones.alerte = h('p', { class: 'alerte', role: 'status', hidden: true });
    zones.visites = h('section', { class: 'carte visites', 'aria-labelledby': 't-visites' });
    zones.photos = h('section', { class: 'carte photos', 'aria-labelledby': 't-photos' });
    zones.jours = h('section', { class: 'carte jours', 'aria-labelledby': 't-jours' });
    zones.reglages = h('section', { class: 'carte reglages', 'aria-labelledby': 't-reglages' });
    ajouter(racine, [
      h('header', { class: 'barre' },
        h('div', { class: 'barre-dans' },
          h('div', { class: 'marque' }, marque(), zones.nom),
          h('a', { class: 'lien', href: '/' }, 'Voir le site'))),
      h('main', { class: 'page' },
        h('div', { class: 'tete' }, h('h1', {}, 'Admin'), zones.alerte),
        zones.visites, zones.photos, zones.jours, zones.reglages),
      choixAjout, choixRemplacement
    ]);
  }

  function attente(largeur, hauteur) {
    var barre = h('span', { class: 'attente' });
    barre.style.width = largeur;
    barre.style.height = hauteur + 'px';
    return barre;
  }

  function dessinerAttente() {
    zones.nom.textContent = '';
    ajouter(vider(zones.visites), [
      h('div', { class: 'entete' }, h('h2', { id: 't-visites' }, 'Visites')),
      h('dl', { class: 'chiffres' },
        h('div', { class: 'principal' }, h('dt', {}, 'Visiteurs uniques'), h('dd', {}, attente('64px', 37))),
        h('div', {}, h('dt', {}, 'Visites au total'), h('dd', {}, attente('48px', 30))))
    ]);
    ajouter(vider(zones.photos), [
      h('div', { class: 'entete' }, h('h2', { id: 't-photos' }, 'Photos')),
      attente('100%', 180)
    ]);
    ajouter(vider(zones.jours), [
      h('div', { class: 'entete' }, h('h2', { id: 't-jours' }, 'Visiteurs par jour')),
      attente('100%', 132)
    ]);
    ajouter(vider(zones.reglages), [
      h('div', { class: 'entete' }, h('h2', { id: 't-reglages' }, 'Réglages')),
      attente('100%', 44)
    ]);
  }

  function dessinerPanne(message) {
    [zones.visites, zones.jours, zones.reglages].forEach(function (z) { z.hidden = true; });
    ajouter(vider(zones.photos), [
      h('div', { class: 'entete' }, h('h2', { id: 't-photos' }, 'Photos')),
      h('p', { class: 'message erreur', role: 'alert' }, message),
      h('button', { class: 'bouton borde', type: 'button', onclick: demarrer }, 'Réessayer')
    ]);
  }

  // ───────────────────────── Visites ─────────────────────────

  function dessinerVisites() {
    var v = etat.visites;
    var aujourdhui = v.jours[v.jours.length - 1];
    var depuis = v.debut ? 'depuis le ' + dateDuJour(v.debut).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : null;
    ajouter(vider(zones.visites), [
      h('div', { class: 'entete' },
        h('h2', { id: 't-visites' }, 'Visites'),
        depuis ? h('span', { class: 'gris' }, depuis) : null),
      h('dl', { class: 'chiffres' },
        h('div', { class: 'principal' }, h('dt', {}, 'Visiteurs uniques'), h('dd', {}, nombre(v.visiteurs))),
        h('div', {}, h('dt', {}, 'Visites au total'), h('dd', {}, nombre(v.visites)))),
      h('p', { class: 'jour' },
        v.visites === 0
          ? 'Personne n’est encore venu sur le site.'
          : 'Aujourd’hui : ' + pluriel(aujourdhui.visiteurs, 'visiteur') + ', ' + pluriel(aujourdhui.visites, 'visite') + '.'),
      h('p', { class: 'note' }, 'Un visiteur, c’est un appareil. Vos passages ne sont pas comptés sur un appareil connecté à l’admin.')
    ]);
  }

  function dessinerJours() {
    var jours = etat.visites.jours;
    if (!jourChoisi || !jours.some(function (j) { return j.jour === jourChoisi; })) {
      jourChoisi = jours[jours.length - 1].jour;
    }
    var maximum = Math.max.apply(null, jours.map(function (j) { return j.visiteurs; }));
    var detail = h('p', { class: 'detail', 'aria-live': 'polite' });
    var barres = h('div', { class: 'barres', role: 'group', 'aria-label': 'Visiteurs par jour' });

    function choisir(jour) {
      jourChoisi = jour.jour;
      Array.prototype.forEach.call(barres.children, function (bouton) {
        bouton.setAttribute('aria-pressed', bouton.getAttribute('data-jour') === jourChoisi ? 'true' : 'false');
      });
      var texte = jourLong(jour.jour);
      detail.textContent = texte.charAt(0).toUpperCase() + texte.slice(1) + ' : '
        + pluriel(jour.visiteurs, 'visiteur') + ', ' + pluriel(jour.visites, 'visite') + '.';
    }

    jours.forEach(function (jour) {
      var trait = h('i', {});
      trait.style.height = maximum ? Math.max(2, Math.round(jour.visiteurs / maximum * 100)) + '%' : '2px';
      if (!jour.visiteurs) trait.style.height = '2px';
      barres.appendChild(h('button', {
        type: 'button',
        class: jour.visiteurs ? '' : 'zero',
        'data-jour': jour.jour,
        'aria-pressed': 'false',
        'aria-label': jourLong(jour.jour) + ' : ' + pluriel(jour.visiteurs, 'visiteur') + ', ' + pluriel(jour.visites, 'visite'),
        onclick: function () { choisir(jour); }
      }, trait));
    });

    ajouter(vider(zones.jours), [
      h('div', { class: 'entete' },
        h('h2', { id: 't-jours' }, 'Visiteurs par jour'),
        h('span', { class: 'gris' }, jours.length + ' derniers jours')),
      detail,
      h('div', { class: 'graphique' },
        maximum ? h('div', { class: 'sommet' }, h('span', {}, nombre(maximum))) : null,
        barres),
      h('div', { class: 'axe' },
        h('span', {}, jourCourt(jours[0].jour)),
        h('span', {}, 'aujourd’hui'))
    ]);
    choisir(jours.filter(function (j) { return j.jour === jourChoisi; })[0]);
  }

  // ───────────────────────── Photos ─────────────────────────

  function apercus(photo) {
    function ecran(classe, legende) {
      var image = h('img', { src: photo.url, alt: '', loading: 'lazy', decoding: 'async' });
      image.style.objectPosition = photo.fx + '% ' + photo.fy + '%';
      var cadre = h('div', { class: 'ecran' }, image);
      cadre.style.backgroundColor = photo.couleur;
      return h('figure', { class: classe }, cadre, h('figcaption', {}, legende));
    }
    return h('div', { class: 'apercus' }, ecran('telephone', 'Téléphone'), ecran('ordinateur', 'Ordinateur'));
  }

  function dessinerPhotos() {
    var photos = etat.photos;
    var resume;
    if (!photos.length) resume = 'Aucune en ligne';
    else if (photos.length === 1) resume = '1 en ligne';
    else resume = photos.length + ' en ligne · ' + etat.secondes + ' s chacune';

    zones.ajouter = h('button', {
      class: 'bouton plein', type: 'button', disabled: envoiEnCours || photos.length >= etat.maximum,
      onclick: function () { choixAjout.click(); }
    }, 'Ajouter une photo');

    zones.envoi = h('div', { class: 'envoi', hidden: true },
      h('p', { role: 'status' }), h('div', { class: 'jauge' }, h('span', {})));
    var ancienMessage = zones['message-photos'];
    zones['message-photos'] = ancienMessage || h('p', { class: 'message', role: 'status' });

    var contenu;
    if (!photos.length) {
      contenu = h('p', { class: 'vide' }, 'Le site n’affiche aucune photo pour le moment. Ajoutez-en une depuis votre galerie ou votre appareil photo.');
    } else {
      contenu = h('ul', { class: 'liste' }, photos.map(function (photo, rang) {
        var nom = photos.length === 1 ? 'Photo du site' : 'Photo ' + (rang + 1) + ' sur ' + photos.length;
        return h('li', {},
          apercus(photo),
          h('div', {},
            h('div', { class: 'fiche' },
              h('strong', {}, nom),
              photos.length > 1 && rang === 0 ? h('span', {}, ', affichée en premier') : null,
              h('div', { class: 'gris' }, poids(photo.octets) + ' · ajoutée le ' + dateAjout(photo.ajoutee))),
            h('div', { class: 'gestes' },
              h('button', { class: 'bouton texte', type: 'button', disabled: envoiEnCours, 'aria-label': 'Remplacer : ' + nom,
                onclick: function () { idARemplacer = photo.id; choixRemplacement.click(); } }, 'Remplacer'),
              h('button', { class: 'bouton texte', type: 'button', 'aria-label': 'Cadrer : ' + nom,
                onclick: function () { ouvrirCadrage(photo); } }, 'Cadrer'),
              rang > 0 ? h('button', { class: 'bouton texte', type: 'button', 'aria-label': 'Mettre en premier : ' + nom,
                onclick: function () { geste(photo, 'premiere', 'Cette photo s’affiche maintenant en premier.'); } }, 'Mettre en premier') : null,
              h('button', { class: 'bouton texte danger', type: 'button', disabled: envoiEnCours, 'aria-label': 'Supprimer : ' + nom,
                onclick: function () { demanderSuppression(photo, nom); } }, 'Supprimer'))));
      }));
    }

    ajouter(vider(zones.photos), [
      h('div', { class: 'entete' },
        h('div', {}, h('h2', { id: 't-photos' }, 'Photos'), h('span', { class: 'gris' }, resume)),
        zones.ajouter),
      zones.envoi,
      zones['message-photos'],
      contenu,
      photos.length >= etat.maximum
        ? h('p', { class: 'indice' }, 'Le site contient ' + etat.maximum + ' photos, le maximum. Supprimez-en une pour en ajouter.')
        : null
    ]);
  }

  function geste(photo, action, message, corps) {
    dire('photos', '');
    return api('/api/admin/photos/' + photo.id + '/' + action, corps).then(function (nouvelEtat) {
      etat = nouvelEtat;
      dessinerPhotos();
      dire('photos', message);
    }, function (erreur) {
      dire('photos', erreur.message, true);
    });
  }

  // ───────────────────────── Fenêtres ─────────────────────────

  function ouvrir(fenetre) {
    document.body.appendChild(fenetre);
    fenetre.addEventListener('close', function () { fenetre.remove(); });
    fenetre.addEventListener('click', function (e) { if (e.target === fenetre) fenetre.close(); });
    fenetre.showModal();
    return fenetre;
  }

  function demanderSuppression(photo, nom) {
    var seule = etat.photos.length === 1;
    var fenetre = h('dialog', { class: 'feuille etroite', 'aria-labelledby': 't-suppression' },
      h('h2', { id: 't-suppression' }, 'Supprimer cette photo ?'),
      h('p', {}, seule
        ? 'C’est la seule photo du site : la page sera vide jusqu’à ce que vous en ajoutiez une autre.'
        : 'Elle disparaît du site tout de suite. Les autres photos restent en ligne.'),
      h('div', { class: 'fin' },
        h('button', { class: 'bouton borde', type: 'button', onclick: function () { fenetre.close(); } }, 'Garder'),
        h('button', { class: 'bouton plein', type: 'button', onclick: function () {
          fenetre.close();
          geste(photo, 'supprimer', 'Photo supprimée.');
        } }, 'Supprimer')));
    ouvrir(fenetre);
  }

  // Cadrage : on touche l'endroit de la photo qui doit rester visible sur tous les écrans.
  function ouvrirCadrage(photo) {
    var fx = photo.fx, fy = photo.fy;
    var point = h('span', { class: 'point' });
    var image = h('img', { src: photo.url, alt: 'La photo entière' });
    var cadre = h('div', {
      class: 'cadre', tabindex: '0', role: 'application',
      'aria-label': 'Photo entière. Touchez l’endroit à garder visible, ou déplacez le repère avec les flèches du clavier.'
    }, image, point);
    var vues = apercus(photo);
    var miniatures = vues.querySelectorAll('img');
    var erreur = h('p', { class: 'message erreur', role: 'alert' });

    function placer() {
      point.style.left = fx + '%';
      point.style.top = fy + '%';
      Array.prototype.forEach.call(miniatures, function (m) { m.style.objectPosition = fx + '% ' + fy + '%'; });
    }

    function viser(e) {
      var boite = cadre.getBoundingClientRect();
      fx = Math.min(100, Math.max(0, (e.clientX - boite.left) / boite.width * 100));
      fy = Math.min(100, Math.max(0, (e.clientY - boite.top) / boite.height * 100));
      placer();
    }

    var appui = false;
    cadre.addEventListener('pointerdown', function (e) {
      appui = true;
      if (cadre.setPointerCapture) cadre.setPointerCapture(e.pointerId);
      viser(e);
    });
    cadre.addEventListener('pointermove', function (e) { if (appui) viser(e); });
    cadre.addEventListener('pointerup', function () { appui = false; });
    cadre.addEventListener('pointercancel', function () { appui = false; });
    cadre.addEventListener('keydown', function (e) {
      var pas = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, -2], ArrowDown: [0, 2] }[e.key];
      if (!pas) return;
      e.preventDefault();
      fx = Math.min(100, Math.max(0, fx + pas[0]));
      fy = Math.min(100, Math.max(0, fy + pas[1]));
      placer();
    });

    var enregistrer = h('button', { class: 'bouton plein', type: 'button', onclick: function () {
      enregistrer.disabled = true;
      api('/api/admin/photos/' + photo.id + '/cadrage', { fx: fx, fy: fy }).then(function (nouvelEtat) {
        etat = nouvelEtat;
        fenetre.close();
        dessinerPhotos();
        dire('photos', 'Cadrage enregistré. Il est déjà en ligne.');
      }, function (e) {
        enregistrer.disabled = false;
        erreur.textContent = e.message;
      });
    } }, 'Enregistrer');

    var fenetre = h('dialog', { class: 'feuille', 'aria-labelledby': 't-cadrage' },
      h('h2', { id: 't-cadrage' }, 'Cadrer la photo'),
      h('p', {}, 'Touchez l’endroit qui doit rester visible sur tous les écrans.'),
      h('div', { class: 'cadrage' }, cadre),
      vues,
      erreur,
      h('div', { class: 'fin' },
        h('button', { class: 'bouton texte gauche', type: 'button', onclick: function () { fx = 50; fy = 50; placer(); } }, 'Recentrer'),
        h('button', { class: 'bouton borde', type: 'button', onclick: function () { fenetre.close(); } }, 'Annuler'),
        enregistrer));
    placer();
    ouvrir(fenetre);
  }

  // ───────────────────────── Réglages ─────────────────────────

  function dessinerReglages() {
    zones['message-titre'] = h('p', { class: 'message', role: 'status' });
    zones['message-code'] = h('p', { class: 'message', role: 'status' });

    var champTitre = h('input', { id: 'champ-titre', type: 'text', maxlength: '80', value: etat.titre, autocomplete: 'off', 'aria-describedby': 'indice-titre' });
    var formulaireTitre = h('form', { novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      api('/api/admin/titre', { titre: champTitre.value }).then(function (nouvelEtat) {
        etat = nouvelEtat;
        champTitre.value = etat.titre;
        zones.nom.textContent = etat.titre;
        dire('titre', 'Titre enregistré.');
      }, function (erreur) { dire('titre', erreur.message, true); });
    } },
      h('div', { class: 'champ' },
        h('label', { for: 'champ-titre' }, 'Titre du site'),
        champTitre,
        h('p', { class: 'indice', id: 'indice-titre' }, 'Il apparaît dans l’onglet du navigateur et quand vous partagez le lien.')),
      h('button', { class: 'bouton borde', type: 'submit' }, 'Enregistrer le titre'),
      zones['message-titre']);

    var actuel = h('input', { id: 'code-actuel', type: 'password', autocomplete: 'current-password', autocapitalize: 'off', spellcheck: 'false' });
    var nouveau = h('input', { id: 'code-nouveau', type: 'password', autocomplete: 'new-password', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'indice-code' });
    var formulaireCode = h('form', { novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      if (!actuel.value) { dire('code', 'Écrivez votre code actuel.', true); actuel.focus(); return; }
      if (nouveau.value.length < etat.longueur_code) {
        dire('code', 'Le nouveau code doit faire au moins ' + etat.longueur_code + ' caractères.', true);
        nouveau.focus();
        return;
      }
      api('/api/admin/code', { actuel: actuel.value, nouveau: nouveau.value }).then(function () {
        formulaireCode.reset();
        dire('code', 'Code changé. Les autres appareils ont été déconnectés.');
      }, function (erreur) { dire('code', erreur.message, true); });
    } },
      h('div', { class: 'champ' }, h('label', { for: 'code-actuel' }, 'Code actuel'), actuel),
      h('div', { class: 'champ' },
        h('label', { for: 'code-nouveau' }, 'Nouveau code'),
        nouveau,
        h('p', { class: 'indice', id: 'indice-code' }, 'Au moins ' + etat.longueur_code + ' caractères.')),
      h('button', { class: 'bouton borde', type: 'submit' }, 'Changer le code'),
      zones['message-code']);

    var sortie = h('div', { class: 'sortie' },
      h('p', {}, 'Pour revenir ici : touchez 6 fois rapidement le coin en haut à droite du site.'),
      h('button', { class: 'bouton borde', type: 'button', onclick: function () {
        api('/api/deconnexion').then(function () { window.location.href = '/'; }, function () { window.location.href = '/'; });
      } }, 'Se déconnecter'));

    ajouter(vider(zones.reglages), [
      h('div', { class: 'entete' }, h('h2', { id: 't-reglages' }, 'Réglages')),
      formulaireTitre, formulaireCode, sortie
    ]);
  }

  // ───────────────────────── Démarrage ─────────────────────────

  function demarrer() {
    [zones.visites, zones.jours, zones.reglages].forEach(function (z) { z.hidden = false; });
    dessinerAttente();
    api('/api/admin/etat').then(function (nouvelEtat) {
      etat = nouvelEtat;
      zones.nom.textContent = etat.titre;
      zones.alerte.hidden = !etat.ephemere;
      zones.alerte.textContent = etat.ephemere
        ? 'Cet hébergement ne conserve rien : les photos et le compteur sont effacés à chaque redémarrage du site. Pour les garder, ajoutez un disque (voir le fichier README).'
        : '';
      dessinerVisites();
      dessinerPhotos();
      dessinerJours();
      dessinerReglages();
    }, function (erreur) {
      dessinerPanne(erreur.message);
    });
  }

  // Les visites se mettent à jour quand vous revenez sur l'onglet.
  document.addEventListener('visibilitychange', function () {
    if (document.hidden || !etat || envoiEnCours || document.querySelector('dialog[open]')) return;
    api('/api/admin/etat').then(function (nouvelEtat) {
      etat.visites = nouvelEtat.visites;
      dessinerVisites();
      dessinerJours();
    }, function () {});
  });

  construire();
  demarrer();
})();
