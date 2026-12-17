#!/usr/bin/env python3
"""Ubuntu 22.04+ • private releases, isolated nginx site, TLS and rollback."""

import argparse
import fcntl
import hashlib
import http.client
import json
import os
from pathlib import Path
import pwd
import re
import shutil
import socket
import sqlite3
import subprocess
import sys
import time
import urllib.request

DOMAIN = "qbriq.click"
APP = "qbriq-click"
PORT = 18767
PORT_FILE = Path("/var/www/qbriq.click/.backend-port")
BASE = Path("/var/www/qbriq.click")
REL = BASE / "releases"
LIVE = BASE / "current"
PREV = BASE / "previous"
DATA = Path("/var/lib/qbriq-click")
SITE = Path("/etc/nginx/sites-available/qbriq.click")
ENABLED = Path("/etc/nginx/sites-enabled/qbriq.click")
CERT = Path("/etc/letsencrypt/live/qbriq.click")
UNITS = {name: Path("/etc/systemd/system") / (name + ".service") for name in [APP, APP + "-worker"]}
MARK = "# Managed by qbriq-click v1"
ACME = """  location ^~ /.well-known/acme-challenge/ { root /var/www/qbriq.click/acme; try_files $uri =404; }
"""
HTTP = (
    MARK
    + """
server {
  listen 80;
  listen [::]:80;
  server_name qbriq.click;
"""
    + ACME
    + """  location / { return 503; }
}
"""
)
TLS = HTTP.replace("return 503;", "return 301 https://qbriq.click$request_uri;") + """
server {
  listen 443 ssl;
  listen [::]:443 ssl;
  server_name qbriq.click;
  ssl_certificate /etc/letsencrypt/live/qbriq.click/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/qbriq.click/privkey.pem;
  ssl_protocols TLSv1.2 TLSv1.3;
  client_max_body_size 251m;
  add_header X-Content-Type-Options nosniff always;
  add_header Strict-Transport-Security "max-age=86400" always;
  location / {
    proxy_pass http://127.0.0.1:18767;
    proxy_http_version 1.1;
    proxy_set_header Host qbriq.click;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_read_timeout 500s;
    proxy_send_timeout 500s;
    proxy_max_temp_file_size 0;
  }
}
"""


def unit(worker):
    run = (
        "python worker.py"
        if worker
        else f"gunicorn --no-control-socket --bind 127.0.0.1:{PORT} --workers 1 --threads 6 --timeout 480 --graceful-timeout 30 'studio:create_app()'"
    )
    return MARK + f"""
[Unit]
Description=qbriq.click {'render worker' if worker else 'studio'}
After=network-online.target
Wants=network-online.target
[Service]
Type=simple
User=qbriq-click
Group=qbriq-click
WorkingDirectory={LIVE}
Environment=QBRIQ_PUBLIC=1
Environment=QBRIQ_DATA={DATA}
Environment=PYTHONDONTWRITEBYTECODE=1
Environment=HOME={DATA}
ExecStart={LIVE}/.venv/bin/{run}
Restart=always
RestartSec=4
UMask=0077
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ReadWritePaths={DATA}
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
TimeoutStopSec=45
[Install]
WantedBy=multi-user.target
"""


def progress(message, level="STEP"):
    """Structured deployment progress, colour on TTY, plain output over SSH."""
    stamp = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    palette = {"OK": "\033[32m", "WARN": "\033[33m", "FAIL": "\033[31m"}
    line = f"{stamp}  [{level:<5}] {message}"
    if sys.stdout.isatty() and not os.getenv("NO_COLOR") and os.getenv("TERM", "") != "dumb":
        line = palette[level] + line + "\033[0m" if level in palette else line
    print(line, flush=True)


def require(ok, message):
    if not ok:
        raise RuntimeError(message)


def run(*args, timeout=180, check=True, **kw):
    p = subprocess.run([str(s) for s in args], text=True, capture_output=True, timeout=timeout, **kw)
    if check:
        require(
            not p.returncode,
            " ".join(str(a) for a in args[:3]) + " failed\n" + (p.stdout + p.stderr)[-1800:],
        )
    return p


