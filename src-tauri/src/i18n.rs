//! Idioma de lo que escribe el lado nativo. Lo decide la interfaz al arrancar.
use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);

pub fn english() -> bool {
    ENGLISH.load(Ordering::Relaxed)
}

pub fn set_english(on: bool) {
    ENGLISH.store(on, Ordering::Relaxed);
}

/// El texto en el idioma elegido.
pub fn tr(es: &'static str, en: &'static str) -> &'static str {
    if english() { en } else { es }
}
