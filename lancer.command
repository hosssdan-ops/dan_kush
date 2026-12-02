#!/bin/bash
# Double-cliquez sur ce fichier pour lancer le site sur votre Mac.
cd "$(dirname "$0")" || exit 1
if ! command -v python3 >/dev/null 2>&1; then
  echo "Python 3 est introuvable sur ce Mac."
  echo "Installez-le depuis https://www.python.org/downloads/ puis relancez ce fichier."
  read -r -p "Appuyez sur Entrée pour fermer."
  exit 1
fi
python3 app.py