def write(path, text):
    temp = path.with_name(path.name + ".new-" + str(os.getpid()))
    with temp.open("x") as f:
        f.write(text)
    temp.chmod(0o644)
    temp.replace(path)


def release_target(dest):
    """Compare canonical paths, including when a parent of the release root is linked."""
    target = dest.resolve()
    require(
        not dest.is_symlink() and target.is_dir() and target.parent == REL.resolve(),
        "Invalid release target",
    )
    return target


def point(link, dest):
    if not dest:
        link.unlink(missing_ok=True)
        return
    dest = release_target(dest)
    temp = BASE / (".swap-" + str(os.getpid()))
    temp.unlink(missing_ok=True)
    temp.symlink_to(dest)
    temp.replace(link)


def version_of(path):
    return json.loads((path / "version.json").read_text())["version"]


def dns():
    ip = os.getenv("QBRIQ_EXPECTED_IP", "46.62.232.64")
    addrs = socket.getaddrinfo(DOMAIN, 443, 0, socket.SOCK_STREAM)
    ipv4 = {r[4][0] for r in addrs if r[0] == socket.AF_INET}
    ipv6 = {r[4][0] for r in addrs if r[0] == socket.AF_INET6}
    require(
        ipv4 == {ip}, f"Point the A record for {DOMAIN} only at {ip} and wait for DNS. Found {ipv4}."
    )
    if ipv6:
        import ipaddress

        local = run("ip", "-j", "-6", "addr", "show").stdout
        installed = {
            ipaddress.ip_address(i["local"])
            for n in json.loads(local)
            for i in n.get("addr_info", [])
            if "local" in i
        }
        require(
            all(ipaddress.ip_address(a) in installed for a in ipv6),
            "Check the AAAA record for qbriq.click.",
        )
    progress("DNS verified", "OK")


def port_available(port):
    """Probe only loopback; never terminate or reconfigure the current listener."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(("127.0.0.1", port))
            return True
        except OSError as exc:
            if exc.errno == 98:  # EADDRINUSE on Linux
                return False
            raise


def managed_service_active():
    """An active unit is not proof that an arbitrary port belongs to QBRIQ."""
    return (UNITS[APP].is_file()
            and UNITS[APP].read_text().startswith(MARK + "\n")
            and run("systemctl", "is-active", "--quiet", APP, check=False).returncode == 0)


def managed_listener_port():
    """Read the managed service's actual configured bind port, never infer ownership."""
    if not UNITS[APP].is_file():
        return None
    content = UNITS[APP].read_text()
    require(content.startswith(MARK + "\n"), "Refusing unmanaged QBRIQ service")
    matches = re.findall(r"--bind\s+127\.0\.0\.1:(\d{4,5})(?=\s)", content)
    require(len(matches) == 1, "Cannot identify QBRIQ managed service port")
    return int(matches[0])


def verified_qbriq_listener(port):
    """An occupied port is ours only if the live endpoint identifies QBRIQ."""
    try:
        conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
        try:
            conn.request("GET", "/api/health", headers={"Host": DOMAIN})
            response = conn.getresponse()
            if response.status != 200:
                return False
            body = response.read(8192)
            return json.loads(body).get("project") == APP
        finally:
            conn.close()
    except (OSError, ValueError, http.client.HTTPException):
        return False


def select_backend_port():
    """Reuse QBRIQ's own listener or migrate away from a foreign occupied port."""
    global PORT
    require(not PORT_FILE.is_symlink(), "Refusing symlinked backend port configuration")
    configured = None
    if PORT_FILE.exists():
        raw = PORT_FILE.read_text().strip()
        require(raw.isascii() and raw.isdecimal() and 1024 <= int(raw) <= 65535,
                "Invalid QBRIQ backend port configuration")
        configured = int(raw)
    service_port = managed_listener_port()
    active = managed_service_active()
    # A running managed unit may reuse only its own configured port. If the
    # service is inactive, an occupied port is never assumed to be ours.
    preferred = configured or service_port or 18767
    if port_available(preferred) or (active and service_port == preferred and verified_qbriq_listener(preferred)):
        PORT = preferred
        return
    for candidate in range(18767, 18968):
        if port_available(candidate):
            PORT = candidate
            return
    raise RuntimeError("No free QBRIQ loopback port in 18767-18967; other services untouched")


