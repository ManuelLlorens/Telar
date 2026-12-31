//! Servidores de desarrollo: puertos HTTP que escuchan los procesos lanzados desde cada terminal.
use std::{
    collections::HashMap,
    io::{Read, Write},
    net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream},
    time::Duration,
};

#[cfg(windows)]
mod os {
    use std::{collections::HashMap, ptr::null_mut};

    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        NetworkManagement::IpHelper::{
            GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
        },
        System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
        },
    };

    /// Cada proceso con su padre y el nombre de su ejecutable.
    pub fn processes() -> HashMap<u32, (u32, String)> {
        let mut out = HashMap::new();
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE {
                return out;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = size_of::<PROCESSENTRY32W>() as u32;
            let mut more = Process32FirstW(snapshot, &mut e);
            while more != 0 {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                let name = String::from_utf16_lossy(&e.szExeFile[..len]).to_lowercase();
                out.insert(e.th32ProcessID, (e.th32ParentProcessID, name));
                more = Process32NextW(snapshot, &mut e);
            }
            CloseHandle(snapshot);
        }
        out
    }

    /// La tabla de puertos a la escucha: un contador seguido de las filas.
    fn table<Row: Copy>(family: u32) -> Vec<Row> {
        let mut size = 0;
        let class = TCP_TABLE_OWNER_PID_LISTENER;
        unsafe { GetExtendedTcpTable(null_mut(), &mut size, 0, family, class, 0) };
        // Holgura por si aparece otro puerto entre las dos llamadas.
        size += 1024;
        let mut buf = vec![0u32; size as usize / 4 + 1];
        if unsafe { GetExtendedTcpTable(buf.as_mut_ptr().cast(), &mut size, 0, family, class, 0) } != 0 {
            return vec![];
        }
        let rows = unsafe { buf.as_ptr().add(1) }.cast::<Row>();
        (0..buf[0] as usize).map(|i| unsafe { rows.add(i).read_unaligned() }).collect()
    }

    /// Puertos a la escucha con el proceso que los tiene.
    pub fn listening() -> Vec<(u32, u16)> {
        const IPV4: u32 = 2;
        const IPV6: u32 = 23;
        let port = |raw: u32| u16::from_be(raw as u16);
        let mut out: Vec<(u32, u16)> =
            table::<MIB_TCPROW_OWNER_PID>(IPV4).iter().map(|r| (r.dwOwningPid, port(r.dwLocalPort))).collect();
        out.extend(table::<MIB_TCP6ROW_OWNER_PID>(IPV6).iter().map(|r| (r.dwOwningPid, port(r.dwLocalPort))));
        out
    }
}

#[cfg(not(windows))]
mod os {
    use super::{parse_processes, parse_sockets};
    use std::{collections::HashMap, process::Command};

    fn output(program: &str, args: &[&str]) -> String {
        let out = Command::new(program).args(args).output();
        out.map(|o| String::from_utf8_lossy(&o.stdout).into_owned()).unwrap_or_default()
    }

    /// Cada proceso con su padre y el nombre de su ejecutable.
    pub fn processes() -> HashMap<u32, (u32, String)> {
        parse_processes(&output("ps", &["-axo", "pid=,ppid=,comm="]))
    }

