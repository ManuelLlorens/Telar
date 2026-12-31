//! Integración con el sistema: icono de la bandeja, arranque con el sistema, suspensión y apagado.
use crate::{err, i18n::{self, tr}, sessions, Res, Terms};
use std::{
    sync::atomic::{AtomicBool, AtomicU8, Ordering},
    time::Duration,
};
use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, State,
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use tauri_plugin_window_state::StateFlags;

/// De la ventana se recuerda todo menos si estaba visible: eso lo decide `system_ready`.
pub fn window_flags() -> StateFlags {
    // La pantalla completa es de una sesión concreta: no se recuerda al reabrir.
    StateFlags::all() & !(StateFlags::VISIBLE | StateFlags::FULLSCREEN)
}

/// El atajo global: trae Telar delante o, si ya lo está, lo quita de en medio.
fn toggle(app: &AppHandle) {
    let Some(w) = app.get_webview_window("main") else { return };
    let front = w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) && !w.is_minimized().unwrap_or(false);
    if !front {
        show(app);
    } else if app.state::<KeepAwake>().to_tray.load(Ordering::Relaxed) {
        let _ = w.hide();
    } else {
        let _ = w.minimize();
    }
}

/// Vacío para no tener atajo.
#[tauri::command]
pub fn set_shortcut(app: AppHandle, shortcut: String) -> Res<()> {
    let keys = app.global_shortcut();
    keys.unregister_all().map_err(err)?;
    if shortcut.is_empty() {
        return Ok(());
    }
    keys.on_shortcut(shortcut.as_str(), |app, _, e| {
        if e.state == ShortcutState::Pressed {
            toggle(app);
        }
    })
    .map_err(|_| format!("{} {shortcut}.", tr("Otro programa ya usa el atajo", "Another program already uses the shortcut")))
}

/// Muestra la ventana en la sesión indicada (desde el icono o un aviso).
pub fn goto(app: &AppHandle, key: &str) {
    show(app);
    let _ = app.emit("goto", key);
}

#[derive(serde::Deserialize)]
pub struct Waiting {
    key: String,
    title: String,
}

fn menu(app: &AppHandle, waiting: &[Waiting]) -> tauri::Result<Menu<tauri::Wry>> {
    let menu = Menu::new(app)?;
    for w in waiting {
        // En los menús de Windows «&» marca la tecla de acceso.
        let mut title: String = w.title.chars().take(60).collect();
        if cfg!(windows) {
            title = title.replace('&', "&&");
        }
        menu.append(&MenuItem::with_id(app, format!("s:{}", w.key), title, true, None::<&str>)?)?;
    }
    if !waiting.is_empty() {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
    }
    menu.append(&MenuItem::with_id(app, "open", tr("Abrir Telar", "Open Telar"), true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "quit", tr("Salir", "Quit"), true, None::<&str>)?)?;
    Ok(menu)
}

/// Los mismos colores que en la lista: esperando y trabajando.
const WAIT: [u8; 4] = [0xff, 0xb0, 0x00, 0xff];
const WORK: [u8; 4] = [0x00, 0xc8, 0xff, 0xff];

/// La imagen con un punto en la esquina; `size` es su radio respecto al ancho.
fn badge(icon: &Image, color: [u8; 4], size: f32) -> Image<'static> {
    let (w, h) = (icon.width(), icon.height());
    let mut rgba = icon.rgba().to_vec();
    let r = w.min(h) as f32 * size;
    let (cx, cy) = (w as f32 - r, h as f32 - r);
    for y in 0..h {
        for x in 0..w {
            if (x as f32 + 0.5 - cx).hypot(y as f32 + 0.5 - cy) <= r {
                let i = ((y * w + x) * 4) as usize;
                rgba[i..i + 4].copy_from_slice(&color);
            }
        }
    }
    Image::new_owned(rgba, w, h)
}