def persist_backend_port():
    """Store selected port atomically; migration is allowed only after ownership checks."""
    require(not PORT_FILE.is_symlink(), "Refusing symlinked backend port configuration")
    if PORT_FILE.exists() and PORT_FILE.read_text().strip() == str(PORT):
        return
    write(PORT_FILE, str(PORT) + "\n")


def check_managed():
    for path in [SITE, *UNITS.values()]:
        require(
            not path.is_symlink() and (not path.exists() or path.read_text().startswith(MARK + "\n")),
            "Refusing to overwrite unmanaged " + str(path),
        )
    if ENABLED.exists() or ENABLED.is_symlink():
        require(
            ENABLED.is_symlink() and ENABLED.resolve() == SITE.resolve(),
            "Different nginx vhost occupies qbriq.click",
        )
    for path in (BASE, REL, DATA):
        require(not path.is_symlink(), "Unexpected symlink " + str(path))
    for path in (LIVE, PREV):
        if path.exists() or path.is_symlink():
            require(path.is_symlink() and path.resolve().parent == REL.resolve(), "Invalid release link")
    if shutil.which("nginx"):
        raw = run("nginx", "-T").stdout
        for section in raw.split("# configuration file "):
            label = section.split(":", 1)[0]
            if label in (str(ENABLED), str(SITE)):
                continue
            require(
                not re.search(
                    r"(?m)^\s*server_name\s+[^;#]*(?<![\w.-])qbriq\.click(?=[;\s])", section
                ),
                "Another nginx block already serves qbriq.click",
            )
    if not port_available(PORT):
        require(managed_service_active() and managed_listener_port() == PORT
                and verified_qbriq_listener(PORT),
                f"Port {PORT} is occupied by an unverified process; no process was modified")


def packages():
    needed = []
    for tool, pkg in [("nginx", "nginx"), ("ffmpeg", "ffmpeg"), ("certbot", "certbot")]:
        if not shutil.which(tool):
            needed.append(pkg)
    if run("python3", "-c", "import venv,ensurepip", check=False).returncode:
        needed.append("python3-venv")
    if needed:
        run("apt-get", "update", timeout=420)
        run(
            "apt-get",
            "install",
            "-y",
            "--no-install-recommends",
            *needed,
            env={**os.environ, "DEBIAN_FRONTEND": "noninteractive"},
            timeout=480,
        )
    run("systemctl", "enable", "--now", "nginx")
    if not run("systemctl", "cat", "certbot.timer", check=False).returncode:
        run("systemctl", "enable", "--now", "certbot.timer")


def prepare_paths():
    BASE.mkdir(parents=True, exist_ok=True)
    REL.mkdir(exist_ok=True)
    (BASE / "acme").mkdir(exist_ok=True)
    try:
        account = pwd.getpwnam(APP)
        require(
            account.pw_dir == str(DATA) and account.pw_uid != 0,
            "Existing service account is unmanaged",
        )
    except KeyError:
        run(
            "useradd",
            "--system",
            "--user-group",
            "--no-create-home",
            "--home-dir",
            DATA,
            "--shell",
            "/usr/sbin/nologin",
            APP,
        )
    DATA.mkdir(mode=0o700, exist_ok=True)
    shutil.chown(DATA, APP, APP)
    DATA.chmod(0o700)


