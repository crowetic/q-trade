#!/usr/bin/env python3
"""Package built QDN app contents and verify the ZIP against dist, without publishing."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import zipfile

root = Path(__file__).resolve().parents[1]
metadata = json.loads((root / "package.json").read_text())
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--testnet", action="store_true")
args = parser.parse_args()
version = metadata["testnetVersion" if args.testnet else "version"]
dist = root / ("dist-testnet" if args.testnet else "dist")
if not (dist / "index.html").is_file():
    raise SystemExit("Build dist before packaging")
if args.testnet != ("<title>Q-Trade · Testnet</title>" in (dist / "index.html").read_text()):
    raise SystemExit("Unexpected build profile")
name = "Q-Trade-Testnet" if args.testnet else "Q-Trade"
target = root / f"{name}-{version}.zip"
files = sorted(path for path in dist.rglob("*") if path.is_file())
(root / "release-builds").mkdir(exist_ok=True)
with tempfile.NamedTemporaryFile(dir=root / "release-builds", suffix=".zip", delete=False) as temp:
    staged = Path(temp.name)
try:
    with zipfile.ZipFile(staged, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in files:
            entry = zipfile.ZipInfo(path.relative_to(dist).as_posix(), date_time=(2026, 1, 1, 0, 0, 0))
            entry.compress_type = zipfile.ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes())
    with zipfile.ZipFile(staged) as archive:
        if archive.testzip() is not None:
            raise SystemExit("ZIP CRC check failed")
        assert sorted(archive.namelist()) == [path.relative_to(dist).as_posix() for path in files]
        for path in files:
            assert archive.read(path.relative_to(dist).as_posix()) == path.read_bytes()
    digest = hashlib.sha256(staged.read_bytes()).hexdigest()
    if target.exists() and target.read_bytes() != staged.read_bytes():
        raise SystemExit("An artifact with this version already exists; increment the test version")
    staged.replace(target)
    proof = {"version": version, "commit": subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip(),
             "dirty": bool(subprocess.check_output(["git", "status", "--porcelain"], cwd=root, text=True)),
             "artifact": target.name, "bytes": target.stat().st_size, "sha256": digest, "files": len(files)}
    (root / "release-builds" / f"{name}-{version}.json").write_text(json.dumps(proof, indent=2) + "\n")
    print(f"{digest}  {target}")
finally:
    staged.unlink(missing_ok=True)
