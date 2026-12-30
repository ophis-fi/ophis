//! Foreground Mini session. Only the matching service user can read its V3 file.
//! Replace this process with the fixed release executable. Never export a key.
use std::{
    env, fs,
    io::{self, IsTerminal, Read, Write},
    os::{
        fd::OwnedFd,
        unix::{fs::MetadataExt, net::UnixStream, process::CommandExt},
    },
    path::Path,
    process::{Command, ExitCode, Stdio},
};
use zeroize::Zeroizing;

const ROOT: &str = "/Library/OphisHyperEVM-999";
const READ: &str = "http://127.0.0.1:18599";
const SEND: &str = "https://rpc.hyperliquid.xyz/evm";
const REFUND: &str = "0x5Ff730AcBA9cCe2B077cA9edA55136d35E6493ef";
const FLOW: &str = "0xd031Ce1C577caD1530BD8283CaA6a6a106A5b61B";

fn invalid() -> io::Error {
    io::Error::from(io::ErrorKind::InvalidInput)
}

fn unlock(file: &Path, mut source: impl Read) -> io::Result<UnixStream> {
    let mut password = Zeroizing::new([0u8; 64]);
    source.read_exact(&mut *password)?;
    if source.read(&mut [0])? != 0
        || !password
            .iter()
            .all(|n| matches!(n, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(invalid());
    }
    let bytes =
        Zeroizing::new(eth_keystore::decrypt_key(file, &password[..]).map_err(|_| invalid())?);
    if bytes.len() != 32 {
        return Err(invalid());
    }
    let (reader, mut writer) = UnixStream::pair()?;
    writer.write_all(&bytes)?;
    Ok(reader)
}

fn check_file(path: &Path, uid: u32, mode: u32) -> io::Result<()> {
    let file = fs::symlink_metadata(path)?;
    if !file.is_file() || file.uid() != uid || file.mode() & 0o7777 != mode || file.nlink() != 1 {
        return Err(invalid());
    }
    Ok(())
}

fn run(role: &str) -> io::Result<()> {
    let root = Path::new(ROOT);
    let this = env::current_exe()?.canonicalize()?;
    let release = this.parent().ok_or_else(invalid)?;
    if release.parent() != Some(root) || io::stdin().is_terminal() {
        return Err(invalid());
    }
    for dir in [root, release] {
        let info = fs::symlink_metadata(dir)?;
        if !info.is_dir() || info.uid() != 0 || info.mode() & 0o7777 != 0o711 {
            return Err(invalid());
        }
    }
    check_file(&this, 0, 0o555)?;
    let (user, file, var) = match role {
        "driver" => (503, "solver-999.json", "OPHIS_INTER_SERVICE_AUTH_TOKEN"),
        "refunder" => (504, "refund-999.json", "DB_URL"),
        _ => return Err(invalid()),
    };
    let exe = release.join(role);
    let store = root.join(file);
    check_file(&exe, 0, 0o555)?;
    check_file(&store, user, 0o400)?;
    let fees = root.join(format!("fees-v1-{role}"));
    check_file(&fees, 0, 0o444)?;
    // Refuse the unlock before reading its password if this role cannot reserve gas.
    fs::OpenOptions::new().read(true).append(true).open(fees)?;
    let mut command = Command::new(exe);
    command
        .env_clear()
        .current_dir("/")
        .env("PATH", "/usr/bin:/bin")
        .env("LOG", "warn")
        .env("LOG_FILTER", "warn")
        .env("RUST_LOG", "warn")
        .env("TOKIO_WORKER_THREADS", "1")
        .env("RAYON_NUM_THREADS", "1")
        .env(var, env::var_os(var).ok_or_else(invalid)?);
    if role == "driver" {
        let config = release.join("driver.toml");
        check_file(&config, 0, 0o444)?;
        command
            .args([
                "--addr",
                "127.0.0.1:19099",
                "--ethrpc",
                READ,
                "--block-stream-poll-interval",
                "2s",
                "--ethrpc-max-concurrent-requests",
                "2",
                "--config",
            ])
            .arg(config);
    } else {
        command.args([
            "--node-url",
            SEND,
            "--chain-id",
            "999",
            "--metrics-bind-ip",
            "127.0.0.1",
            "--metrics-port",
            "19292",
            "--ethflow-contracts",
            FLOW,
            "--min-price-deviation-bps=-1000",
            "--min-validity-duration",
            "0s",
            "--start-priority-fee-tip",
            "1000000",
            "--max-gas-price",
            "1500000000",
            "--refunder-stdin-address",
            REFUND,
        ]);
    }
    let input = OwnedFd::from(unlock(&store, io::stdin().lock())?);
    Err(command.stdin(Stdio::from(input)).exec())
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args().skip(1).collect();
    if args == ["--help"] {
        println!("ophis-session driver|refunder  (protected foreground service)");
        return ExitCode::SUCCESS;
    }
    if let [role] = args.as_slice() {
        let _ = run(role);
    }
    eprintln!("Protected HyperEVM startup refused.");
    ExitCode::FAILURE
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_private_stream_and_closed_writer() {
        let dir = tempfile::tempdir().unwrap();
        let mut rng = rand::rngs::OsRng;
        let password = [b'a'; 64];
        let (expected, name) = eth_keystore::new(dir.path(), &mut rng, password, None).unwrap();
        let p = dir.path().join(name);
        let mut out = Vec::new();
        unlock(&p, &password[..])
            .unwrap()
            .read_to_end(&mut out)
            .unwrap();
        assert!(out == expected && out.len() == 32);
        for bad in [
            &password[..63],
            &[b'a'; 65][..],
            &[b'b'; 64][..],
            &[b'X'; 64][..],
        ] {
            assert!(unlock(&p, bad).is_err());
        }
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&p, &link).unwrap();
        assert!(check_file(&link, 0, 0o555).is_err());
        assert!(run("driver").is_err());
        assert!(run("refunder").is_err());
    }
}