def certificate():
    if (CERT / "fullchain.pem").exists() and (CERT / "privkey.pem").exists():
        return
    args = [
        "certbot",
        "certonly",
        "--webroot",
        "-w",
        BASE / "acme",
        "--non-interactive",
        "--cert-name",
        DOMAIN,
        "-d",
        DOMAIN,
        "--deploy-hook",
        "systemctl reload nginx",
    ]
    accounts = sorted(
        p.name
        for p in Path("/etc/letsencrypt/accounts/acme-v02.api.letsencrypt.org/directory").glob("*")
        if p.is_dir()
    )
    specific = os.getenv("QBRIQ_CERTBOT_ACCOUNT")
    email = os.getenv("QBRIQ_CERTBOT_EMAIL")
    if specific or accounts:
        require(
            specific in accounts if specific else len(accounts) == 1,
            "Select the existing QBRIQ_CERTBOT_ACCOUNT",
        )
        args += ["--account", specific or accounts[0]]
    else:
        require(
            email and "@" in email and os.getenv("QBRIQ_AGREE_TOS") == "1",
            "First Certbot registration needs QBRIQ_CERTBOT_EMAIL and QBRIQ_AGREE_TOS=1",
        )
        args += ["--email", email, "--agree-tos"]
    write(SITE, HTTP)
    if not ENABLED.is_symlink():
        ENABLED.symlink_to(SITE)
    reload_nginx()
    run(*args, timeout=250)


def reload_nginx():
    run("nginx", "-t")
    run("systemctl", "reload", "nginx")


def health(ver, external=False):
    for _ in range(30):
        try:
            if external:
                with urllib.request.urlopen("https://qbriq.click/api/health", timeout=4) as resp:
                    info = json.load(resp)
            else:
                conn = http.client.HTTPConnection("127.0.0.1", PORT, timeout=3)
                conn.request("GET", "/api/health", headers={"Host": DOMAIN})
                info = json.loads(conn.getresponse().read())
                conn.close()
            if (
                info.get("version") == ver
                and info.get("worker")
                and info.get("ok")
                and info.get("project") == APP
                and not run(
                    "systemctl", "is-active", "--quiet", APP + "-worker", check=False
                ).returncode
            ):
                return
        except (OSError, ValueError, http.client.HTTPException):
            pass
        time.sleep(1)
    raise RuntimeError("Failed " + ("HTTPS" if external else "loopback") + " health check")


def verify(stage, ver):
    m = json.loads((stage / "manifest.json").read_text())
    require(
        m["project"] == APP and m["version"] == ver == version_of(stage / "app"),
        "Wrong staged release",
    )
    files = {f.relative_to(stage).as_posix() for f in (stage / "app").rglob("*") if f.is_file()}
    require(files == {f for f in m["sha256"] if f.startswith("app/")}, "Unexpected staged contents")
    for f in files:
        path = stage / f
        require(
            not path.is_symlink() and hashlib.sha256(path.read_bytes()).hexdigest() == m["sha256"][f],
            f + " failed SHA-256",
        )


def prepare_release(stage, ver):
    dest = REL / ("v" + ver)
    digest = hashlib.sha256((stage / "manifest.json").read_bytes()).hexdigest()
    marker = dest / ".manifest-hash"
    if dest.exists():
        require(
            marker.is_file() and marker.read_text() == digest,
            "Existing version differs or is incomplete. Inspect " + str(dest),
        )
        return dest
    shutil.copytree(stage / "app", dest)
    try:
        for p in [dest, *dest.rglob("*")]:
            p.chmod(0o755 if p.is_dir() or p.suffix == ".sh" else 0o644)
        env = dest / ".venv"
        run("python3", "-m", "venv", env)
        py = env / "bin/python"
        run(
            py,
            "-m",
            "pip",
            "install",
            "--disable-pip-version-check",
            "-r",
            dest / "requirements.txt",
            timeout=400,
        )
        account = pwd.getpwnam(APP)
        run(
            py,
            "-B",
            "-m",
            "unittest",
            "discover",
            "-s",
            "tests",
            "-v",
            cwd=dest,
            env={"PATH": "/usr/bin:/bin", "HOME": str(DATA), "TMPDIR": "/tmp"},
            user=account.pw_uid,
            group=account.pw_gid,
            timeout=240,
        )
        write(marker, digest)
        return dest
    except Exception:
        shutil.rmtree(dest)
        raise


