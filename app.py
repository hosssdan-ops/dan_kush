#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Photo plein écran — un site qui affiche vos photos sur toute la page.

Tout le serveur tient dans ce fichier et n'utilise que Python (rien à installer).

  Lancer sur votre ordinateur :   python3 app.py
  Oublié le code admin ?          python3 app.py reset-code

Sur un hébergeur (Render, PythonAnywhere, etc.), l'objet à utiliser s'appelle `application`.
"""

import hashlib
import hmac
import html
import json
import os
import re
import secrets
import sqlite3
import sys
import time
from datetime import datetime, timedelta, timezone

# ───────────────────────── Réglages (modifiables sans risque) ─────────────────────────

# Fuseau horaire utilisé pour découper les visites par jour.
FUSEAU = os.environ.get("FUSEAU", "Africa/Casablanca")

# Durée d'affichage de chaque photo quand il y en a plusieurs (en secondes).
SECONDES_PAR_PHOTO = 6

# Une même personne qui revient après ce délai compte pour une nouvelle visite (en minutes).
MINUTES_ENTRE_DEUX_VISITES = 30

# Taille maximale d'une photo reçue (le téléphone la réduit avant l'envoi, donc large marge).
TAILLE_MAX_PHOTO = 15 * 1024 * 1024

# Nombre maximal de photos sur le site.
NOMBRE_MAX_PHOTOS = 30

# Longueur minimale du code admin.
LONGUEUR_MIN_CODE = 6

# Protection contre les essais de code : 5 erreurs par appareil, 40 au total, sur 15 minutes.
ESSAIS_MAX_PAR_ADRESSE = 5
ESSAIS_MAX_AU_TOTAL = 40
MINUTES_DE_BLOCAGE = 15

# Durée pendant laquelle un appareil reste connecté à l'admin (en jours).
JOURS_DE_SESSION = 30

# ───────────────────────────────────── Emplacements ─────────────────────────────────────

ICI = os.path.dirname(os.path.abspath(__file__))
DOSSIER_DONNEES = os.environ.get("DATA_DIR") or os.path.join(ICI, "data")
DOSSIER_PHOTOS = os.path.join(DOSSIER_DONNEES, "photos")
FICHIER_BASE = os.path.join(DOSSIER_DONNEES, "site.sqlite")
DOSSIER_STATIQUE = os.path.join(ICI, "static")

TITRE_PAR_DEFAUT = "Photo"
ITERATIONS_PBKDF2 = 600_000

ROBOTS = re.compile(
    r"bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|headless|"
    r"lighthouse|pingdom|uptime|monitor|curl|wget|python|scrapy|httpclient|okhttp|go-http",
    re.I,
)
NOM_PHOTO = re.compile(r"^[a-f0-9]{24}\.(jpg|png|webp)$")
COULEUR = re.compile(r"^#[0-9a-f]{6}$")

TYPES_STATIQUES = {
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
}
TYPES_PHOTOS = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}

try:
    from zoneinfo import ZoneInfo

    _FUSEAU = ZoneInfo(FUSEAU)
except Exception:  # fuseau introuvable sur ce système : heure du Maroc (UTC+1)
    _FUSEAU = timezone(timedelta(hours=1))


# ─────────────────────────────────────── Base ───────────────────────────────────────

SCHEMA = """
CREATE TABLE IF NOT EXISTS reglages (cle TEXT PRIMARY KEY, valeur TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS photos (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    fichier TEXT NOT NULL,
    octets  INTEGER NOT NULL,
    couleur TEXT NOT NULL DEFAULT '#111111',
    fx      REAL NOT NULL DEFAULT 50,
    fy      REAL NOT NULL DEFAULT 50,
    rang    INTEGER NOT NULL,
    ajoutee INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
    jeton  TEXT PRIMARY KEY,
    csrf   TEXT NOT NULL,
    expire INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS essais (adresse TEXT NOT NULL, quand INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS visites (
    jour     TEXT NOT NULL,
    visiteur TEXT NOT NULL,
    nombre   INTEGER NOT NULL,
    derniere INTEGER NOT NULL,
    PRIMARY KEY (jour, visiteur)
);
"""

_base_prete = False


def base():
    """Ouvre la base (et la crée au premier lancement)."""
    global _base_prete
    if not _base_prete:
        os.makedirs(DOSSIER_PHOTOS, exist_ok=True)
    cx = sqlite3.connect(FICHIER_BASE, timeout=15)
    cx.row_factory = sqlite3.Row
    if not _base_prete:
        with cx:
            cx.executescript(SCHEMA)
            cx.execute(
                "INSERT OR IGNORE INTO reglages (cle, valeur) VALUES ('secret', ?)",
                (secrets.token_hex(32),),
            )
        _base_prete = True
    return cx


def lire_reglage(cx, cle, defaut=None):
    ligne = cx.execute("SELECT valeur FROM reglages WHERE cle = ?", (cle,)).fetchone()
    return ligne["valeur"] if ligne else defaut


def ecrire_reglage(cx, cle, valeur):
    cx.execute("INSERT OR REPLACE INTO reglages (cle, valeur) VALUES (?, ?)", (cle, valeur))


# ─────────────────────────────────── Code admin ───────────────────────────────────


def hacher_code(code, sel=None, iterations=ITERATIONS_PBKDF2):
    sel = sel or secrets.token_hex(16)
    empreinte = hashlib.pbkdf2_hmac("sha256", code.encode("utf-8"), bytes.fromhex(sel), iterations)
    return "pbkdf2_sha256${}${}${}".format(iterations, sel, empreinte.hex())


def code_correct(code, enregistre):
    try:
        _, iterations, sel, attendu = enregistre.split("$")
        calcule = hacher_code(code, sel, int(iterations)).split("$")[3]
    except (ValueError, AttributeError):
        return False
    return hmac.compare_digest(calcule, attendu)


def empreinte(texte):
    return hashlib.sha256(texte.encode("utf-8")).hexdigest()


# ─────────────────────────────── Requête et réponse ───────────────────────────────


class Requete:
    def __init__(self, environ):
        self.environ = environ
        self.methode = environ.get("REQUEST_METHOD", "GET").upper()
        self.chemin = environ.get("PATH_INFO", "/") or "/"
        self._cookies = None

    def entete(self, nom):
        return self.environ.get("HTTP_" + nom.upper().replace("-", "_"), "")

    @property
    def https(self):
        proto = self.entete("X-Forwarded-Proto").split(",")[0].strip().lower()
        return (proto or self.environ.get("wsgi.url_scheme", "http")) == "https"

    @property
    def origine(self):
        hote = self.entete("Host") or self.environ.get("SERVER_NAME", "localhost")
        return ("https" if self.https else "http") + "://" + hote

    @property
    def adresse(self):
        """Adresse du visiteur. Derrière un hébergeur, elle arrive dans un en-tête transmis."""
        directe = self.environ.get("REMOTE_ADDR", "") or ""
        transmise = [p.strip() for p in self.entete("X-Forwarded-For").split(",") if p.strip()]
        fiable = self.entete("CF-Connecting-IP").strip() or self.entete("True-Client-IP").strip()
        locale = (
            directe in ("", "::1")
            or directe.startswith(("127.", "10.", "192.168.", "169.254.", "fc", "fd", "fe80"))
            or re.match(r"^172\.(1[6-9]|2\d|3[01])\.", directe) is not None
        )
        # Ces en-têtes ne sont crus que si la requête arrive par le relais de l'hébergeur.
        if locale and fiable:
            return fiable[:64]
        if locale and transmise:
            return transmise[0][:64]
        return directe or "inconnue"

    def cookie(self, nom):
        if self._cookies is None:
            self._cookies = {}
            for morceau in self.entete("Cookie").split(";"):
                if "=" in morceau:
                    cle, valeur = morceau.split("=", 1)
                    self._cookies[cle.strip()] = valeur.strip()
        return self._cookies.get(nom, "")

    def corps(self, limite):
        try:
            longueur = int(self.environ.get("CONTENT_LENGTH") or 0)
        except ValueError:
            longueur = 0
        if longueur <= 0:
            return b""
        if longueur > limite:
            raise Erreur(413, "trop_lourd", "Ce fichier est trop lourd.")
        return self.environ["wsgi.input"].read(longueur)

    def json(self):
        try:
            donnees = json.loads(self.corps(20_000).decode("utf-8") or "{}")
        except (ValueError, UnicodeDecodeError):
            raise Erreur(400, "requete", "Requête illisible.")
        if not isinstance(donnees, dict):
            raise Erreur(400, "requete", "Requête illisible.")
        return donnees


class Erreur(Exception):
    def __init__(self, statut, code, message, **plus):
        super().__init__(message)
        self.statut, self.code, self.message, self.plus = statut, code, message, plus


STATUTS = {
    200: "200 OK", 204: "204 No Content", 302: "302 Found", 304: "304 Not Modified",
    400: "400 Bad Request", 401: "401 Unauthorized", 403: "403 Forbidden",
    404: "404 Not Found", 405: "405 Method Not Allowed", 409: "409 Conflict",
    413: "413 Payload Too Large", 415: "415 Unsupported Media Type",
    429: "429 Too Many Requests", 500: "500 Internal Server Error",
}


def reponse(statut, corps=b"", type_contenu="text/plain; charset=utf-8", entetes=None):
    if isinstance(corps, str):
        corps = corps.encode("utf-8")
    liste = [("Content-Type", type_contenu), ("Content-Length", str(len(corps)))]
    liste += entetes or []
    return statut, liste, corps


def reponse_json(donnees, statut=200, entetes=None):
    base_entetes = [("Cache-Control", "no-store"), ("X-Robots-Tag", "noindex")]
    return reponse(
        statut,
        json.dumps(donnees, ensure_ascii=False),
        "application/json; charset=utf-8",
        base_entetes + (entetes or []),
    )


def redirection(vers):
    return reponse(302, "", entetes=[("Location", vers), ("Cache-Control", "no-store")])


# ───────────────────────────────────── Session ─────────────────────────────────────


def session_en_cours(cx, requete):
    jeton = requete.cookie("session")
    if not jeton:
        return None
    ligne = cx.execute(
        "SELECT jeton, csrf, expire FROM sessions WHERE jeton = ?", (empreinte(jeton),)
    ).fetchone()
    if not ligne or ligne["expire"] < time.time():
        return None
    return ligne


def ouvrir_session(cx, requete):
    jeton, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(24)
    duree = JOURS_DE_SESSION * 86400
    cx.execute("DELETE FROM sessions WHERE expire < ?", (int(time.time()),))
    cx.execute(
        "INSERT INTO sessions (jeton, csrf, expire) VALUES (?, ?, ?)",
        (empreinte(jeton), csrf, int(time.time()) + duree),
    )
    return cookie_session(requete, jeton, duree)


def cookie_session(requete, valeur, duree):
    morceaux = ["session=" + valeur, "Path=/", "Max-Age=" + str(duree), "HttpOnly", "SameSite=Strict"]
    if requete.https:
        morceaux.append("Secure")
    return ("Set-Cookie", "; ".join(morceaux))


def exiger_admin(cx, requete):
    session = session_en_cours(cx, requete)
    if not session:
        raise Erreur(401, "deconnecte", "Votre session a expiré.")
    if not hmac.compare_digest(requete.entete("X-CSRF"), session["csrf"]):
        raise Erreur(403, "jeton", "Rechargez la page puis réessayez.")
    return session


# ─────────────────────────────── Essais de code (anti-devinette) ───────────────────────────────


def secondes_de_blocage(cx, adresse):
    depuis = int(time.time()) - MINUTES_DE_BLOCAGE * 60
    cx.execute("DELETE FROM essais WHERE quand < ?", (depuis,))
    siens = cx.execute(
        "SELECT COUNT(*) AS n, MIN(quand) AS premier FROM essais WHERE adresse = ?", (adresse,)
    ).fetchone()
    tous = cx.execute("SELECT COUNT(*) AS n, MIN(quand) AS premier FROM essais").fetchone()
    if siens["n"] >= ESSAIS_MAX_PAR_ADRESSE:
        return max(1, siens["premier"] + MINUTES_DE_BLOCAGE * 60 - int(time.time()))
    if tous["n"] >= ESSAIS_MAX_AU_TOTAL:
        return max(1, tous["premier"] + MINUTES_DE_BLOCAGE * 60 - int(time.time()))
    return 0


def verifier_format_code(code):
    if not isinstance(code, str) or len(code) < LONGUEUR_MIN_CODE:
        raise Erreur(
            400, "code_court",
            "Le code doit faire au moins {} caractères.".format(LONGUEUR_MIN_CODE),
        )
    if len(code) > 200:
        raise Erreur(400, "code_long", "Ce code est trop long.")


# ───────────────────────────────────── Photos ─────────────────────────────────────


def extension_image(octets):
    """Reconnaît une vraie image d'après ses premiers octets (pas d'après son nom)."""
    if octets[:3] == b"\xff\xd8\xff":
        return "jpg"
    if octets[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    if octets[:4] == b"RIFF" and octets[8:12] == b"WEBP":
        return "webp"
    return None


def enregistrer_fichier(requete):
    octets = requete.corps(TAILLE_MAX_PHOTO)
    if not octets:
        raise Erreur(400, "vide", "Aucune photo reçue.")
    extension = extension_image(octets)
    if not extension:
        raise Erreur(415, "format", "Ce fichier n’est pas une photo JPEG, PNG ou WebP.")
    nom = secrets.token_hex(12) + "." + extension
    chemin = os.path.join(DOSSIER_PHOTOS, nom)
    with open(chemin + ".part", "wb") as fichier:
        fichier.write(octets)
    os.replace(chemin + ".part", chemin)
    couleur = requete.entete("X-Couleur").lower()
    return nom, len(octets), couleur if COULEUR.match(couleur) else "#111111"


def effacer_fichier(nom):
    if NOM_PHOTO.match(nom or ""):
        try:
            os.remove(os.path.join(DOSSIER_PHOTOS, nom))
        except OSError:
            pass


def liste_photos(cx):
    lignes = cx.execute("SELECT * FROM photos ORDER BY rang, id").fetchall()
    return [
        {
            "id": l["id"], "url": "/photos/" + l["fichier"], "octets": l["octets"],
            "couleur": l["couleur"], "fx": l["fx"], "fy": l["fy"], "ajoutee": l["ajoutee"],
        }
        for l in lignes
    ]


def photo_ou_404(cx, identifiant):
    ligne = cx.execute("SELECT * FROM photos WHERE id = ?", (identifiant,)).fetchone()
    if not ligne:
        raise Erreur(404, "introuvable", "Cette photo n’existe plus.")
    return ligne


# ───────────────────────────────────── Visites ─────────────────────────────────────


def aujourdhui():
    return datetime.now(_FUSEAU).date()


def compter_visite(cx, requete):
    agent = requete.entete("User-Agent")
    if not agent or ROBOTS.search(agent):
        return
    secret = lire_reglage(cx, "secret", "")
    # On ne garde jamais l'adresse du visiteur : seulement une empreinte impossible à inverser.
    visiteur = empreinte(secret + "|" + requete.adresse + "|" + agent)[:20]
    jour, maintenant = aujourdhui().isoformat(), int(time.time())
    ligne = cx.execute(
        "SELECT nombre, derniere FROM visites WHERE jour = ? AND visiteur = ?", (jour, visiteur)
    ).fetchone()
    if not ligne:
        cx.execute(
            "INSERT INTO visites (jour, visiteur, nombre, derniere) VALUES (?, ?, 1, ?)",
            (jour, visiteur, maintenant),
        )
    elif maintenant - ligne["derniere"] >= MINUTES_ENTRE_DEUX_VISITES * 60:
        cx.execute(
            "UPDATE visites SET nombre = nombre + 1, derniere = ? WHERE jour = ? AND visiteur = ?",
            (maintenant, jour, visiteur),
        )
    else:
        cx.execute(
            "UPDATE visites SET derniere = ? WHERE jour = ? AND visiteur = ?",
            (maintenant, jour, visiteur),
        )


def statistiques(cx, nombre_de_jours=14):
    total = cx.execute(
        "SELECT COUNT(DISTINCT visiteur) AS visiteurs, COALESCE(SUM(nombre), 0) AS visites, "
        "MIN(jour) AS debut FROM visites"
    ).fetchone()
    fin = aujourdhui()
    par_jour = {
        l["jour"]: l
        for l in cx.execute(
            "SELECT jour, COUNT(*) AS visiteurs, SUM(nombre) AS visites FROM visites "
            "WHERE jour >= ? GROUP BY jour",
            ((fin - timedelta(days=nombre_de_jours - 1)).isoformat(),),
        )
    }
    jours = []
    for recul in range(nombre_de_jours - 1, -1, -1):
        jour = (fin - timedelta(days=recul)).isoformat()
        ligne = par_jour.get(jour)
        jours.append({
            "jour": jour,
            "visiteurs": ligne["visiteurs"] if ligne else 0,
            "visites": ligne["visites"] if ligne else 0,
        })
    return {
        "visiteurs": total["visiteurs"],
        "visites": total["visites"],
        "debut": total["debut"],
        "jours": jours,
    }


# ────────────────────────────────────── Pages ──────────────────────────────────────


FICHIERS_STATIQUES = ("site.css", "site.js", "admin.css", "admin.js")


def dossier_statique(nom):
    """Dossier où se trouve un fichier du site : `static/`, ou à défaut à côté de app.py.

    Le second cas arrive quand les fichiers ont été déposés « à plat » chez l'hébergeur,
    sans leur dossier `static`. Seuls les quatre fichiers attendus sont servis.
    """
    if nom not in FICHIERS_STATIQUES:
        return None
    for dossier in (DOSSIER_STATIQUE, ICI):
        if os.path.isfile(os.path.join(dossier, nom)):
            return dossier
    return None


def version(fichier):
    try:
        return str(int(os.path.getmtime(os.path.join(dossier_statique(fichier) or DOSSIER_STATIQUE, fichier))))
    except OSError:
        return "0"


def entetes_page(nonce=None):
    styles = "'self'" + (" 'nonce-{}'".format(nonce) if nonce else "")
    return [
        ("Cache-Control", "no-cache"),
        ("Content-Security-Policy",
         "default-src 'self'; img-src 'self' blob: data:; style-src {}; script-src 'self'; "
         "base-uri 'none'; form-action 'self'; frame-ancestors 'none'".format(styles)),
        ("X-Frame-Options", "DENY"),
        ("Referrer-Policy", "same-origin"),
    ]


def page_publique(cx, requete):
    photos = liste_photos(cx)
    titre = html.escape(lire_reglage(cx, "titre", TITRE_PAR_DEFAUT))
    nonce = secrets.token_urlsafe(16)
    fond = photos[0]["couleur"] if photos else "#111111"

    regles = ["html,body{background:%s}" % fond]
    images = []
    for rang, photo in enumerate(photos):
        regles.append(
            "#photo-%d{object-position:%.2f%% %.2f%%;background:%s}"
            % (photo["id"], photo["fx"], photo["fy"], photo["couleur"])
        )
        if rang == 0:
            images.append(
                '<img class="photo visible" id="photo-%d" src="%s" alt="%s" '
                'data-couleur="%s" decoding="async" fetchpriority="high" draggable="false">'
                % (photo["id"], photo["url"], titre, photo["couleur"])
            )
        else:
            images.append(
                '<img class="photo" id="photo-%d" data-src="%s" alt="" data-couleur="%s" '
                'decoding="async" draggable="false">'
                % (photo["id"], photo["url"], photo["couleur"])
            )

    partage = ""
    if photos:
        partage = (
            '<link rel="preload" as="image" href="{0}">\n'
            '<meta property="og:image" content="{1}{0}">\n'
            '<meta name="twitter:card" content="summary_large_image">'
        ).format(photos[0]["url"], html.escape(requete.origine))

    vide = "" if photos else '<p class="vide">Aucune photo pour le moment.</p>'

    corps = """<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>{titre}</title>
<meta property="og:title" content="{titre}">
<meta name="theme-color" content="{fond}">
{partage}
<link rel="stylesheet" href="/static/site.css?v={v_css}">
<style nonce="{nonce}">{regles}</style>
</head>
<body>
<main class="scene" id="scene" data-secondes="{secondes}">
<h1 class="hors-ecran">{titre}</h1>
{images}
{vide}
</main>

<div id="coin" aria-hidden="true"></div>

<dialog id="porte" aria-labelledby="porte-titre">
  <form id="porte-formulaire" novalidate>
    <h2 id="porte-titre">Code d’accès</h2>
    <p id="porte-aide" class="aide"></p>
    <label for="porte-code" id="porte-etiquette">Votre code</label>
    <input id="porte-code" name="code" type="password" autocomplete="current-password"
           autocapitalize="off" autocorrect="off" spellcheck="false" required>
    <div id="porte-bloc-confirmation" hidden>
      <label for="porte-confirmation">Le même code, une seconde fois</label>
      <input id="porte-confirmation" name="confirmation" type="password" autocomplete="new-password"
             autocapitalize="off" autocorrect="off" spellcheck="false">
    </div>
    <p id="porte-erreur" class="erreur" role="alert" hidden></p>
    <div class="actions">
      <button type="button" id="porte-fermer" class="bouton discret">Fermer</button>
      <button type="submit" id="porte-valider" class="bouton plein">Entrer</button>
    </div>
  </form>
</dialog>

<script src="/static/site.js?v={v_js}" defer></script>
</body>
</html>
""".format(
        titre=titre, fond=fond, partage=partage, nonce=nonce, regles="".join(regles),
        secondes=SECONDES_PAR_PHOTO, images="\n".join(images), vide=vide,
        v_css=version("site.css"), v_js=version("site.js"),
    )
    return reponse(200, corps, "text/html; charset=utf-8", entetes_page(nonce))


def page_admin(cx, requete):
    session = session_en_cours(cx, requete)
    if not session:
        return redirection("/")
    corps = """<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="csrf" content="{csrf}">
<meta name="theme-color" content="#f5f5f3">
<title>Admin</title>
<link rel="stylesheet" href="/static/admin.css?v={v_css}">
</head>
<body>
<div id="application"></div>
<noscript><p class="sans-script">Cette page a besoin de JavaScript.</p></noscript>
<script src="/static/admin.js?v={v_js}" defer></script>
</body>
</html>
""".format(csrf=html.escape(session["csrf"]), v_css=version("admin.css"), v_js=version("admin.js"))
    entetes = entetes_page() + [("X-Robots-Tag", "noindex"), ("Cache-Control", "no-store")]
    return reponse(200, corps, "text/html; charset=utf-8", entetes)


def servir_fichier(dossier, nom, type_contenu, cache, requete):
    chemin = os.path.join(dossier, nom)
    try:
        infos = os.stat(chemin)
        with open(chemin, "rb") as fichier:
            octets = fichier.read()
    except OSError:
        raise Erreur(404, "introuvable", "Introuvable.")
    etiquette = '"{:x}-{:x}"'.format(int(infos.st_mtime), infos.st_size)
    entetes = [("Cache-Control", cache), ("ETag", etiquette), ("X-Content-Type-Options", "nosniff")]
    if requete.entete("If-None-Match") == etiquette:
        return reponse(304, b"", type_contenu, entetes)
    return reponse(200, octets, type_contenu, entetes)


# ──────────────────────────────────── Aiguillage ────────────────────────────────────


def stockage_ephemere():
    """Vrai sur Render sans disque : les photos et le compteur y sont effacés à chaque redémarrage."""
    return bool(os.environ.get("RENDER")) and not os.path.ismount(DOSSIER_DONNEES)


def etat_admin(cx):
    return {
        "ephemere": stockage_ephemere(),
        "titre": lire_reglage(cx, "titre", TITRE_PAR_DEFAUT),
        "photos": liste_photos(cx),
        "visites": statistiques(cx),
        "secondes": SECONDES_PAR_PHOTO,
        "maximum": NOMBRE_MAX_PHOTOS,
        "longueur_code": LONGUEUR_MIN_CODE,
    }


def traiter(requete):
    chemin, methode = requete.chemin, requete.methode

    # Fichiers
    if chemin.startswith("/static/") and methode in ("GET", "HEAD"):
        nom = chemin[len("/static/"):]
        extension = os.path.splitext(nom)[1]
        dossier = dossier_statique(nom)
        if dossier is None or extension not in TYPES_STATIQUES:
            raise Erreur(404, "introuvable", "Introuvable.")
        cache = "public, max-age=31536000, immutable" if requete.environ.get("QUERY_STRING") else "no-cache"
        return servir_fichier(dossier, nom, TYPES_STATIQUES[extension], cache, requete)

    if chemin.startswith("/photos/") and methode in ("GET", "HEAD"):
        nom = chemin[len("/photos/"):]
        if not NOM_PHOTO.match(nom):
            raise Erreur(404, "introuvable", "Introuvable.")
        return servir_fichier(
            DOSSIER_PHOTOS, nom, TYPES_PHOTOS[nom.rsplit(".", 1)[1]],
            "public, max-age=31536000, immutable", requete,
        )

    if chemin == "/robots.txt":
        return reponse(200, "User-agent: *\nDisallow: /admin\nDisallow: /api/\n")
    if chemin == "/sante":  # l'hébergeur appelle cette adresse pour vérifier que le site répond
        return reponse(200, "ok", entetes=[("Cache-Control", "no-store")])
    if chemin == "/favicon.ico":
        return reponse(204, b"", entetes=[("Cache-Control", "public, max-age=86400")])

    cx = base()
    try:
        with cx:
            return aiguiller(cx, requete, chemin, methode)
    finally:
        cx.close()


def aiguiller(cx, requete, chemin, methode):
    if chemin == "/" and methode in ("GET", "HEAD"):
        return page_publique(cx, requete)
    if chemin in ("/admin", "/admin/") and methode in ("GET", "HEAD"):
        return page_admin(cx, requete)

    if not chemin.startswith("/api/"):
        raise Erreur(404, "introuvable", "Introuvable.")

    if chemin == "/api/session" and methode == "GET":
        return reponse_json({
            "code_defini": lire_reglage(cx, "code") is not None,
            "connecte": session_en_cours(cx, requete) is not None,
            "longueur_code": LONGUEUR_MIN_CODE,
        })

    if methode != "POST":
        raise Erreur(405, "methode", "Méthode non autorisée.")
    # Un autre site ne peut pas ajouter cet en-tête : il ne peut donc rien déclencher ici.
    if requete.entete("X-Requested-With") != "fetch":
        raise Erreur(403, "origine", "Requête refusée.")

    # ── Sans connexion ──
    if chemin == "/api/visite":
        if not session_en_cours(cx, requete):  # vos propres passages ne sont pas comptés
            compter_visite(cx, requete)
        return reponse_json({"ok": True})

    if chemin == "/api/creer-code":
        if lire_reglage(cx, "code") is not None:
            raise Erreur(409, "deja_defini", "Un code existe déjà.")
        code = requete.json().get("code")
        verifier_format_code(code)
        ecrire_reglage(cx, "code", hacher_code(code))
        return reponse_json({"ok": True}, entetes=[ouvrir_session(cx, requete)])

    if chemin == "/api/connexion":
        enregistre = lire_reglage(cx, "code")
        if enregistre is None:
            raise Erreur(409, "non_defini", "Aucun code n’est encore défini.")
        adresse = empreinte(lire_reglage(cx, "secret", "") + "|" + requete.adresse)[:20]
        attente = secondes_de_blocage(cx, adresse)
        if attente:
            raise Erreur(
                429, "bloque",
                "Trop d’essais. Réessayez dans {} min.".format(-(-attente // 60)),
                attente=attente,
            )
        code = requete.json().get("code")
        if not isinstance(code, str) or not code_correct(code[:200], enregistre):
            cx.execute("INSERT INTO essais (adresse, quand) VALUES (?, ?)", (adresse, int(time.time())))
            cx.commit()  # l'essai raté reste compté même si la suite échoue
            raise Erreur(401, "code_faux", "Ce code n’est pas le bon.")
        cx.execute("DELETE FROM essais WHERE adresse = ?", (adresse,))
        return reponse_json({"ok": True}, entetes=[ouvrir_session(cx, requete)])

    if chemin == "/api/deconnexion":
        jeton = requete.cookie("session")
        if jeton:
            cx.execute("DELETE FROM sessions WHERE jeton = ?", (empreinte(jeton),))
        return reponse_json({"ok": True}, entetes=[cookie_session(requete, "", 0)])

    # ── Admin ──
    if not chemin.startswith("/api/admin/"):
        raise Erreur(404, "introuvable", "Introuvable.")
    session = exiger_admin(cx, requete)
    action = chemin[len("/api/admin/"):]

    if action == "etat":
        return reponse_json(etat_admin(cx))

    if action == "photos":
        nombre = cx.execute("SELECT COUNT(*) AS n FROM photos").fetchone()["n"]
        if nombre >= NOMBRE_MAX_PHOTOS:
            raise Erreur(
                409, "plein",
                "Le site contient déjà {} photos. Supprimez-en une d’abord.".format(NOMBRE_MAX_PHOTOS),
            )
        nom, octets, couleur = enregistrer_fichier(requete)
        rang = cx.execute("SELECT COALESCE(MAX(rang), 0) + 1 AS r FROM photos").fetchone()["r"]
        cx.execute(
            "INSERT INTO photos (fichier, octets, couleur, rang, ajoutee) VALUES (?, ?, ?, ?, ?)",
            (nom, octets, couleur, rang, int(time.time())),
        )
        return reponse_json(etat_admin(cx))

    trouve = re.match(r"^photos/(\d+)/(remplacer|supprimer|cadrage|premiere)$", action)
    if trouve:
        identifiant, geste = int(trouve.group(1)), trouve.group(2)
        photo = photo_ou_404(cx, identifiant)
        if geste == "remplacer":
            nom, octets, couleur = enregistrer_fichier(requete)
            cx.execute(
                "UPDATE photos SET fichier = ?, octets = ?, couleur = ?, fx = 50, fy = 50, ajoutee = ? "
                "WHERE id = ?",
                (nom, octets, couleur, int(time.time()), identifiant),
            )
            effacer_fichier(photo["fichier"])
        elif geste == "supprimer":
            cx.execute("DELETE FROM photos WHERE id = ?", (identifiant,))
            effacer_fichier(photo["fichier"])
        elif geste == "cadrage":
            donnees = requete.json()
            try:
                fx = min(100.0, max(0.0, float(donnees.get("fx"))))
                fy = min(100.0, max(0.0, float(donnees.get("fy"))))
            except (TypeError, ValueError):
                raise Erreur(400, "cadrage", "Cadrage illisible.")
            cx.execute("UPDATE photos SET fx = ?, fy = ? WHERE id = ?", (fx, fy, identifiant))
        elif geste == "premiere":
            rang = cx.execute("SELECT COALESCE(MIN(rang), 0) - 1 AS r FROM photos").fetchone()["r"]
            cx.execute("UPDATE photos SET rang = ? WHERE id = ?", (rang, identifiant))
        return reponse_json(etat_admin(cx))

    if action == "titre":
        titre = requete.json().get("titre")
        if not isinstance(titre, str) or not titre.strip():
            raise Erreur(400, "titre", "Écrivez un titre.")
        ecrire_reglage(cx, "titre", " ".join(titre.split())[:80])
        return reponse_json(etat_admin(cx))

    if action == "code":
        donnees = requete.json()
        if not code_correct(str(donnees.get("actuel", ""))[:200], lire_reglage(cx, "code", "")):
            raise Erreur(401, "code_faux", "Le code actuel n’est pas le bon.")
        verifier_format_code(donnees.get("nouveau"))
        ecrire_reglage(cx, "code", hacher_code(donnees["nouveau"]))
        # Les autres appareils connectés sont déconnectés ; celui-ci reste connecté.
        cx.execute("DELETE FROM sessions WHERE jeton <> ?", (session["jeton"],))
        return reponse_json({"ok": True})

    raise Erreur(404, "introuvable", "Introuvable.")


def application(environ, start_response):
    """Point d'entrée WSGI : c'est ce nom que l'hébergeur doit charger."""
    requete = Requete(environ)
    try:
        statut, entetes, corps = traiter(requete)
    except Erreur as erreur:
        if requete.chemin.startswith("/api/"):
            donnees = {"erreur": erreur.code, "message": erreur.message}
            donnees.update(erreur.plus)
            statut, entetes, corps = reponse_json(donnees, erreur.statut)
        else:
            statut, entetes, corps = reponse(erreur.statut, erreur.message)
    except Exception:  # panne inattendue : on la note dans le journal, sans détail pour le visiteur
        import traceback

        traceback.print_exc(file=environ.get("wsgi.errors", sys.stderr))
        if requete.chemin.startswith("/api/"):
            statut, entetes, corps = reponse_json(
                {"erreur": "panne", "message": "Le site a rencontré un problème. Réessayez."}, 500
            )
        else:
            statut, entetes, corps = reponse(500, "Le site a rencontré un problème.")
    entetes.append(("X-Content-Type-Options", "nosniff"))
    if requete.methode == "HEAD":
        corps = b""
    start_response(STATUTS.get(statut, str(statut)), entetes)
    return [corps]


# ───────────────────────────── Lancement sur votre ordinateur ─────────────────────────────


def adresse_wifi():
    """Adresse de cet ordinateur sur le réseau local (pour l'ouvrir depuis le téléphone)."""
    import socket

    try:
        prise = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        prise.connect(("192.0.2.1", 80))  # n'envoie rien : sert seulement à lire l'adresse locale
        adresse = prise.getsockname()[0]
        prise.close()
        return adresse
    except OSError:
        return None


def lancer():
    from socketserver import ThreadingMixIn
    from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

    class Serveur(ThreadingMixIn, WSGIServer):
        daemon_threads = True

    class Silencieux(WSGIRequestHandler):
        def log_message(self, *args):
            pass

    port_voulu = int(os.environ.get("PORT", "8000"))
    serveur = None
    for port in range(port_voulu, port_voulu + 20):
        try:
            serveur = make_server("0.0.0.0", port, application, Serveur, Silencieux)
            break
        except OSError:
            continue
    if serveur is None:
        sys.exit("Impossible de démarrer : aucun port libre entre {} et {}.".format(port_voulu, port_voulu + 19))

    base().close()
    if os.environ.get("RENDER"):  # chez l'hébergeur : pas d'adresse Wi-Fi à afficher
        adresse = os.environ.get("RENDER_EXTERNAL_URL", "")
        print("Le site est lancé sur le port {}. {}".format(port, adresse).strip(), flush=True)
        if stockage_ephemere():
            print("Attention : aucun disque sur data/, les photos et le compteur ne seront pas conservés.", flush=True)
        serveur.serve_forever()
        return
    print("\n  Le site est lancé.\n")
    print("  Sur cet ordinateur :  http://localhost:{}".format(port))
    wifi = adresse_wifi()
    if wifi:
        print("  Sur votre téléphone : http://{}:{}   (même Wi-Fi que l'ordinateur)".format(wifi, port))
    print("\n  Admin : touchez 6 fois rapidement le coin en haut à droite de la page.")
    print("  Pour arrêter : fermez cette fenêtre, ou Ctrl + C.\n")
    try:
        serveur.serve_forever()
    except KeyboardInterrupt:
        print("\n  Site arrêté.")


def reinitialiser_code():
    cx = base()
    with cx:
        cx.execute("DELETE FROM reglages WHERE cle = 'code'")
        cx.execute("DELETE FROM sessions")
        cx.execute("DELETE FROM essais")
    cx.close()
    print("Code effacé. Refaites les 6 touches dans le coin du site pour en choisir un nouveau.")


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "reset-code":
        reinitialiser_code()
    else:
        lancer()