/// Refleja en los iconos (junto al reloj y en la barra de tareas) cómo van las sesiones.
#[tauri::command]
pub fn tray_state(app: AppHandle, waiting: Vec<Waiting>, running: usize) -> Res<()> {
    let n = waiting.len();
    let color = if n > 0 { Some(WAIT) } else { (running > 0).then_some(WORK) };
    #[cfg(windows)]
    if let Some(w) = app.get_webview_window("main") {
        // Solo el punto: Windows lo superpone al icono de la barra de tareas.
        let empty = Image::new_owned(vec![0; 32 * 32 * 4], 32, 32);
        w.set_overlay_icon(color.map(|c| badge(&empty, c, 0.34))).map_err(err)?;
    }
    let Some(tray) = app.tray_by_id("main") else { return Ok(()) };
    let mut tip = vec![];
    if n > 0 {
        tip.push(match (n, i18n::english()) {
            (1, false) => "1 sesión te espera".to_string(),
            (_, false) => format!("{n} sesiones te esperan"),
            (1, true) => "1 session is waiting for you".to_string(),
            (_, true) => format!("{n} sessions are waiting for you"),
        });
    }
    if running > 0 {
        tip.push(format!("{running} {}", tr("trabajando", "working")));
    }
    let tip = if tip.is_empty() { "Telar".to_string() } else { format!("Telar: {}", tip.join(", ")) };
    tray.set_tooltip(Some(tip)).map_err(err)?;
    tray.set_menu(Some(menu(&app, &waiting).map_err(err)?)).map_err(err)?;
    if let Some(icon) = app.default_window_icon() {
        tray.set_icon(Some(match color {
            Some(c) => badge(icon, c, 0.2),
            None => icon.clone(),
        }))
        .map_err(err)?;
    }
    Ok(())
}

/// Argumento con el que Windows arranca Telar.
pub const AUTOSTART_ARG: &str = "--autostart";

const NEVER: u8 = 0;
const BUSY: u8 = 1;
const OPEN: u8 = 2;

#[derive(Default)]
pub struct KeepAwake {
    mode: AtomicU8,
    /// Porcentaje mínimo para impedir la suspensión sin enchufar; más de 100, nunca.
    min_battery: AtomicU8,
    /// Llevamos un rato sin red: no hay trabajo que esperar.
    offline: AtomicBool,
    /// Hay un apagado pendiente: el equipo no debe dormirse antes.
    shutting: AtomicBool,
    to_tray: AtomicBool,
}

/// `line` es 0 solo cuando se sabe que no hay corriente; 255 en `percent` es «desconocido».
fn power_allows(line: u8, percent: u8, min: u8) -> bool {
    line != 0 || min == 0 || (percent <= 100 && percent >= min)
}

#[cfg(windows)]
fn powered(min: u8) -> bool {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut s: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    unsafe { GetSystemPowerStatus(&mut s) == 0 || power_allows(s.ACLineStatus, s.BatteryLifePercent, min) }
}

#[cfg(not(windows))]
fn powered(_: u8) -> bool {
    true
}

pub fn show(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// «#rrggbb» como lo quiere Windows, 0x00bbggrr.
#[cfg(any(windows, test))]
fn colorref(hex: &str) -> Option<u32> {
    let n = u32::from_str_radix(hex.strip_prefix('#').filter(|h| h.len() == 6)?, 16).ok()?;
    Some((n & 0xff) << 16 | (n & 0xff00) | n >> 16)
}

/// Pinta la barra de título y el filo de la ventana con los colores del tema; sin `border` no hay filo.
/// En Windows 10 las llamadas fallan sin más y la ventana se queda como estaba.
#[tauri::command]
pub fn window_colors(window: tauri::WebviewWindow, caption: String, text: String, border: Option<String>) {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CAPTION_COLOR, DWMWA_COLOR_NONE, DWMWA_TEXT_COLOR,
        };
        let Ok(hwnd) = window.hwnd() else { return };
        let border = match border {
            Some(hex) => colorref(&hex),
            None => Some(DWMWA_COLOR_NONE),
        };
        for (attribute, color) in [(DWMWA_CAPTION_COLOR, colorref(&caption)), (DWMWA_TEXT_COLOR, colorref(&text)), (DWMWA_BORDER_COLOR, border)] {
            let Some(color) = color else { continue };
            unsafe {
                DwmSetWindowAttribute(hwnd.0 as _, attribute as _, std::ptr::from_ref(&color).cast(), 4);
            }
        }
    }
    #[cfg(not(windows))]
    let _ = (window, caption, text, border);
}

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    // La versión de desarrollo no toca el arranque de Windows.
    if !cfg!(debug_assertions) {
        let handle = app.clone();
        std::thread::spawn(move || keep_autostart(&handle));
    }
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Telar")
        .menu(&menu(app, &[])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            "open" => show(app),
            // La interfaz confirma antes si hay trabajo en marcha.
            "quit" => {
                let _ = app.emit("tray-quit", ());
            }
            id => {
                if let Some(key) = id.strip_prefix("s:") {
                    goto(app, key);
                }
            }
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
    // Si se pide seguir despierto y con qué corriente: al desenchufar cambia lo que hay que pedir.
    let mut awake = (false, false);
    let mut inhibitor = Inhibitor::default();
    loop {
        let settings = app.state::<KeepAwake>();
        let want = settings.shutting.load(Ordering::Relaxed) || !settings.offline.load(Ordering::Relaxed) && powered(settings.min_battery.load(Ordering::Relaxed)) && match settings.mode.load(Ordering::Relaxed) {
            OPEN => !app.state::<Terms>().pids().is_empty(),
            BUSY => {
                let pids = app.state::<Terms>().pids();
                !pids.is_empty() && sessions::live().iter().any(|l| l.status != "idle" && pids.contains(&l.pid))
            }
            _ => false,
        };
        let now = (want, want && on_battery());
        if now != awake {
            awake = now;
            inhibitor.set(want);
        }
        std::thread::sleep(Duration::from_secs(5));
    }
}