def backup():
    path = DATA / "studio.sqlite"
    if path.is_file():
        target = BASE / "backups"
        target.mkdir(mode=0o700, exist_ok=True)
        with (
            sqlite3.connect(path) as src,
            sqlite3.connect(target / f"studio-{time.time_ns()}.sqlite") as out,
        ):
            src.backup(out)


def activate(dest):
    dest = release_target(dest)
    old = release_target(LIVE.resolve()) if LIVE.is_symlink() else None
    saved = {p: p.read_text() if p.exists() else None for p in [SITE, *UNITS.values()]}
    had_site = ENABLED.is_symlink()
    original_port = PORT_FILE.read_text() if PORT_FILE.exists() else None
    try:
        progress("Checking TLS certificate and renewal")
        certificate()
        progress("Backing up persistent application data")
        backup()
        for name, path in UNITS.items():
            write(path, unit(name.endswith("-worker")))
        progress("Configuring QBRIQ-managed systemd units")
        run("systemctl", "daemon-reload")
        run("systemctl", "enable", *UNITS.keys())
        if old:
            run("systemctl", "stop", *UNITS.keys())
        point(LIVE, dest)
        (DATA / "worker.beat").unlink(missing_ok=True)
        progress("Starting QBRIQ application and worker")
        run("systemctl", "restart", *UNITS.keys())
        progress("Checking private backend health")
        health(version_of(dest))
        write(SITE, TLS.replace("127.0.0.1:18767", f"127.0.0.1:{PORT}"))
        if not ENABLED.is_symlink():
            ENABLED.symlink_to(SITE)
        progress("Validating and reloading Nginx site configuration")
        reload_nginx()
        progress("Checking public HTTPS health and deployed version")
        health(version_of(dest), True)
        persist_backend_port()
        if old and old != dest:
            point(PREV, old)
        progress("DEPLOYED https://qbriq.click/ v" + version_of(dest), "OK")
    except Exception:
        progress("Activation failed. Restoring prior configuration.", "FAIL")
        run("systemctl", "stop", *UNITS.keys(), check=False)
        if not old:
            run("systemctl", "disable", *UNITS.keys(), check=False)
        point(LIVE, old)
        if not had_site:
            ENABLED.unlink(missing_ok=True)
        if original_port is None:
            PORT_FILE.unlink(missing_ok=True)
        else:
            write(PORT_FILE, original_port)
        for path, original in saved.items():
            if original is None:
                path.unlink(missing_ok=True)
            else:
                write(path, original)
        run("systemctl", "daemon-reload")
        if old:
            run("systemctl", "restart", *UNITS.keys())
        reload_nginx()
        raise


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stage", type=Path)
    ap.add_argument("--version")
    ap.add_argument("--rollback", action="store_true")
    args = ap.parse_args()
    require(
        os.geteuid() == 0 and sys.version_info >= (3, 10), "Run on Ubuntu as root with Python 3.10+"
    )
    os.umask(0o022)
    with open("/run/lock/qbriq-click.lock", "a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        if args.rollback:
            require(PREV.is_symlink(), "No previous release")
            select_backend_port()
            check_managed()
            activate(PREV.resolve())
            return
        require(args.stage and re.fullmatch(r"\d+\.\d+\.\d+", args.version), "Invalid arguments")
        progress("Verifying staged release v" + args.version)
        verify(args.stage, args.version)
        progress("Checking DNS and QBRIQ-only port ownership")
        dns()
        select_backend_port()
        check_managed()
        progress("QBRIQ configuration ownership verified", "OK")
        if LIVE.is_symlink():
            require(
                tuple(map(int, args.version.split(".")))
                >= tuple(map(int, version_of(LIVE).split("."))),
                "Refusing downgrade",
            )
        progress("Checking server dependencies")
        packages()
        progress("Preparing isolated release directories")
        prepare_paths()
        dest = prepare_release(args.stage, args.version)
        activate(dest)


if __name__ == "__main__":
    main()
