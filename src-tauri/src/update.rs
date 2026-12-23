//! At launch, asks GitHub for the latest release; the UI offers it without interrupting playback.
//!
//! The endpoint (`tauri.conf.json` > `plugins.updater`) is the release's `latest.json` asset
//! behind `github.com/…/releases/latest/download/`: a plain download redirect, not the REST API,
//! so no token and no rate limit. Drafts are skipped until published.

use crate::board::Board;
use crate::Shared;
use tauri_plugin_updater::{Result, UpdaterExt};

pub fn check_in_background(app: Shared) {
    let wanted = app.board.lock().expect("board").prefs.check_updates;
    // A dev build would offer to replace itself with the installed release.
    if !wanted || cfg!(debug_assertions) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        // Offline or GitHub down: the app works as before, nothing to tell the user.
        if let Err(e) = check(&app).await {
            eprintln!("update check: {e}");
        }
    });
}

async fn check(app: &Shared) -> Result<()> {
    let Some(update) = app.handle.updater()?.check().await? else {
        return Ok(());
    };
    let version = update.version.clone();
    *app.update.lock().expect("update") = Some(update);
    app.with(|b| b.available_update = Some(version));
    Ok(())
}

pub async fn install(app: &Shared) -> Result<()> {
    let Some(update) = app.update.lock().expect("update").clone() else {
        return Ok(());
    };
    let package = update.download(|_, _| {}, || {}).await?;
    // Windows hands over to the installer and exits inside `install`: nothing is saved after it.
    app.with(Board::flush_saves);
    // Signature checked against `pubkey` before anything runs. macOS swaps the .app and needs
    // the restart.
    update.install(package)?;
    app.handle.restart()
}