/// Impide la suspensión por inactividad; la pantalla puede apagarse. Se usan peticiones de energía
/// porque con modo de espera moderno (S0) `SetThreadExecutionState` no basta: apagada la pantalla, se
/// suspendía. Con batería, en S0 Windows las anula a los 5 minutos: ahí la pantalla se mantiene encendida.
#[cfg(windows)]
#[derive(Default)]
struct Inhibitor(Option<windows_sys::Win32::Foundation::HANDLE>);

#[cfg(windows)]
impl Inhibitor {
    fn set(&mut self, on: bool) {
        use windows_sys::Win32::System::Power::{PowerClearRequest, PowerCreateRequest, PowerRequestDisplayRequired, PowerRequestExecutionRequired, PowerRequestSystemRequired, PowerSetRequest};
        use windows_sys::Win32::System::Threading::{POWER_REQUEST_CONTEXT_SIMPLE_STRING, REASON_CONTEXT, REASON_CONTEXT_0};
        let handle = *self.0.get_or_insert_with(|| {
            let mut why: Vec<u16> = "Telar: Claude Code\0".encode_utf16().collect();
            let context = REASON_CONTEXT { Version: 0, Flags: POWER_REQUEST_CONTEXT_SIMPLE_STRING, Reason: REASON_CONTEXT_0 { SimpleReasonString: why.as_mut_ptr() } };
            unsafe { PowerCreateRequest(&context) }
        });
        let screen = on && modern_standby() && on_battery();
        for (kind, wanted) in [(PowerRequestSystemRequired, on), (PowerRequestExecutionRequired, on), (PowerRequestDisplayRequired, screen)] {
            // Las peticiones se cuentan: se retira antes de repetirla para que no se acumulen.
            unsafe {
                PowerClearRequest(handle, kind);
                if wanted {
                    PowerSetRequest(handle, kind);
                }
            }
        }
    }
}

#[cfg(windows)]
fn modern_standby() -> bool {
    use windows_sys::Win32::System::Power::{GetPwrCapabilities, SYSTEM_POWER_CAPABILITIES};
    let mut c: SYSTEM_POWER_CAPABILITIES = unsafe { std::mem::zeroed() };
    unsafe { GetPwrCapabilities(&mut c) && c.AoAc }
}

/// Para el ahorro de batería en automático; fuera de Windows no se sabe y cuenta como enchufado.
#[tauri::command(async)]
pub fn battery_powered() -> bool {
    on_battery()
}

#[cfg(windows)]
fn on_battery() -> bool {
    use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut s: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    unsafe { GetSystemPowerStatus(&mut s) != 0 && s.ACLineStatus == 0 }
}

#[cfg(not(windows))]
fn on_battery() -> bool {
    false
}

/// Fuera de Windows lo hace una orden del sistema, que muere con Telar aunque este se cierre de golpe.
#[cfg(not(windows))]
#[derive(Default)]
struct Inhibitor(Option<std::process::Child>);

#[cfg(not(windows))]
impl Inhibitor {
    fn set(&mut self, on: bool) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        if !on {
            return;
        }
        let me = std::process::id().to_string();
        #[cfg(target_os = "macos")]
        let child = std::process::Command::new("caffeinate").args(["-i", "-w", &me]).spawn();
        #[cfg(not(target_os = "macos"))]
        let child = std::process::Command::new("systemd-inhibit")
            .args(["--what=idle:sleep", "--who=Telar", "--why=Claude Code", "tail", "-f", "/dev/null", &format!("--pid={me}")])
            .spawn();
        self.0 = child.ok();
    }
}

/// Aplica los ajustes de la interfaz que dependen del sistema.
#[tauri::command]
pub fn system_apply(app: AppHandle, awake: State<KeepAwake>, close_to_tray: bool, keep_awake: String, min_battery: u8) -> Res<()> {
    let mode = match keep_awake.as_str() {
        "busy" => BUSY,
        "open" => OPEN,
        _ => NEVER,
    };
    awake.mode.store(mode, Ordering::Relaxed);
    awake.to_tray.store(close_to_tray, Ordering::Relaxed);
    awake.min_battery.store(min_battery, Ordering::Relaxed);
    match app.tray_by_id("main") {
        Some(t) => t.set_visible(close_to_tray).map_err(err),
        None => Ok(()),
    }
}

