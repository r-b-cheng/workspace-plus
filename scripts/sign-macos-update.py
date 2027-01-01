"""Sign the verified macOS archive with Tauri and build the static update feed.

Offline signing from the release tag (requires npm ci, minisign and the original
TAURI_SIGNING_PRIVATE_KEY or TAURI_SIGNING_PRIVATE_KEY_PATH in the environment):

    gh release download "$tag" --dir "$dist"
    python3 scripts/sign-macos-update.py "$dist"
    gh release upload "$tag" "$dist"/*.app.tar.gz.sig "$dist/latest.json"
    gh release edit "$tag" --draft=false --verify-tag
"""

import base64
import hashlib
import json
import os
import plistlib
import subprocess
import sys
import tarfile
import tempfile
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
RELEASES = "https://github.com/r-b-cheng/workspace-plus/releases/download"


def check_artifacts(folder, config):
    name = f"Workspace-Plus-v{config['version']}-macOS-universal"
    archive = folder / f"{name}.app.tar.gz"
    checksums = (folder / "SHA256SUMS").read_text().splitlines()
    for artifact in (archive, folder / f"{name}.dmg"):
        digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
        if f"{digest}  {artifact.name}" not in checksums:
            sys.exit(f"Checksum mismatch for {artifact.name}")

    with tarfile.open(archive, "r:gz") as bundle:
        info = bundle.extractfile(f"{config['productName']}.app/Contents/Info.plist")
        metadata = plistlib.loads(info.read())
    if (metadata["CFBundleIdentifier"] != config["identifier"]
            or metadata["CFBundleShortVersionString"] != config["version"]):
        sys.exit("Update does not match the configured bundle identifier and version")
    return archive


def sign(archive, config):
    version = config["version"]
    env = os.environ.copy()
    env.setdefault("TAURI_SIGNING_PRIVATE_KEY_PASSWORD", "")
    subprocess.run(
        [ROOT / "node_modules/.bin/tauri", "signer", "sign", "--app-version", version, archive],
        env=env, check=True, stdout=subprocess.DEVNULL,
    )
    signature = Path(f"{archive}.sig").read_text().strip()
    with tempfile.TemporaryDirectory() as work:
        key = Path(work) / "updater.pub"
        sig = Path(work) / "update.minisig"
        key.write_bytes(base64.b64decode(config["plugins"]["updater"]["pubkey"]))
        sig.write_bytes(base64.b64decode(signature))
        comment = subprocess.check_output(
            ["minisign", "-V", "-Q", "-m", archive, "-p", key, "-x", sig], text=True,
        )
        if f"version:{version}" not in comment.strip().split("\t"):
            sys.exit("Signature does not bind the release version")
    return signature


def main(folder):
    config = json.loads((ROOT / "src-tauri/tauri.conf.json").read_text())
    version = config["version"]
    archive = check_artifacts(folder, config)
    update = {
        "url": f"{RELEASES}/v{version}/{archive.name}",
        "signature": sign(archive, config),
    }
    manifest = {
        "version": version,
        "pub_date": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "platforms": {"darwin-aarch64": update, "darwin-x86_64": update},
    }
    (folder / "latest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main(Path(sys.argv[1]).resolve())
