/* Page publique : diaporama, compteur de visites et accès secret à l'admin. */
(function () {
  'use strict';

  var scene = document.getElementById('scene');
  var porte = document.getElementById('porte');
  var EN_TETES = { 'X-Requested-With': 'fetch', 'Content-Type': 'application/json' };

  // ───────────── Compteur : une visite par ouverture de la page ─────────────
  try {
    fetch('/api/visite', { method: 'POST', headers: EN_TETES, body: '{}', keepalive: true })
      .catch(function () {});
  } catch (e) { /* vieux navigateur : la photo s'affiche quand même */ }

  // ───────────── Diaporama (seulement s'il y a plusieurs photos) ─────────────
  var photos = Array.prototype.slice.call(scene.querySelectorAll('.photo'));
  var secondes = Number(scene.getAttribute('data-secondes')) || 6;
  var courante = 0;
  var demande = 0;
  var minuterie = null;
  var theme = document.querySelector('meta[name="theme-color"]');

  function charger(i) {
    var image = photos[i];
    var source = image.getAttribute('data-src');
    if (source) {
      image.removeAttribute('data-src');
      image.src = source;
    }
    return image;
  }

  function prete(image) {
    if (image.decode) return image.decode().catch(function () {});
    return new Promise(function (resoudre) {
      if (image.complete) return resoudre();
      image.addEventListener('load', resoudre, { once: true });
      image.addEventListener('error', resoudre, { once: true });
    });
  }

  function montrer(i) {
    if (photos.length < 2) return;
    i = (i + photos.length) % photos.length;
    if (i === courante) return;
    var numero = ++demande;
    var image = charger(i);
    prete(image).then(function () {
      if (numero !== demande) return; // une autre photo a été demandée entre-temps
      photos[courante].classList.remove('visible');
      image.classList.add('visible');
      courante = i;
      var couleur = image.getAttribute('data-couleur');
      if (couleur && theme) theme.setAttribute('content', couleur);
      charger((i + 1) % photos.length); // la suivante se charge d'avance
      programmer();
    });
  }

  function programmer() {
    clearTimeout(minuterie);
    if (photos.length < 2 || document.hidden || porte.open) return;
    minuterie = setTimeout(function () { montrer(courante + 1); }, secondes * 1000);
  }

  if (photos.length > 1) {
    charger(1);
    programmer();
    document.addEventListener('visibilitychange', programmer);

    // Un toucher passe à la photo suivante ; un glissement va à la suivante ou à la précédente.
    var depart = null;
    scene.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      depart = { x: e.clientX, y: e.clientY, t: e.timeStamp };
    });
    scene.addEventListener('pointerup', function (e) {
      if (!depart) return;
      var dx = e.clientX - depart.x;
      var dy = e.clientY - depart.y;
      var duree = e.timeStamp - depart.t;
      depart = null;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) {
        montrer(courante + (dx < 0 ? 1 : -1));
      } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10 && duree < 500) {
        montrer(courante + 1);
      }
    });
    scene.addEventListener('pointercancel', function () { depart = null; });
    document.addEventListener('keydown', function (e) {
      if (porte.open) return;
      if (e.key === 'ArrowRight' || e.key === ' ') montrer(courante + 1);
      if (e.key === 'ArrowLeft') montrer(courante - 1);
    });
  }

  // ───────────── Accès secret : 6 touches rapides dans le coin en haut à droite ─────────────
  var TOUCHES = 6;
  var ECART_MAX = 600; // millisecondes entre deux touches
  var coin = document.getElementById('coin');
  var compte = 0;
  var derniere = 0;

  coin.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    compte = (e.timeStamp - derniere <= ECART_MAX) ? compte + 1 : 1;
    derniere = e.timeStamp;
    if (compte >= TOUCHES) {
      compte = 0;
      ouvrirPorte();
    }
  });
  coin.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  // ───────────── Demande du code ─────────────
  var formulaire = document.getElementById('porte-formulaire');
  var titre = document.getElementById('porte-titre');
  var aide = document.getElementById('porte-aide');
  var etiquette = document.getElementById('porte-etiquette');
  var champ = document.getElementById('porte-code');
  var blocConfirmation = document.getElementById('porte-bloc-confirmation');
  var confirmation = document.getElementById('porte-confirmation');
  var erreur = document.getElementById('porte-erreur');
  var valider = document.getElementById('porte-valider');
  var creation = false;
  var longueur = 6;
  var ouverture = false;

  function direErreur(message) {
    erreur.textContent = message || '';
    erreur.hidden = !message;
  }

  function ouvrirPorte() {
    if (porte.open || ouverture) return;
    ouverture = true;
    fetch('/api/session', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (session) {
        if (session.connecte) {
          window.location.href = '/admin';
          return;
        }
        longueur = session.longueur_code || 6;
        preparer(!session.code_defini);
        afficher();
      })
      .catch(function () {
        preparer(false);
        afficher();
        direErreur('Connexion impossible. Vérifiez votre réseau puis réessayez.');
      })
      .then(function () { ouverture = false; });
  }

  function preparer(premiereFois) {
    creation = premiereFois;
    formulaire.reset();
    direErreur('');
    blocConfirmation.hidden = !creation;
    if (creation) {
      titre.textContent = 'Choisissez votre code';
      aide.textContent = 'Il vous sera demandé pour entrer dans l’admin. Au moins ' + longueur + ' caractères.';
      etiquette.textContent = 'Nouveau code';
      champ.setAttribute('autocomplete', 'new-password');
      valider.textContent = 'Créer le code';
    } else {
      titre.textContent = 'Code d’accès';
      aide.textContent = '';
      etiquette.textContent = 'Votre code';
      champ.setAttribute('autocomplete', 'current-password');
      valider.textContent = 'Entrer';
    }
  }

  function afficher() {
    clearTimeout(minuterie);
    if (porte.showModal) porte.showModal(); else porte.setAttribute('open', '');
    champ.focus();
  }

  function fermer() {
    if (porte.close) porte.close(); else porte.removeAttribute('open');
  }

  document.getElementById('porte-fermer').addEventListener('click', fermer);
  porte.addEventListener('close', programmer);
  porte.addEventListener('click', function (e) {
    if (e.target === porte) fermer(); // toucher en dehors de la fenêtre
  });

  formulaire.addEventListener('submit', function (e) {
    e.preventDefault();
    var code = champ.value;
    if (!code) {
      direErreur('Écrivez votre code.');
      champ.focus();
      return;
    }
    if (creation && code.length < longueur) {
      direErreur('Le code doit faire au moins ' + longueur + ' caractères.');
      champ.focus();
      return;
    }
    if (creation && code !== confirmation.value) {
      direErreur('Les deux codes ne sont pas identiques.');
      confirmation.focus();
      return;
    }
    direErreur('');
    var libelle = valider.textContent;
    valider.disabled = true;
    valider.textContent = 'Vérification…';

    fetch(creation ? '/api/creer-code' : '/api/connexion', {
      method: 'POST',
      credentials: 'same-origin',
      headers: EN_TETES,
      body: JSON.stringify({ code: code })
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (r.ok) {
            window.location.href = '/admin';
            return;
          }
          if (d.erreur === 'deja_defini') {
            preparer(false);
            direErreur('Un code existe déjà. Entrez-le pour continuer.');
          } else {
            direErreur(d.message || 'Le site ne répond pas. Réessayez.');
          }
          valider.disabled = false;
          valider.textContent = creation ? 'Créer le code' : 'Entrer';
          champ.select();
        });
      })
      .catch(function () {
        direErreur('Connexion impossible. Vérifiez votre réseau puis réessayez.');
        valider.disabled = false;
        valider.textContent = libelle;
      });
  });
})();
