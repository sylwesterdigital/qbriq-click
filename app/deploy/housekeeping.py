"""Conservative, QBRIQ-only storage recovery for the Ubuntu deployment lock."""

import json
import os
from pathlib import Path
import re
import shutil
import stat
import sys

from disk_preflight import MIN_FREE, volume_path, space_problem

VERSION = re.compile(r"v(\d+)\.(\d+)\.(\d+)")
RUNTIME = re.compile(r"python-\d+")
HASH = re.compile(r"[0-9a-f]{64}")


def owned_directory(path):
    """Only installer-owned, non-writable-by-others real directories."""
    try:
        info = path.lstat()
        return (stat.S_ISDIR(info.st_mode) and info.st_uid == os.geteuid()
                and not info.st_mode & 0o022)
    except OSError:
        return False


def owned_file(path):
    try:
        info = path.lstat()
        return (stat.S_ISREG(info.st_mode) and info.st_uid == os.geteuid()
                and not info.st_mode & 0o022)
    except OSError:
        return False


def version(path):
    match = VERSION.fullmatch(path.name)
    return tuple(map(int, match.groups())) if match else None


def verified_release(path, allowed):
    """Recognise releases created by install.prepare_release, not arbitrary folders."""
    if not owned_directory(path) or version(path) is None:
        return False
    try:
        marker = path / ".manifest-hash"
        metadata = path / "version.json"
        if not (owned_file(marker) and owned_file(metadata)):
            return False
        if not HASH.fullmatch(marker.read_text().strip()):
            return False
        meta = json.loads(metadata.read_text())
        if meta.get("project") != "qbriq-click" or "v" + meta.get("version", "") != path.name:
            return False
        # Unrecognised contents may be an operator's files; leave these releases alone.
        return all(child.name in allowed for child in path.iterdir())
    except (OSError, ValueError, TypeError):
        return False


def mount_paths():
    """Include bind mounts, which os.path.ismount can miss."""
    if sys.platform != "linux":
        return set()
    paths = set()
    # Fail closed if the Linux mount list cannot be read.
    for line in Path("/proc/self/mountinfo").read_text().splitlines():
        field = line.split()[4]
        decoded = re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), field)
        paths.add(Path(decoded))
    return paths


def deletable(path, root, mounts):
    return (path.parent == root and owned_directory(path)
            and path.resolve() == path and shutil.rmtree.avoids_symlink_attacks
            and not any(m == path or path in m.parents for m in mounts))


def referenced(path, release_root, runtime_root):
    """Protect direct and chained .venv links, including the owner of older venvs."""
    releases, runtimes, seen = set(), set(), set()
    target = path / ".venv"
    for _ in range(64):
        # Resolve parent components, but not the final .venv link yet.
        target = target.parent.resolve() / target.name
        if target in seen:
            raise OSError("Cyclic runtime link")
        seen.add(target)
        if release_root in target.parents:
            releases.add(release_root / target.relative_to(release_root).parts[0])
        if runtime_root in target.parents:
            runtimes.add(runtime_root / target.relative_to(runtime_root).parts[0])
        if not target.is_symlink():
            return releases, runtimes
        target = target.parent / os.readlink(target)
    raise OSError("Runtime link chain too long")


def candidates(base, release_root, live, prev, stage_app, requested_version):
    """Return oldest verified release and orphan-runtime candidates; no mutation."""
    base, release_root = Path(base), Path(release_root)
    if not owned_directory(base) or not owned_directory(release_root):
        return [], []
    base, release_root = base.resolve(), release_root.resolve()
    runtime_root = base / "runtimes"
    if release_root != base / "releases" or runtime_root.is_symlink():
        return [], []
    if runtime_root.exists() and not owned_directory(runtime_root):
        return [], []
    if not live.is_symlink():
        return [], []  # Never guess what to delete on a fresh/unmanaged installation.
    active = live.resolve(strict=True)
    if active.parent != release_root or version(active) is None:
        return [], []
    keep = {active, release_root / ("v" + requested_version)}
    if prev.exists() or prev.is_symlink():
        previous = prev.resolve(strict=True)
        if not prev.is_symlink() or previous.parent != release_root:
            return [], []
        keep.add(previous)
    children = list(release_root.iterdir())
    if any(p.is_symlink() for p in children):
        return [], []  # Unexpected release aliases: dependency ownership uncertain.
    allowed = {p.name for p in Path(stage_app).iterdir()} | {
        ".venv", ".manifest-hash", "__pycache__",
    }
    mounts = mount_paths()
    eligible = set()
    for p in children:
        if (version(p) is not None and version(p) < version(active)
                and verified_release(p, allowed) and deletable(p, release_root, mounts)):
            eligible.add(p)
        else:
            keep.add(p)
    # Keep dependencies of every surviving/unknown release. Iterate to a fixed point.
    pending = list(keep)
    visited = set()
    while pending:
        p = pending.pop()
        if p in visited or not p.is_dir():
            continue
        visited.add(p)
        owners, _ = referenced(p, release_root, runtime_root)
        pending.extend(owners - keep)
        keep.update(owners)
    # A retired release can itself own another retired release's Python runtime.
    # Remove dependants before their owner so a partially completed cleanup
    # never leaves surviving code with a broken runtime chain.
    all_references = set()
    used = set()
    for p in children:
        if p.is_dir():
            owners, envs = referenced(p, release_root, runtime_root)
            all_references.update(owners - {p})
            used.update(envs)
    old = sorted(eligible - keep - all_references, key=version)
    # Runtimes are only orphaned if no *existing* release needs them.
    # Recompute after removing a release; never infer absence from a deletion plan.
    orphaned = []
    if runtime_root.is_dir():
        for env in sorted(runtime_root.iterdir()):
            if (env not in used and RUNTIME.fullmatch(env.name)
                    and owned_file(env / "pyvenv.cfg")
                    and deletable(env, runtime_root, mounts)):
                orphaned.append(env)
    return old, orphaned


def low_devices(paths):
    result = set()
    for _, path in paths:
        p = volume_path(path)
        if shutil.disk_usage(p).free < MIN_FREE:
            result.add(p.stat().st_dev)
    return result


def recover(paths, base, release_root, live, prev, stage_app, requested_version, log):
    """Remove only old managed software on a low volume; remeasure after each removal."""
    problem = space_problem(paths)
    if not problem:
        return None
    log(problem, "WARN")
    while problem:
        try:
            low = low_devices(paths)
            old, orphaned = candidates(base, release_root, live, prev, stage_app, requested_version)
            # Existing unused environments first; then retire one old release and
            # reevaluate its dependencies. Never delete a healthy-volume candidate.
            target = next((p for p in [*orphaned, *old] if p.stat().st_dev in low), None)
            if target is None:
                log("No more eligible QBRIQ deployment files on the low-space volume.", "WARN")
                return problem
            before = shutil.disk_usage(target).free
            log("Reclaiming obsolete QBRIQ deployment files: " + str(target), "STEP")
            shutil.rmtree(target)
            after = shutil.disk_usage(target.parent).free
            log(f"Storage reclaimed · {max(0, after-before)/1024**3:.2f} GiB · {after/1024**3:.2f} GiB free", "OK")
        except (OSError, ValueError, RuntimeError) as exc:
            log("Storage recovery stopped safely: " + str(exc), "WARN")
            return problem
        problem = space_problem(paths)
    log("Physical disk space recovered; continuing deployment", "OK")
    return None
