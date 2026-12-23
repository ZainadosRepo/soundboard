# Soundboard

[![Release](https://img.shields.io/github/v/release/ZainadosRepo/soundboard)](https://github.com/ZainadosRepo/soundboard/releases/latest)
[![CI](https://github.com/ZainadosRepo/soundboard/actions/workflows/ci.yml/badge.svg)](https://github.com/ZainadosRepo/soundboard/actions/workflows/ci.yml)

Une soundboard pour le direct (théâtre, radio, stream, soirée). Chaque son est une tuile, rangée dans un set, en grille ou en liste. Clavier, contrôleur MIDI, OSC ou Stream Deck : tout peut lancer une tuile. Windows et macOS.

![Un set de théâtre en grille : deux tuiles jouent, une est en pause](docs/soundboard.png)

## Installer

Télécharger la [dernière version](https://github.com/ZainadosRepo/soundboard/releases/latest). L'appli n'est pas signée : le système demande une confirmation au premier lancement.

| Système | Fichier | Premier lancement |
| --- | --- | --- |
| Windows 10 / 11 (64 bits) | `Soundboard_<version>_x64-setup.exe` | SmartScreen : **Informations complémentaires**, puis **Exécuter quand même** |
| macOS (Intel et Apple Silicon) | `Soundboard_<version>_universal.dmg` | Glisser l'appli dans **Applications**, l'ouvrir, puis **Réglages Système › Confidentialité et sécurité › Ouvrir quand même** |

Quand une nouvelle version sort, un bandeau la propose au lancement, sans gêner la lecture. **Installer et redémarrer** la télécharge et vérifie sa signature ; les sets et les réglages sont gardés. **Réglages › Général** coupe cette vérification. Les versions 0.2.0 et antérieures ne l'ont pas : installer la nouvelle par-dessus.

## Utiliser

1. Déposer des fichiers audio (wav, aiff, mp3, m4a, flac, ogg) sur la fenêtre. Chacun devient une tuile, et son fichier est copié dans le set.
2. Cliquer sur une tuile la lance, cliquer encore l'arrête.
3. **Modifier** (ou un double-clic) ouvre ses réglages.

| Tuiles | |
| --- | --- |
| Lancer / arrêter | Clic, sa touche, ou Entrée |
| Mettre en pause | Avec Maj en plus |
| Arrêter en fondu | Ctrl + clic |
| Déplacer | Glisser sur une autre tuile |
| Passer de l'une à l'autre | Flèches, Début, Fin |
| Options | Clic droit |
| Supprimer | Suppr |
| Rétablir la dernière suppression | Ctrl + Z |

| Tous les sons | |
| --- | --- |
| Tout arrêter | Échap |
| Pause / reprise | Espace |
| Fondu de sortie | - |
| Volume général : plus, moins, basculer A/B | Ctrl + ↑, Ctrl + ↓, Ctrl + Maj + D |

| Fenêtre | |
| --- | --- |
| Réglages de la tuile / éditeur de forme d'onde | Ctrl + I / Ctrl + Maj + E |
| Apprendre une note MIDI | Ctrl + L |
| Jouer la sélection / remettre la liste à zéro | Ctrl + Entrée / Ctrl + R |
| Nouveau set / nouveau smart set | Ctrl + Maj + N / Ctrl + Alt + N |
| Set précédent / suivant | Ctrl + Maj + [ / ] |
| Renommer un set | F2, ou double-clic |
| Réglages | Ctrl + , |

Sur Mac, ⌘ remplace Ctrl et ⌫ remplace Suppr. Tab passe de la liste des sets aux tuiles et aux boutons ; dans les réglages d'une tuile, Entrée coche une case, car Espace met toujours en pause.

Une suppression se rétablit jusqu'à la suivante, ou jusqu'à la fermeture de l'appli : les sons sont alors effacés du disque.

### Réglages d'une tuile

- **Boucle** : le fondu d'entrée ne joue qu'au premier passage.
- **Solo** : lancer la tuile arrête les autres.
- **Maintenir pour jouer** : le son dure le temps de l'appui, à la souris, au clavier ou sur un pad.
- **Volumes A et B** : deux niveaux, avec un passage en douceur de l'un à l'autre.
- **Découpe et fondus** : glisser les barres pour découper, les points pour les fondus. Le fichier son n'est jamais modifié.

L'éditeur de forme d'onde sert à être précis : zoom (Ctrl + molette), sélection à la souris, écoute (Ctrl + Entrée), déplacement de 5 s (← →, ou 1 s avec Maj), annulation (Ctrl + Z, Ctrl + Maj + Z). Échap arrête le son, puis ferme l'éditeur.

### Sets

- **Liste** : pour suivre une conduite. **À la fin d'un son**, s'arrêter, sélectionner le suivant ou le lancer, avec un fondu enchaîné. Les sons joués sont cochés.
- **Smart set** : montre les tuiles des autres sets qui suivent des règles (favori, couleur, titre, boucle…).
- **Exporter / importer** (menu **⋯**) : un set et ses sons dans un seul fichier `.soundset`, qui s'ouvre d'un double-clic sur un autre ordinateur. Il contient les titres, les notes, les réglages, et les sons avec leurs métadonnées (artiste, commentaires…). Une tuile jamais renommée porte le nom de son fichier : la renommer avant d'exporter si ce nom doit rester privé.

### Sorties audio

Dans **Réglages › Audio** :

- **Lecture des tuiles** : un câble virtuel (VB-Cable, Voicemeeter, BlackHole) envoie les sons dans OBS ou Discord. Si la sortie choisie est débranchée, les sons passent par celle du système.
- **Pré-écoute** : une deuxième sortie, un casque par exemple, pour écouter une tuile (clic droit › **Pré-écouter**) ou l'éditeur sans que le public entende. Débranchée, elle se tait.

### Pilotage

- **MIDI** : tous les contrôleurs branchés sont écoutés, et la vélocité règle le volume. **Réglages › MIDI** allume les pads des tuiles qui jouent.
- **OSC** : à activer dans **Réglages › OSC**, qui liste les adresses. Pour un autre appareil (TouchOSC, téléphone), décocher **Cette machine seulement** : tout le réseau peut alors piloter les sons, l'OSC n'a pas de mot de passe.
- **Liens** : `soundboard://play?title=Nom`, `stop`, `fade`, `soundboard://set?title=Nom`, et toutes les adresses OSC, depuis un Stream Deck ou un script. Une page web peut aussi en ouvrir un, après confirmation du navigateur ; **Réglages › Général** permet de les ignorer.
- **Raccourci global** (**Réglages › Général**) : ramène la fenêtre au premier plan depuis n'importe quelle appli.

### Où sont les fichiers

| | Windows | macOS |
| --- | --- | --- |
| Sets et sons | `%APPDATA%\io.github.zainadosrepo.soundboard\Sets\` | `~/Library/Application Support/io.github.zainadosrepo.soundboard/Sets/` |
| Réglages | `%APPDATA%\io.github.zainadosrepo.soundboard\settings.json` | `~/Library/Application Support/io.github.zainadosrepo.soundboard/settings.json` |

Un fichier de réglages illisible est gardé sous le nom `settings.json.bad` ; un set illisible est signalé, sans masquer les autres.

## Développement

Il faut Rust stable, Node pour les tests de l'interface, et la CLI Tauri 2 :

```bash
cargo install tauri-cli --version "^2" --locked
cargo tauri dev
```

`SOUNDBOARD_LIBRARY_DIR=<dossier>` fait travailler l'appli sur une autre bibliothèque de sets, par exemple pour des essais.

| Dossier | Contenu |
| --- | --- |
| `crates/soundboard-core` | Ce qui se décide sans audio ni interface : sets, règles de lecture, fondus, MIDI, OSC, liens, formes d'onde, stockage |
| `src-tauri` | L'appli : moteur audio (décodage, mixage, sortie), MIDI, OSC, raccourcis, commandes de l'interface |
| `ui` | L'interface : modules JavaScript et Preact (copié dans `ui/vendor`), sans étape de build |

### Tests

```bash
cargo fmt --all -- --check
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo test --workspace --locked
node --test "tests/ui/*.test.js"
```

`cargo test -p soundboard -- --ignored` joue en plus de vrais sons (volume coupé) sur la sortie audio de la machine.

### Publier une version

1. Monter la version dans `src-tauri/tauri.conf.json` et `src-tauri/Cargo.toml`.
2. Pousser un tag `v<version>` : `.github/workflows/release.yml` construit l'installeur Windows et l'image macOS dans une release en brouillon.
3. Relire la release sur GitHub et la publier.

Les mises à jour sont signées : la release a besoin des secrets `TAURI_SIGNING_PRIVATE_KEY` et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` du dépôt, dont la clé publique est `plugins.updater.pubkey` dans `tauri.conf.json`. Les applis installées ne voient la version qu'une fois la release publiée (le brouillon est ignoré). Perdre la clé privée oblige à réinstaller à la main la version qui embarque la nouvelle clé publique.
