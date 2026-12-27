//! Si se llega a la API de Claude. Solo abre una conexión: no envía datos.
use std::{
    net::{TcpStream, ToSocketAddrs},
    time::Duration,
};

#[tauri::command(async)]
pub fn online() -> bool {
    // Con un intermediario o una API propia, la conexión directa no dice nada.
    if ["HTTPS_PROXY", "https_proxy", "ANTHROPIC_BASE_URL"].iter().any(|v| std::env::var_os(v).is_some()) {
        return true;
    }
    ("api.anthropic.com", 443)
        .to_socket_addrs()
        .is_ok_and(|mut a| a.any(|a| TcpStream::connect_timeout(&a, Duration::from_secs(4)).is_ok()))
}
