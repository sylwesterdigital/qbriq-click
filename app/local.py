"""Run a local-only studio and worker, sharing one data directory."""

import os
import signal
import subprocess
import sys
import threading
from werkzeug.serving import make_server
from studio import create_app


def main():
    port = int(os.getenv("QBRIQ_PORT", "5178"))
    app = create_app(public=False)
    server = make_server("127.0.0.1", port, app, threaded=True)
    server.timeout = 0.5
    worker = subprocess.Popen([sys.executable, "worker.py"])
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
        if worker.poll() is None:
            worker.terminate()
            try:
                worker.wait(timeout=8)
            except subprocess.TimeoutExpired:
                worker.kill()
                worker.wait()


if __name__ == "__main__":
    main()
