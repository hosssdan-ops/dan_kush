//! Lanceur pour Render quand le service est réglé sur « Rust ».
//!
//! Render construit ce programme avec `cargo build --release` puis le démarre
//! avec `cargo run --release`. Il ne contient pas le site : il démarre `app.py`
//! avec le Python fourni par Render, puis lui laisse la place.

use std::env;
use std::path::{Path, PathBuf};
use std::process::{exit, Command};

/// Dossier qui contient `app.py`.
fn dossier_du_site() -> PathBuf {
    // 1. Le dossier d'où le programme est lancé (cas de `cargo run --release`).
    if let Ok(courant) = env::current_dir() {
        if courant.join("app.py").is_file() {
            return courant;
        }
    }
    // 2. Un dossier au-dessus du programme (target/release/… → racine du site).
    if let Ok(programme) = env::current_exe() {
        let mut dossier: Option<&Path> = programme.parent();
        while let Some(d) = dossier {
            if d.join("app.py").is_file() {
                return d.to_path_buf();
            }
            dossier = d.parent();
        }
    }
    // 3. Le dossier où le programme a été construit.
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn main() {
    let dossier = dossier_du_site();
    if !dossier.join("app.py").is_file() {
        eprintln!(
            "app.py est introuvable dans {} : le fichier doit être à côté de Cargo.toml.",
            dossier.display()
        );
        exit(1);
    }

    let python = env::var("PYTHON").unwrap_or_else(|_| String::from("python3"));
    let mut commande = Command::new(&python);
    commande
        .arg("app.py")
        .current_dir(&dossier)
        .env("PYTHONUNBUFFERED", "1"); // les messages du site apparaissent tout de suite dans le journal

    lancer(commande, &python);
}

/// Sous Linux et macOS, le site remplace ce programme : il reçoit ainsi
/// directement l'ordre d'arrêt envoyé par l'hébergeur.
#[cfg(unix)]
fn lancer(mut commande: Command, python: &str) -> ! {
    use std::os::unix::process::CommandExt;
    let erreur = commande.exec(); // ne revient que si le lancement a échoué
    eprintln!("Impossible de lancer {python} : {erreur}");
    exit(1);
}

#[cfg(not(unix))]
fn lancer(mut commande: Command, python: &str) -> ! {
    match commande.status() {
        Ok(etat) => exit(etat.code().unwrap_or(1)),
        Err(erreur) => {
            eprintln!("Impossible de lancer {python} : {erreur}");
            exit(1);
        }
    }
}