/// Lo que dibuja el lado nativo pasa al idioma de la interfaz.
#[tauri::command]
pub fn set_language(app: AppHandle, lang: String) -> Res<()> {
    i18n::set_english(lang == "en");
    match app.tray_by_id("main") {
        Some(t) => t.set_menu(Some(menu(&app, &[]).map_err(err)?)).map_err(err),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn set_offline(awake: State<KeepAwake>, offline: bool) {
    awake.offline.store(offline, Ordering::Relaxed);
}

#[tauri::command]
pub fn set_shutting(awake: State<KeepAwake>, on: bool) {
    awake.shutting.store(on, Ordering::Relaxed);
}

/// Apaga el equipo sin forzar: un programa con cambios sin guardar puede detenerlo.
#[tauri::command(async)]
pub fn shutdown() -> Res<()> {
    // La versión de desarrollo no apaga nada.
    if cfg!(debug_assertions) {
        return Err(tr("Esto solo se puede cambiar en la app instalada.", "This can only be changed in the installed app.").into());
    }
    let (program, args): (&str, &[&str]) = if cfg!(windows) {
        ("shutdown", &["/s", "/t", "0"])
    } else if cfg!(target_os = "macos") {
        ("osascript", &["-e", "tell application \"System Events\" to shut down"])
    } else {
        ("systemctl", &["poweroff"])
    };
    let mut cmd = std::process::Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let out = cmd.output().map_err(err)?;
    if out.status.success() {
        Ok(())
    } else {
        Err(format!("{}: {}", tr("No se pudo apagar el equipo", "Couldn't shut down the computer"), String::from_utf8_lossy(&out.stderr).trim()))
    }
}

/// Muestra la ventana al arrancar, salvo que Windows haya abierto Telar y vaya a la bandeja.
#[tauri::command]
pub fn system_ready(app: AppHandle, close_to_tray: bool) {
    if !(close_to_tray && std::env::args().any(|a| a == AUTOSTART_ARG)) {
        show(&app);
    }
}

/// Fichero que recuerda que se quiso abrir con Windows: al reinstalar, el desinstalador borra la entrada del registro.
fn autostart_mark(app: &AppHandle) -> Option<std::path::PathBuf> {
    Some(app.path().app_local_data_dir().ok()?.join("autostart"))
}

/// La entrada está aunque se haya desactivado desde el Administrador de tareas, y eso se respeta.
#[cfg(windows)]
fn autostart_entry(app: &AppHandle) -> bool {
    let mut cmd = std::process::Command::new("reg");
    cmd.args(["query", r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run", "/v", &app.package_info().name]);
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    cmd.output().is_ok_and(|o| o.status.success())
}

#[cfg(not(windows))]
fn autostart_entry(app: &AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

fn remember_autostart(app: &AppHandle, on: bool) {
    let Some(mark) = autostart_mark(app) else { return };
    if on {
        let _ = mark.parent().map(std::fs::create_dir_all);
        let _ = std::fs::write(mark, "");
    } else {
        let _ = std::fs::remove_file(mark);
    }
}

/// Al arrancar: apunta lo que hay y repone la entrada si una reinstalación se la llevó.
fn keep_autostart(app: &AppHandle) {
    if autostart_entry(app) {
        remember_autostart(app, true);
    } else if autostart_mark(app).is_some_and(|m| m.exists()) {
        let _ = app.autolaunch().enable();
    }
}

#[tauri::command(async)]
pub fn autostart_get(app: AppHandle) -> Res<bool> {
    app.autolaunch().is_enabled().map_err(err)
}

#[tauri::command(async)]
pub fn autostart_set(app: AppHandle, on: bool) -> Res<()> {
    if cfg!(debug_assertions) {
        return Err(tr("Esto solo se puede cambiar en la app instalada.", "This can only be changed in the installed app.").into());
    }
    let launcher = app.autolaunch();
    if on { launcher.enable() } else { launcher.disable() }.map_err(err)?;
    remember_autostart(&app, on);
    Ok(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn turns_css_colors_into_colorref() {
        assert_eq!(super::colorref("#102030"), Some(0x0030_2010));
        assert_eq!(super::colorref("red"), None);
    }

    use super::power_allows;

    #[test]
    fn battery_limits_keeping_awake() {
        assert!(power_allows(1, 5, 101), "enchufado siempre");
        assert!(power_allows(0, 31, 30) && !power_allows(0, 29, 30));
        assert!(!power_allows(0, 100, 101) && !power_allows(0, 255, 30) && power_allows(0, 255, 0));
    }
}
