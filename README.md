# Photo plein écran

Un site qui affiche votre photo sur toute la page, sur téléphone comme sur ordinateur. Vous la changez depuis un espace admin caché, qui montre aussi combien de personnes sont venues.

## Les fichiers

| Fichier | Rôle |
|---|---|
| `app.py` | Tout le serveur : pages, photos, code d'accès, compteur de visites |
| `static/site.css`, `static/site.js` | La page publique : photo plein écran, diaporama, geste secret |
| `static/admin.css`, `static/admin.js` | L'espace admin |
| `lancer.command` | Double-clic pour lancer le site sur un Mac |
| `render.yaml`, `requirements.txt`, `.python-version` | La recette de mise en ligne sur Render (inutiles sur votre Mac) |
| `Cargo.toml`, `main.rs`, `build.rs` | Un petit lanceur Rust, pour un service Render réglé sur « Rust » (inutiles sur votre Mac) |
| `data/` | Créé tout seul au premier lancement : vos photos (`data/photos/`) et la base (`data/site.sqlite`) |

Le site n'utilise que Python, déjà présent sur votre Mac. Il n'y a rien à installer.

## Lancer le site sur votre Mac

1. Double-cliquez sur `lancer.command`. (Si macOS refuse la première fois : clic droit sur le fichier, puis « Ouvrir ».)
2. La fenêtre affiche deux adresses : une pour l'ordinateur, une pour votre téléphone. Le téléphone doit être sur le même Wi-Fi que le Mac.
3. Pour arrêter le site, fermez la fenêtre.

Sans le double-clic : ouvrez le Terminal dans ce dossier et tapez `python3 app.py`.

Lancé ainsi, le site n'est visible que chez vous. Pour qu'il soit visible de partout, mettez-le en ligne (plus bas).

## Entrer dans l'admin

1. Ouvrez le site.
2. Touchez **6 fois rapidement** le coin **en haut à droite** de la page (au doigt ou à la souris). Rien n'indique cette zone.
3. La toute première fois, le site vous demande de **choisir votre code** (au moins 6 caractères). Ensuite, il vous demande ce code.

**Faites ces 6 touches dès que le site est en ligne** : tant qu'aucun code n'existe, la première personne qui fait le geste choisit le code.

Votre appareil reste connecté 30 jours. Après 5 codes faux, l'accès est bloqué 15 minutes.

Dans l'admin, vous pouvez :

- **ajouter** une ou plusieurs photos depuis la galerie ou l'appareil photo (elles sont en ligne aussitôt) ;
- **remplacer** ou **supprimer** une photo ;
- **cadrer** une photo : vous touchez l'endroit qui doit rester visible, et vous voyez le résultat sur un écran de téléphone et sur un écran d'ordinateur ;
- choisir la photo affichée **en premier** quand il y en a plusieurs ;
- voir les **visiteurs uniques**, le **total des visites** et le détail des 14 derniers jours ;
- changer le titre du site et votre code.

### Code oublié

Dans le Terminal, depuis ce dossier :

```
python3 app.py reset-code
```

Le code est effacé (les photos et le compteur restent). Refaites les 6 touches pour en choisir un nouveau.

## Mettre le site en ligne sur Render

Le dossier est prêt pour Render : le fichier `render.yaml` décrit tout (serveur, région de Francfort, disque pour les photos). Render ne prend pas de fichier zip : il lit le code depuis un dépôt Git (GitHub, GitLab ou Bitbucket).

**Le prix, à savoir avant de commencer.** Render n'attache un disque qu'à ses offres payantes : environ 7 $ par mois pour le service, plus 0,25 $ par mois pour le disque de 1 Go. Sur l'offre gratuite, il n'y a pas de disque : les photos et le compteur sont effacés à chaque redémarrage, et le site s'endort après 15 minutes sans visite. L'offre gratuite ne convient donc que pour un essai.

