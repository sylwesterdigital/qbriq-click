"""Run a local-only studio and worker, sharing one data directory."""

import os
import signal
import subprocess
import sys
import threading
from werkzeug.serving import make_server
from studio import create_app
import dreamshaper


def main():
    port = int(os.getenv("QBRIQ_PORT", "5178"))
    app = create_app(public=False)
    server = make_server("127.0.0.1", port, app, threaded=True)
    server.timeout = 0.5
    worker = subprocess.Popen([sys.executable, "worker.py"], start_new_session=True)
    installer = None
    if dreamshaper.supported():
        installer = subprocess.Popen([sys.executable, "dreamshaper.py", "install"], start_new_session=True)
    done = threading.Event()

    def halt(*args):
        done.set()

    signal.signal(signal.SIGTERM, halt)
    signal.signal(signal.SIGINT, halt)
    try:
        print(f"qbriq.click • http://127.0.0.1:{port} • Ctrl+C to stop", flush=True)
        while not done.is_set():
            if worker.poll() is not None:
                raise SystemExit("Worker stopped. Check whether this workspace is already in use.")
            server.handle_request()
    finally:
        server.server_close()
        for child in (worker, installer):
            if child is None or child.poll() is not None:
                continue
            try:
                os.killpg(child.pid, signal.SIGTERM)
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
            except ProcessLookupError:
                pass


if __name__ == "__main__":
    main()
