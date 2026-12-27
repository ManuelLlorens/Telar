//! Integración con Windows: icono junto al reloj, arranque con el sistema y suspensión.
use crate::{err, sessions, Res, Terms};
use std::{
    sync::atomic::{AtomicU8, Ordering},
    time::Duration,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_autostart::ManagerExt;

/// Argumento con el que Windows arranca Telar.
pub const AUTOSTART_ARG: &str = "--autostart";

const NEVER: u8 = 0;
const BUSY: u8 = 1;
const OPEN: u8 = 2;

#[derive(Default)]
pub struct KeepAwake(AtomicU8);

pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Abrir Telar", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Telar")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => show(app),
            // La interfaz confirma antes si hay trabajo en marcha.
            "quit" => {
                let _ = app.emit("tray-quit", ());
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, e| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                show(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?.set_visible(false)?;

    let app = app.clone();
    std::thread::spawn(move || watch_power(app));
    Ok(())
}

/// La petición de no suspender pertenece al hilo que la hace: solo la hace este.
fn watch_power(app: AppHandle) {
    let mut awake = false;
    loop {
        let want = match app.state::<KeepAwake>().0.load(Ordering::Relaxed) {
            OPEN => !app.state::<Terms>().pids().is_empty(),
            BUSY => {
                let pids = app.state::<Terms>().pids();
                !pids.is_empty() && sessions::live().iter().any(|l| l.status != "idle" && pids.contains(&l.pid))
            }
            _ => false,
        };
        if want != awake {
            awake = want;
            set_awake(want);
        }
        std::thread::sleep(Duration::from_secs(5));
    }
}

/// Impide la suspensión por inactividad; la pantalla puede apagarse.
#[cfg(windows)]
fn set_awake(on: bool) {
    use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
    unsafe {
        SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS });
    }
}

#[cfg(not(windows))]
fn set_awake(_: bool) {}

/// Aplica los ajustes de la interfaz que dependen del sistema.
#[tauri::command]
pub fn system_apply(app: AppHandle, awake: State<KeepAwake>, close_to_tray: bool, keep_awake: String) -> Res<()> {
    let mode = match keep_awake.as_str() {
        "busy" => BUSY,
        "open" => OPEN,
        _ => NEVER,
    };
    awake.0.store(mode, Ordering::Relaxed);
    match app.tray_by_id("main") {
        Some(t) => t.set_visible(close_to_tray).map_err(err),
        None => Ok(()),
    }
}

/// Muestra la ventana al arrancar, salvo que Windows haya abierto Telar y vaya a la bandeja.
#[tauri::command]
pub fn system_ready(app: AppHandle, close_to_tray: bool) {
    if !(close_to_tray && std::env::args().any(|a| a == AUTOSTART_ARG)) {
        show(&app);
    }
}

#[tauri::command(async)]
pub fn autostart_get(app: AppHandle) -> Res<bool> {
    app.autolaunch().is_enabled().map_err(err)
}

#[tauri::command(async)]
pub fn autostart_set(app: AppHandle, on: bool) -> Res<()> {
    if cfg!(debug_assertions) {
        return Err("Abrir con Windows solo se puede cambiar en la app instalada.".into());
    }
    let launcher = app.autolaunch();
    if on { launcher.enable() } else { launcher.disable() }.map_err(err)
}