1. **Mettez le dossier sur GitHub**, dans un dépôt privé. Le dossier est déjà un dépôt Git avec un premier enregistrement ; il reste à l'envoyer sur votre compte GitHub.
2. Sur [render.com](https://render.com), créez un compte et reliez-le à votre compte GitHub.
3. Cliquez sur **New**, puis **Blueprint**, et choisissez le dépôt. Render lit `render.yaml` et affiche un service nommé `nouveau-site-dan` avec son disque.
4. Validez (Render demande une carte bancaire pour l'offre avec disque). La première mise en ligne prend quelques minutes.
5. Ouvrez l'adresse donnée par Render (de la forme `https://nouveau-site-dan.onrender.com`, ou un nom voisin si celui-ci est pris) sur votre téléphone, faites les 6 touches et choisissez votre code.

Ensuite, chaque modification envoyée sur GitHub est remise en ligne par Render ; vos photos et le compteur restent sur le disque.

### Si votre service Render est réglé sur « Rust »

Si le service a été créé avec le langage « Rust », Render lance `cargo build --release` au lieu d'installer Python. Le dossier contient ce qu'il faut pour que cela fonctionne quand même : `Cargo.toml`, `main.rs` et `build.rs` forment un petit programme Rust qui ne fait qu'une chose, démarrer `app.py` avec le Python fourni par Render. Le site reste le même.

- Sur GitHub, `Cargo.toml`, `main.rs`, `build.rs`, `app.py` et le dossier `static` doivent être **à la racine du dépôt**, pas dans un sous-dossier.
- **Start Command** : `cargo run --release`. La commande `gunicorn app:application …` est aussi prévue : la construction installe une commande de secours du même nom qui démarre le site. Si Render répond « gunicorn: command not found », mettez `cargo run --release`.
- Le disque se règle de la même façon : Mount Path `/opt/render/project/src/data`.

Cette voie n'a pas pu être essayée chez Render. Le lanceur a été compilé avec le compilateur Rust officiel, et le démarrage du site par la commande de secours a été testé sur ce Mac. Régler le service sur « Python 3 » reste la voie la plus directe.

Pour essayer sans payer : dans `render.yaml`, ajoutez la ligne `plan: free` sous `region: frankfurt` et supprimez le bloc `disk` (les quatre dernières lignes). L'admin affiche alors un avertissement en haut de page, tant que rien n'est conservé.

Ce que j'ai vérifié et ce qui reste à voir : le site a été lancé sur ce Mac avec la même commande que Render (`gunicorn`, Python 3.12) et fonctionne, redémarrage compris. La mise en ligne elle-même n'a pas pu être essayée sans votre compte. Un point à contrôler une fois en ligne : ouvrez le site depuis deux appareils et vérifiez que l'admin compte bien deux visiteurs.

## Mettre le site en ligne gratuitement (PythonAnywhere)

L'offre gratuite de PythonAnywhere donne une adresse `votre-nom.pythonanywhere.com` en https et 512 Mo de stockage conservé. Comptez dix minutes.

1. Créez un compte gratuit sur [pythonanywhere.com](https://www.pythonanywhere.com). Le nom du compte devient l'adresse du site.
2. Sur votre Mac, faites un clic droit sur le dossier `nouveau.site.dan`, puis « Compresser ». Vous obtenez `nouveau.site.dan.zip`.
3. Sur PythonAnywhere, onglet **Files** : envoyez ce zip avec « Upload a file ».
4. Onglet **Consoles**, ouvrez une console **Bash** et tapez :
   ```
   unzip nouveau.site.dan.zip
   ```
5. Onglet **Web** : « Add a new web app », puis « Manual configuration », puis la version de Python la plus récente proposée.
6. Toujours dans l'onglet Web, cliquez sur le lien « WSGI configuration file ». Effacez tout son contenu et collez ceci, en remplaçant `VOTRE_NOM` par le nom de votre compte :
   ```python
   import sys
   sys.path.insert(0, '/home/VOTRE_NOM/nouveau.site.dan')
   from app import application
   ```
   Enregistrez (« Save »).
7. Revenez à l'onglet Web et cliquez sur le bouton vert **Reload**.
8. Ouvrez `https://VOTRE_NOM.pythonanywhere.com` sur votre téléphone, faites les 6 touches et choisissez votre code.

À savoir sur l'offre gratuite :

- Le site s'éteint au bout d'un mois si vous ne le prolongez pas. Une fois par mois, connectez-vous à PythonAnywhere et cliquez sur le bouton de prolongation dans l'onglet Web. Mettez un rappel dans votre agenda.
- Pour utiliser votre propre nom de domaine, il faut leur formule payante (10 $ par mois à ce jour).

Je n'ai pas pu faire ces étapes à votre place (il faut votre compte). Le site lui-même a été testé sur ce Mac ; la mise en ligne reste à vérifier à l'étape 8.

### Autre hébergeur

Tout hébergeur qui fait tourner Python et garde un disque convient. Deux réglages suffisent :

- commande de démarrage : `gunicorn app:application --bind 0.0.0.0:$PORT` après `pip install -r requirements.txt`, ou simplement `python3 app.py` (le site écoute sur le port donné par la variable `PORT`) ;
- variable `DATA_DIR` : le dossier du disque conservé, où iront les photos et la base.

## Sauvegarder et mettre à jour

- **Sauvegarder** : copiez le dossier `data/`. Il contient tout (photos, compteur, code).
- **Mettre à jour le code** : remplacez `app.py` et `static/`, sans toucher à `data/`, puis relancez (bouton Reload sur PythonAnywhere).

## Les choix que j'ai faits

- **Python seul, sans rien installer.** Un fichier serveur, une base SQLite, les photos sur le disque.
- **Plusieurs photos** : elles défilent en plein écran, 6 secondes chacune ; un toucher ou un glissement passe à la suivante. Avec une seule photo, elle reste fixe. La durée se règle en haut de `app.py` (`SECONDES_PAR_PHOTO`).
- **La photo est réduite par le téléphone avant l'envoi** (2560 px de grand côté, en JPEG). L'envoi est rapide même en 4G, l'orientation est toujours bonne, et les données cachées de la photo (lieu de prise de vue, modèle d'appareil) ne sont pas mises en ligne.
- **Recadrage** : la photo remplit toujours l'écran, donc ses bords sont coupés quand l'écran n'a pas ses proportions (une photo verticale sur un ordinateur). Le bouton « Cadrer » décide de ce qui reste visible.
- **Compteur** : un visiteur est un appareil. Une visite est une ouverture du site ; la même personne qui revient après 30 minutes compte pour une nouvelle visite. Les robots ne sont pas comptés, ni vos passages sur un appareil connecté à l'admin. Le site ne pose aucun cookie aux visiteurs et n'enregistre pas leur adresse : seulement une empreinte calculée à partir d'elle, qu'on ne peut pas reconvertir en adresse.
- **Fuseau horaire** des jours du compteur : Maroc (`Africa/Casablanca`). Il se change en haut de `app.py`.
- **Limites** : 30 photos au maximum, 15 Mo par photo reçue. Elles se changent en haut de `app.py`.
