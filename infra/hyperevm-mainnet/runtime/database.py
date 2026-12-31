"""Initialize a new, empty, loopback-only HyperEVM index. Never reuse a volume."""
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import subprocess
import time

NAME = "ophis-hype-999-index"
STORE = "ophis-hype-999-credentials"
# Cover the pinned image's declared volume. No password goes into a Docker
# environment, command argument, application file or persistent volume.
PRIVATE = "/var/lib/postgresql/data"
MOUNT = "rw,noexec,nosuid,nodev,size=16k,mode=0700,uid=70,gid=70"
LENGTH = {"db": 36, "auth": 64}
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


def store_id():
    store = json.loads(docker("inspect", "--type=container", STORE))[0]
    host = store["HostConfig"]
    if (store["Image"] != IMAGE or not store["State"]["Running"]
            or host["NetworkMode"] != "none" or not host["ReadonlyRootfs"]
            or host["Privileged"] or host["LogConfig"]["Type"] != "none"
            or host["Memory"] <= 0 or host["MemorySwap"] != host["Memory"]
            or host["Tmpfs"] != {PRIVATE: MOUNT} or host["Binds"] or store["Mounts"]):
        raise ValueError("unsafe service credential store")
    return store["Id"]


def check_credentials():
    # Check restart readiness without returning either credential to the monitor.
    docker("exec", store_id(), "sh", "-ec", r'''
        cd "$1"
        for file in db auth; do
            n=$2; shift
            test ! -L "$file" && test -f "$file" || exit 1
            test "$(stat -c '%u:%a:%h:%s' "$file")" = "70:600:1:$n"
            grep -Eq "^[0-9a-f]{$n}$" "$file"
        done''', "check", PRIVATE, str(LENGTH["db"]), str(LENGTH["auth"]))


def credential(name):
    if name not in LENGTH:
        raise ValueError("unknown service credential")
    data = docker("exec", store_id(), "cat", f"{PRIVATE}/{name}")
    if len(data) != LENGTH[name] or not re.fullmatch(b"[a-f0-9]+", data):
        raise ValueError("invalid service credential")
    return data.decode("ascii")


def start_credentials():
    if docker("context", "show") != b"colima":
        raise RuntimeError("local context required")
    # A name collision must stop the launch, never replace a running store.
    cid = docker("run", "-d", "--rm", "--name", STORE, "--pull=never", "--network=none",
                 "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
                 "--user", "70:70", "--ulimit", "core=0:0", "--pids-limit", "12", "--cpus=0.1",
                 "--memory=12m", "--memory-swap=12m", "--log-driver=none", "--no-healthcheck",
                 "--tmpfs", f"{PRIVATE}:{MOUNT}", "--entrypoint", "/bin/sleep", IMAGE, "infinity").decode()
    if not re.fullmatch(r"[a-f0-9]{64}", cid):
        raise RuntimeError("invalid credential container ID")
    try:
        if store_id() != cid:
            raise RuntimeError("credential container changed")
        for name, length in LENGTH.items():
            value = secrets.token_hex(length // 2)
            docker("exec", "-i", cid, "sh", "-ec", 'set -C; umask 077; cat > "$1"', "init",
                   f"{PRIVATE}/{name}", body=value.encode())
            if credential(name) != value:
                raise RuntimeError("credential initialization failed")
        check_credentials()
    except BaseException:
        # The fixed name could already refer to a replacement. Only clean up our ID.
        docker("rm", "-f", cid)
        raise


def rotate_login():
    if (docker("context", "show") != b"colima" or sql(b"SHOW password_encryption") != b"scram-sha-256"
            or sql(b"SELECT rolcanlogin AND NOT (rolsuper OR rolcreaterole OR rolcreatedb "
                   b"OR rolreplication OR rolbypassrls) AND NOT EXISTS (SELECT FROM "
                   b"pg_stat_activity WHERE usename='hype') FROM pg_roles WHERE rolname='hype'") != b"t"):
        raise RuntimeError("stop services and verify the restricted database login")
    # psql hashes locally so the raw password never appears in an SQL statement.
    line = credential("db").encode() + b"\n"
    docker("exec", "-i", NAME, "psql", "-XqAt", "-v", "ON_ERROR_STOP=1",
           "-U", "postgres", "-d", "postgres", "-c", r"\password hype", body=line * 2)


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
    start_credentials()
    docker("volume", "create", volume)
    start_database()
    sql(b"CREATE ROLE hype LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;\n"
        b"CREATE DATABASE hype OWNER hype;\n")
    rotate_login()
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
