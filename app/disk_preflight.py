"""Read-only update/storage preflight. Never bypass the production media guard."""
import argparse
from pathlib import Path
import shutil
import tempfile

MIN_FREE = 1024**3  # 512 MiB media reserve plus test/render/install working space.


def volume_path(path):
    """Find the nearest existing ancestor (a new runtime may not exist yet)."""
    path = Path(path).expanduser().resolve()
    while not path.exists():
        if path == path.parent:
            raise OSError("No available volume")
        path = path.parent
    return path


def space_problem(paths, minimum=MIN_FREE):
    """Return one actionable diagnostic, deduplicating paths on the same volume."""
    problems = []
    devices = {}
    for label, value in paths:
        try:
            path = volume_path(value)
            dev = path.stat().st_dev
            if dev not in devices:
                devices[dev] = [shutil.disk_usage(path).free, []]
            devices[dev][1].append(label)
        except OSError:
            problems.append(f"cannot measure free space for {label}")
    for free, labels in devices.values():
        if free < minimum:
            problems.append(f"{'/'.join(labels)}: {free/1024**3:.2f} GiB available")
    if problems:
        return ("Insufficient physical disk space for update · " + "; ".join(problems)
                + f" · at least {minimum/1024**3:.2f} GiB free per volume required. "
                  "Free disk space and retry; existing projects and active releases are retained.")
    return None


def check_update_space(root, runtime, temp=None):
    if temp is None:
        try:
            temp = tempfile.gettempdir()
        except OSError:
            return "Insufficient physical disk space or no writable temporary directory. Free disk space before running update tests."
    return space_problem([("release", root), ("Python runtime", runtime), ("test temporary files", temp)])


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    parser.add_argument("runtime")
    args = parser.parse_args(argv)
    problem = check_update_space(args.root, args.runtime)
    if problem:
        print("[WARN ] " + problem, flush=True)
        print("[WARN ] Regression suite not started; no further provisioning will run.", flush=True)
        return 75
    print("[OK   ] Physical disk space preflight passed", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
