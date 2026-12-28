//! Estado de Git de la carpeta de una sesión. Solo lee.
use std::process::Command;

use serde::Serialize;

#[derive(Debug, Default, PartialEq, Serialize)]
pub struct Status {
    branch: String,
    /// Archivos con cambios sin guardar en un commit, nuevos incluidos.
    changed: u32,
    conflicts: u32,
    /// Commits por subir y por bajar; nada si la rama no sigue a ninguna remota.
    ahead: Option<u32>,
    behind: Option<u32>,
}

fn parse(out: &str) -> Status {
    let mut s = Status::default();
    for line in out.lines() {
        if let Some(head) = line.strip_prefix("# branch.head ") {
            s.branch = head.replace("(detached)", crate::i18n::tr("sin rama", "no branch"));
        } else if let Some(ab) = line.strip_prefix("# branch.ab ") {
            let mut n = ab.split(' ').map(|n| n.trim_start_matches(['+', '-']).parse().ok());
            (s.ahead, s.behind) = (n.next().flatten(), n.next().flatten());
        } else if line.starts_with("u ") {
            s.conflicts += 1;
        } else if line.starts_with(['1', '2', '?']) {
            s.changed += 1;
        }
    }
    s
}

#[tauri::command(async)]
pub fn git_status(path: String) -> Option<Status> {
    let mut cmd = Command::new("git");
    // Sin bloqueos, para no estorbar a lo que Claude esté haciendo; sin fsmonitor, que es
    // un programa que la configuración del repositorio haría ejecutar.
    cmd.args(["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v2", "--branch"])
        .current_dir(path);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000); // sin ventana de consola
    let out = cmd.output().ok().filter(|o| o.status.success())?;
    Some(parse(&String::from_utf8_lossy(&out.stdout)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_porcelain_status() {
        let s = parse("# branch.head main\n# branch.ab +2 -1\n1 .M x\n? nuevo\nu UU y\n");
        assert_eq!(s, Status { branch: "main".into(), changed: 2, conflicts: 1, ahead: Some(2), behind: Some(1) });
    }
}
