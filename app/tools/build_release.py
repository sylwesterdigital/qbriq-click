#!/usr/bin/env python3
"""Build a portable full release from a reviewed local working copy."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import zipfile


def build(root, out):
    paths = [root / "watch-updates.sh"]
    for p in sorted((root / "app").rglob("*")):
        if p.is_symlink():
            raise ValueError("No symbolic links in a release")
        if p.is_file() and p.name not in (".DS_Store",) and "__pycache__" not in p.parts:
            if p.name != ".gitignore" and (
                any(f.startswith(".") for f in p.relative_to(root).parts)
                or p.suffix
                not in (
                    ".py",
                    ".js",
                    ".json",
                    ".md",
                    ".txt",
                    ".woff",
                    ".woff2",
                    ".html",
                    ".svg",
                    ".png",
                    ".jpg",
                    ".webp",
                    ".mp3",
                    ".css",
                    ".sh",
                    ".mjs",
                    ".ico",
                    ".jpeg",
                )
            ):
                raise ValueError("Unexpected file " + str(p))
            paths.append(p)
    meta = json.loads((root / "app/version.json").read_text())
    version = meta["version"]
    if not re.fullmatch(r"\d+\.\d+\.\d+", version) or meta["project"] != "qbriq-click":
        raise ValueError("Incorrect project version metadata")
    w = re.search(r"^VERSION='(\d+\.\d+\.\d+)'$", paths[0].read_text(), re.M)[1]
    data = {p.relative_to(root).as_posix(): p.read_bytes() for p in paths}
    manifest = {
        "project": "qbriq-click",
        "version": version,
        "watcher": w,
        "format": 1,
        "sha256": {k: hashlib.sha256(v).hexdigest() for k, v in data.items()},
    }
    data["manifest.json"] = (json.dumps(manifest, sort_keys=True, indent=2) + "\n").encode()
    out.mkdir(parents=True, exist_ok=True)
    dest = out / f"QBRIQ_CLICK_RELEASE_v{version}.zip"
    temp = dest.with_suffix(".part")
    with zipfile.ZipFile(temp, "w") as z:
        for name, content in data.items():
            info = zipfile.ZipInfo(name, (2026, 12, 17, 0, 0, 0))
            info.create_system = 3
            info.external_attr = (0o100755 if name.endswith(".sh") else 0o100644) << 16
            z.writestr(info, content, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    temp.replace(dest)
    print(dest.name, hashlib.sha256(dest.read_bytes()).hexdigest())
    return dest


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser()
    parser.add_argument("--out", type=Path, default=root / "dist")
    build(root, parser.parse_args().out)
