"""Initialize a new, empty, loopback-only HyperEVM index. Never reuse a volume."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import time

NAME = "ophis-hype-999-index"
IMAGE = "sha256:fcb42bde725ce998f4bc9329d5570181253ccf96c1d1aeab513e787cdbeabaec"
SCHEMA = "501e8cf09be20aa255ac7bb4615db37e4b5db16a6a06c86d0a27532da2c616d9"


def docker(*args, body=b""):
    result = subprocess.run(["docker", *args], input=body, capture_output=True, timeout=90)
    if result.returncode:
        # Keep SQL, container environment and connection details out of the report.
        raise RuntimeError(f"database operation failed ({args[0]})")
    return result.stdout.strip()


def sql(statement, user="postgres", db="postgres"):
    return docker("exec", "-i", NAME, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
                  "-U", user, "-d", db, body=statement)


def main():
    os.umask(0o077)
    config = Path("config")
    schema = Path("data/schema.sql").read_bytes()
    if (hashlib.sha256(schema).hexdigest() != SCHEMA or config.is_symlink()
            or config.stat().st_uid != os.getuid() or config.stat().st_mode & 0o077):
        raise RuntimeError("unverified schema or unsafe directory")
    volume = NAME + "-data"
    if (docker("context", "show") != b"colima" or
            docker("ps", "-aq", "--filter", f"name=^/{NAME}$") or
            volume in docker("volume", "ls", "-q").decode().splitlines()):
        raise RuntimeError("refusing to alter an existing deployment")
    with (config / "db").open("x") as f:
        password = secrets.token_hex(18)
        f.write(password)
    with (config / "auth").open("x") as f:
        f.write(secrets.token_hex(32))
    docker("volume", "create", volume)
    start_database()
    sql(("CREATE ROLE hype LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '"
         + password + "';\nCREATE DATABASE hype OWNER hype;\n").encode())
    sql(schema, "hype", "hype")
    if sql(b"SHOW data_checksums;") != b"on" or sql(
            b"SELECT rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication "
            b"FROM pg_roles WHERE rolname=current_user;", "hype", "hype") != b"f":
        raise RuntimeError("unsafe database configuration")
    print("isolated database initialized, data checksums enabled, restricted role")


def start_database():
    volume = NAME + "-data"
    docker("volume", "inspect", volume)
    if docker("ps", "-q", "--filter", f"volume={volume}"):
        raise RuntimeError("database volume is already in use")
    docker("run", "-d", "--name", NAME, "--platform", "linux/arm64", "--pull=never",
           "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
           "--user", "70:70", "--ulimit", "core=0:0", "--pids-limit", "96", "--cpus=1",
           "--restart=unless-stopped", "--memory=560m", "--memory-swap=560m",
           "--log-opt", "max-size=2m", "--log-opt", "max-file=2",
           "--mount", f"type=volume,source={volume},target=/var/lib/postgresql/data",
           "--tmpfs", "/var/run/postgresql:rw,noexec,nosuid,nodev,size=1m,mode=0700,uid=70,gid=70",
           "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=4m,mode=0700,uid=70,gid=70",
           "-p", "127.0.0.1:15999:5432", "-e", "POSTGRES_PASSWORD_FILE=/var/run/postgresql/boot",
           "-e", "POSTGRES_INITDB_ARGS=--auth-host=scram-sha-256 --data-checksums",
           "--entrypoint", "sh", IMAGE, "-ec",
           'umask 077; head -c 36 /dev/urandom | base64 > "$POSTGRES_PASSWORD_FILE"; '
           'exec docker-entrypoint.sh postgres -c shared_buffers=32MB -c max_connections=60 '
           '-c max_wal_size=96MB -c min_wal_size=32MB -c max_parallel_workers=0 '
           '-c log_min_error_statement=panic')
    for _ in range(60):
        try:
            docker("exec", NAME, "pg_isready", "-h", "127.0.0.1", "-U", "postgres")
            break
        except RuntimeError:
            time.sleep(0.5)
    else:
        raise RuntimeError("database not ready")
    cfg = json.loads(docker("inspect", NAME))[0]["HostConfig"]
    if cfg["PortBindings"] != {"5432/tcp": [{"HostIp": "127.0.0.1", "HostPort": "15999"}]}:
        raise RuntimeError("unexpected published port")


if __name__ == "__main__":
    main()
