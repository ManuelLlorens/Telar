//! Avisos del sistema; en Windows, al pulsarlos se abre la sesión.
use crate::{err, Res};
use tauri::AppHandle;

#[cfg(windows)]
#[tauri::command(async)]
pub fn notify(app: AppHandle, key: String, title: String, body: String) -> Res<()> {
    use crate::system;
    use tauri_winrt_notification::Toast;
    // Windows solo admite el identificador propio si la app está instalada.
    let id = if cfg!(debug_assertions) { Toast::POWERSHELL_APP_ID.to_string() } else { app.config().identifier.clone() };
    Toast::new(&id)
        .title(&title)
        .text1(&body)
        .on_activated(move |_| {
            system::goto(&app, &key);
            Ok(())
        })
        .show()
        .map_err(err)
}

#[cfg(not(windows))]
#[tauri::command(async)]
pub fn notify(app: AppHandle, key: String, title: String, body: String) -> Res<()> {
    let _ = (app, key);
    notify_rust::Notification::new().appname("Telar").summary(&title).body(&body).show().map(drop).map_err(err)
}
