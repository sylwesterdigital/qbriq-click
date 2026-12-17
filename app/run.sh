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
if [[ ! -x "$VENV/bin/python" ]]; then
  for P in python3.12 python3.13 python3.14 python3.11 python3.10 python3; do
    if command -v "$P" >/dev/null && "$P" -c 'import sys; assert sys.version_info >= (3,10)' 2>/dev/null; then
      "$P" -m venv "$VENV"
      break
    fi
  done
fi
PY="$VENV/bin/python"
[[ -x "$PY" ]] || { echo 'Install Python 3.10 or newer. On a Mac run brew install python@3.12'; exit 1; }
if ! cmp -s requirements.txt "$VENV/.requirements"; then
  "$PY" -m pip install --disable-pip-version-check -r requirements.txt
  cp requirements.txt "$VENV/.requirements"
fi
if [[ "${1:-}" = --test ]]; then
  exec "$PY" -m unittest discover -s tests -v
fi
exec "$PY" local.py
