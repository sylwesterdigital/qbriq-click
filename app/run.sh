#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
export QBRIQ_DATA="${QBRIQ_DATA:-$ROOT/.qbriq/data}"
export QBRIQ_PUBLIC=0
export PYTHONDONTWRITEBYTECODE=1
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
umask 077
VENV="${QBRIQ_VENV:-$ROOT/.qbriq/venv}"
mkdir -p "$ROOT/.qbriq"
if [[ ! -e "$ROOT/.qbriq/.gitignore" ]]; then
    printf '*\n' > "$ROOT/.qbriq/.gitignore"
fi
for tool in ffmpeg ffprobe; do
  command -v "$tool" >/dev/null || { echo 'Install FFmpeg first. On macOS run brew install ffmpeg'; exit 1; }
done
# Check space before creating a venv or installing dependencies on update.
# A normal launch remains available so the user can manage their media.
BOOT_PY="$VENV/bin/python"
if [[ ! -x "$BOOT_PY" ]]; then
  BOOT_PY=""
  for P in python3.12 python3.13 python3.14 python3.11 python3.10 python3; do
    if command -v "$P" >/dev/null && "$P" -c 'import sys; assert sys.version_info >= (3,10)' 2>/dev/null; then
      BOOT_PY="$(command -v "$P")"
      break
    fi
  done
fi
[[ -n "$BOOT_PY" && -x "$BOOT_PY" ]] || { echo 'Install Python 3.10 or newer. On a Mac run brew install python@3.12'; exit 1; }
if [[ "${1:-}" = --test ]]; then
  "$BOOT_PY" -B disk_preflight.py "$ROOT" "$VENV"
fi
if [[ ! -x "$VENV/bin/python" ]]; then
  "$BOOT_PY" -m venv "$VENV"
fi
PY="$VENV/bin/python"
if ! cmp -s requirements.txt "$VENV/.requirements"; then
  "$PY" -m pip install --disable-pip-version-check -r requirements.txt
  cp requirements.txt "$VENV/.requirements"
fi
if [[ "${1:-}" = --test ]]; then
  "$PY" -B disk_preflight.py "$ROOT" "$VENV"
  exec "$PY" -m unittest discover -s tests -v
fi
exec "$PY" local.py