    /// Puertos a la escucha con el proceso que los tiene.
    pub fn listening() -> Vec<(u32, u16)> {
        #[cfg(target_os = "macos")]
        let text = output("lsof", &["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
        #[cfg(not(target_os = "macos"))]
        let text = output("ss", &["-ltnpH"]);
        parse_sockets(&text)
    }
}

/// Salida de `ps -axo pid=,ppid=,comm=`; en macOS la orden viene con su ruta.
#[cfg(any(test, not(windows)))]
fn parse_processes(text: &str) -> HashMap<u32, (u32, String)> {
    text.lines()
        .filter_map(|line| {
            let (pid, rest) = line.trim_start().split_once(char::is_whitespace)?;
            let (parent, command) = rest.trim_start().split_once(char::is_whitespace)?;
            let name = command.trim().rsplit('/').next()?.to_lowercase();
            Some((pid.parse().ok()?, (parent.parse().ok()?, name)))
        })
        .collect()
}

/// Los puertos de `lsof -Fpn` (macOS) o de `ss -ltnpH` (Linux).
#[cfg(any(test, not(windows)))]
fn parse_sockets(text: &str) -> Vec<(u32, u16)> {
    let port = |address: &str| address.rsplit(':').next()?.parse::<u16>().ok();
    let mut out = vec![];
    let mut owner = None;
    for line in text.lines() {
        if let Some(pid) = line.strip_prefix('p') {
            owner = pid.parse::<u32>().ok();
        } else if let Some(address) = line.strip_prefix('n') {
            out.extend(owner.zip(port(address)));
        } else if let Some(port) = line.split_whitespace().nth(3).and_then(port) {
            let pids = line.split("pid=").skip(1).filter_map(|p| p.split(',').next()?.parse::<u32>().ok());
            out.extend(pids.map(|pid| (pid, port)));
        }
    }
    out
}

/// Si `pid` desciende de `root`.
fn descends(processes: &HashMap<u32, (u32, String)>, mut pid: u32, root: u32) -> bool {
    // El límite corta los ciclos que puede dejar un número de proceso reutilizado.
    for _ in 0..32 {
        match processes.get(&pid) {
            Some((parent, _)) if *parent == root => return true,
            Some((parent, _)) if *parent != 0 => pid = *parent,
            _ => break,
        }
    }
    false
}

fn speaks_http(port: u16) -> bool {
    let wait = Duration::from_millis(400);
    [SocketAddr::from((Ipv4Addr::LOCALHOST, port)), SocketAddr::from((Ipv6Addr::LOCALHOST, port))]
        .iter()
        .find_map(|a| TcpStream::connect_timeout(a, wait).ok())
        .is_some_and(|mut s| {
            let mut head = [0; 5];
            let _ = s.set_read_timeout(Some(wait));
            s.write_all(b"HEAD / HTTP/1.0\r\nHost: localhost\r\n\r\n").is_ok()
                && s.read_exact(&mut head).is_ok()
                && &head == b"HTTP/"
        })
}

/// Procesos con un servidor web descendientes de `root`, cada uno con su puerto.
fn found(processes: &HashMap<u32, (u32, String)>, listening: &[(u32, u16)], root: u32) -> Vec<(u32, u16)> {
    let mut out: Vec<(u32, u16)> = listening
        .iter()
        // Los puertos del propio Claude Code no son servidores del proyecto.
        .filter(|(pid, _)| processes.get(pid).is_some_and(|p| p.1 != "claude.exe" && p.1 != "claude"))
        .filter(|(pid, _)| descends(processes, *pid, root))
        .copied()
        .collect();
    out.retain(|&(_, port)| speaks_http(port));
    out
}

#[tauri::command(async)]
pub fn servers(pids: Vec<u32>) -> HashMap<u32, Vec<u16>> {
    let mut out = HashMap::new();
    if pids.is_empty() {
        return out;
    }
    let processes = os::processes();
    let listening = os::listening();
    for root in pids {
        let mut ports: Vec<u16> = found(&processes, &listening, root).into_iter().map(|(_, port)| port).collect();
        ports.sort_unstable();
        ports.dedup();
        if !ports.is_empty() {
            out.insert(root, ports);
        }
    }
    out
}

/// Los terminales del sistema que tienen algún programa en marcha.
#[tauri::command(async)]
pub fn busy_shells(pids: Vec<u32>) -> Vec<u32> {
    let processes = os::processes();
    pids.into_iter().filter(|&pid| processes.values().any(|p| p.0 == pid)).collect()
}

/// Detiene los servidores de un terminal, con lo que cuelgue de ellos. Hay que hacerlo antes de
/// cerrarlo: sin Claude Code ya no se sabe que eran suyos.
#[tauri::command(async)]
pub fn stop_servers(pid: u32) {
    let processes = os::processes();
    let mut owners: Vec<u32> = found(&processes, &os::listening(), pid).into_iter().map(|(p, _)| p).collect();
    owners.sort_unstable();
    owners.dedup();
    for owner in owners {
        kill_tree(&processes, owner);
    }
}

#[cfg(windows)]
fn kill_tree(_: &HashMap<u32, (u32, String)>, owner: u32) {
    let mut cmd = std::process::Command::new("taskkill");
    cmd.args(["/T", "/F", "/PID", &owner.to_string()]);
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let _ = cmd.output();
}

#[cfg(not(windows))]
fn kill_tree(processes: &HashMap<u32, (u32, String)>, owner: u32) {
    let tree = processes.keys().copied().filter(|&p| descends(processes, p, owner)).chain([owner]);
    let _ = std::process::Command::new("kill").args(tree.map(|p| p.to_string())).output();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_unix_listings() {
        let ps = parse_processes("  10     1 /usr/local/bin/node\n  11    10 vite dev\n");
        assert_eq!(ps[&10], (1, "node".to_string()));
        assert_eq!(ps[&11].0, 10);
        assert_eq!(parse_sockets("p42\nf3\nn*:5173\nn[::1]:5174\n"), [(42, 5173), (42, 5174)]);
        let ss = r#"LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("node",pid=7,fd=20))"#;
        assert_eq!(parse_sockets(ss), [(7, 3000)]);
    }

    #[test]
    fn finds_an_http_server_of_a_child_process() {
        let server = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = server.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for mut s in server.incoming().flatten() {
                let _ = s.read(&mut [0; 128]);
                let _ = s.write_all(b"HTTP/1.0 200 OK\r\n\r\n");
            }
        });
        // Este proceso cuelga de cargo: visto desde él, el puerto es de un hijo.
        let parent = os::processes()[&std::process::id()].0;
        assert!(servers(vec![parent])[&parent].contains(&port));
    }
}
