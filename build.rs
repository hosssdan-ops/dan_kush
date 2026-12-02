//! Exécuté par `cargo build`. Ne fait quelque chose que chez Render.
//!
//! Si la « Start Command » du service Render est restée
//! `gunicorn app:application …` alors que le service est réglé sur « Rust »,
//! la commande `gunicorn` n'existe pas et le site ne démarre pas. Ce script
//! dépose donc, à côté de `cargo`, une petite commande `gunicorn` qui démarre
//! le site (`python3 app.py`). Avec la « Start Command » `cargo run --release`,
//! cette commande ne sert pas.
//!
//! Rien ici ne peut faire échouer la construction : au pire, un avertissement.

use std::env;
use std::fs;
use std::path::PathBuf;

const MARQUE: &str = "# lanceur-nouveau-site-dan";

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-env-changed=RENDER");

    // Uniquement chez Render : sur un ordinateur personnel, on ne touche à rien.
    if env::var_os("RENDER").is_none() {
        return;
    }
    let cargo_home = match env::var_os("CARGO_HOME") {
        Some(chemin) => PathBuf::from(chemin),
        None => return,
    };
    let site = match env::var("CARGO_MANIFEST_DIR") {
        Ok(chemin) => chemin,
        Err(_) => return,
    };

    let dossier = cargo_home.join("bin");
    let commande = dossier.join("gunicorn");
    // Si la commande disparaît entre deux mises en ligne, ce script est relancé.
    println!("cargo:rerun-if-changed={}", commande.display());

    // On ne remplace jamais un vrai gunicorn installé par quelqu'un d'autre.
    if let Ok(existant) = fs::read_to_string(&commande) {
        if !existant.contains(MARQUE) {
            return;
        }
    } else if commande.exists() {
        return;
    }

    let script = format!(
        "#!/bin/sh\n{MARQUE}\n# Démarre le site ; les options prévues pour gunicorn sont ignorées.\ncd \"{site}\" || exit 1\nPYTHONUNBUFFERED=1 exec python3 app.py\n"
    );

    let ecrit = fs::create_dir_all(&dossier).is_ok() && fs::write(&commande, script).is_ok();
    if !ecrit {
        println!(
            "cargo:warning=Commande gunicorn de secours non installée : utilisez la Start Command « cargo run --release »."
        );
        return;
    }
    rendre_executable(&commande);
}

#[cfg(unix)]
fn rendre_executable(chemin: &PathBuf) {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(chemin, fs::Permissions::from_mode(0o755));
}

#[cfg(not(unix))]
fn rendre_executable(_chemin: &PathBuf) {}
