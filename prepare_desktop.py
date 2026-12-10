# Copyright 2026 Infranet Technologies, PBC
# Author: Ashish Thakwani
# SPDX-License-Identifier: BUSL-1.1

"""Build and configure the publisher's Inbox desktop OAuth image."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile


ROOT = Path(__file__).resolve().parent
UPSTREAM = "https://github.com/elie222/inbox-zero.git"
REVISION = "cbbd824a8bdb8c59d979d920094589c84be60ea7"
PATCH = ROOT / "patches" / "google-desktop.patch"
CLIENT_ID = re.compile(r"[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com")
IMAGE_DIGEST = re.compile(r"[^\s@]+@sha256:[0-9a-f]{64}")


def checkout(directory):
    def git(*args):
        subprocess.run(["git", *args], cwd=directory, check=True)

    git("init", "--quiet")
    git("fetch", "--quiet", "--depth=1", UPSTREAM, REVISION)
    git("checkout", "--quiet", "--detach", REVISION)
    git("apply", "--check", str(PATCH))
    git("apply", str(PATCH))


def configured_manifest(manifest, client, image):
    if not isinstance(client, dict):
        raise ValueError("Expected the Desktop app JSON downloaded from Google")
    installed = client.get("installed")
    client_id = installed.get("client_id") if isinstance(installed, dict) else None
    if not isinstance(client_id, str) or not CLIENT_ID.fullmatch(client_id):
        raise ValueError("Expected the Desktop app JSON downloaded from Google")
    if not IMAGE_DIGEST.fullmatch(image):
        raise ValueError("Pass an Inbox desktop image pinned by SHA-256 digest")

    manifest["image"] = {"name": image}
    manifest["hash"] = hashlib.md5(f"/{image}".encode()).hexdigest()
    manifest["env"] = [
        entry for entry in manifest["env"]
        if entry["key"] != "INBOX_GOOGLE_DESKTOP_CLIENT_ID"
    ]
    manifest["env"].append({"key": "INBOX_GOOGLE_DESKTOP_CLIENT_ID", "value": client_id})
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="action", required=True)
    subparsers.add_parser("check", help="Apply the patch and run the Node 24 checks")
    build = subparsers.add_parser("publish-image", help="Build and push the patched Inbox image")
    build.add_argument("--platform", required=True, help="For example linux/arm64")
    build.add_argument("--tag", required=True, help="Use a new, versioned registry tag")
    configure = subparsers.add_parser("configure", help="Set the image and public desktop client ID")
    configure.add_argument("--client", type=Path, required=True)
    configure.add_argument("--image", required=True)
    options = parser.parse_args()
    if options.action == "configure":
        manifest = ROOT / ".block"
        result = configured_manifest(
            json.loads(manifest.read_text()),
            json.loads(options.client.read_text()),
            options.image,
        )
        print(json.dumps(result, indent=2))
        return

    with tempfile.TemporaryDirectory(prefix="inbox-desktop-") as work:
        checkout(Path(work))
        if options.action == "check":
            subprocess.run(
                ["node", str(ROOT / "tests" / "google_desktop.mjs"), work],
                check=True,
            )
        else:
            subprocess.run(
                ["docker", "buildx", "build", "--platform", options.platform,
                 "--push", "--tag", options.tag, "--file", "docker/Dockerfile.local",
                 "--label", f"org.opencontainers.image.revision={REVISION}", "."],
                cwd=work,
                check=True,
            )


if __name__ == "__main__":
    main()
