# Copyright 2026 Infranet Technologies, PBC
# Author: Ashish Thakwani
# SPDX-License-Identifier: BUSL-1.1

"""Build and configure the publisher's Inbox OAuth image."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parent
UPSTREAM = "https://github.com/elie222/inbox-zero.git"
REVISION = "cbbd824a8bdb8c59d979d920094589c84be60ea7"
PATCH = ROOT / "patches" / "google-desktop.patch"
BROKER_PATCH = ROOT / "patches" / "google-broker.patch"
WORKOS_PATCH = ROOT / "patches" / "workos-device.patch"
PIPES_PATCH = ROOT / "patches" / "workos-pipes.patch"
GMAIL_HANDOFF_PATCH = ROOT / "patches" / "inbox-gmail-handoff.patch"
ROUTER_GOOGLE_PATCH = ROOT / "patches" / "router-google.patch"
BRANDED_LOGIN_PATCH = ROOT / "patches" / "branded-login.patch"
LOGIN_HOMEPAGE_PATCH = ROOT / "patches" / "login-homepage.patch"
OUTLOOK_PATCH = ROOT / "patches" / "outlook-broker.patch"
GENERIC_MAIL_PATCH = ROOT / "patches" / "generic-mail.patch"
OWNED_SIGN_IN_PATCH = ROOT / "patches" / "owned-sign-in.patch"
DIRECT_GMAIL_PATCH = ROOT / "patches" / "direct-gmail.patch"
CLIENT_ID = re.compile(r"[0-9]+-[A-Za-z0-9_-]+\.apps\.googleusercontent\.com")
IMAGE_DIGEST = re.compile(r"[^\s@]+@sha256:[0-9a-f]{64}")
DESKTOP_CLIENT_ID = "INBOX_GOOGLE_DESKTOP_CLIENT_ID"
DESKTOP_OAUTH = "INBOX_GOOGLE_DESKTOP_OAUTH"
BROKER_URL = "INBOX_GOOGLE_BROKER_URL"
PIPES_ORIGIN = "INBOX_WORKOS_PIPES_ORIGIN"
WORKOS_ISSUER = "INBOX_WORKOS_ISSUER"
WORKOS_CLIENT_ID = "INBOX_WORKOS_CLIENT_ID"
ROUTER_AUTH = "INBOX_ROUTER_AUTH"
ROUTER_GOOGLE = "INBOX_ROUTER_GOOGLE"
TOKEN_URL = "INBOX_GMAIL_TOKEN_URL"
LEGACY_TOKEN_PROXY = "INBOX_GMAIL_TOKEN_PROXY"
SHARED_AUTH_FLAGS = ("INBOX_SHARED_STACKHUB", "NEXT_PUBLIC_INBOX_SHARED_STACKHUB",
                     "INBOX_MICROSOFT_PIPES_ORIGIN", "INBOX_GENERIC_MAIL",
                     "INBOX_STACKHUB_ISSUER", "INBOX_STACKHUB_OWNED_AUTH", "INBOX_GMAIL_STACKHUB_ORIGIN")


def checkout(directory):
    def git(*args):
        subprocess.run(["git", *args], cwd=directory, check=True)

    git("init", "--quiet")
    git("fetch", "--quiet", "--depth=1", UPSTREAM, REVISION)
    git("checkout", "--quiet", "--detach", REVISION)
    for patch in (PATCH, BROKER_PATCH, WORKOS_PATCH, PIPES_PATCH, GMAIL_HANDOFF_PATCH,
                  ROUTER_GOOGLE_PATCH, BRANDED_LOGIN_PATCH, LOGIN_HOMEPAGE_PATCH, OUTLOOK_PATCH, GENERIC_MAIL_PATCH,
                  OWNED_SIGN_IN_PATCH, DIRECT_GMAIL_PATCH):
        git("apply", "--check", str(patch))
        git("apply", str(patch))


def downloaded_client_id(client):
    if not isinstance(client, dict):
        raise ValueError("Expected the Desktop app JSON downloaded from Google")
    installed = client.get("installed")
    client_id = installed.get("client_id") if isinstance(installed, dict) else None
    if not isinstance(client_id, str) or not CLIENT_ID.fullmatch(client_id):
        raise ValueError("Expected the Desktop app JSON downloaded from Google")
    return client_id


def configured_manifest(manifest, image, client_id=None):
    settings = {entry["key"]: entry["value"] for entry in manifest["env"]}
    if client_id is None:
        client_id = settings.get(DESKTOP_CLIENT_ID)
    if not isinstance(client_id, str) or not CLIENT_ID.fullmatch(client_id):
        raise ValueError(f"Set {DESKTOP_CLIENT_ID} to a valid Google Desktop client ID")
    if not IMAGE_DIGEST.fullmatch(image):
        raise ValueError("Pass an Inbox desktop image pinned by SHA-256 digest")

    manifest["image"] = {"name": image}
    manifest["hash"] = hashlib.md5(f"/{image}".encode()).hexdigest()
    manifest["env"] = [
        entry for entry in manifest["env"]
        if entry["key"] not in (DESKTOP_CLIENT_ID, DESKTOP_OAUTH, BROKER_URL, PIPES_ORIGIN,
                                WORKOS_ISSUER, WORKOS_CLIENT_ID, ROUTER_AUTH, ROUTER_GOOGLE,
                                TOKEN_URL, LEGACY_TOKEN_PROXY, *SHARED_AUTH_FLAGS)
    ]
    manifest["env"].extend([
        {"key": DESKTOP_CLIENT_ID, "value": client_id},
        {"key": DESKTOP_OAUTH, "value": "1"},
    ])
    return manifest


def origin(value, allowed):
    parsed = urlsplit(value)
    if (parsed.scheme not in allowed or not parsed.hostname or parsed.username is not None
            or parsed.path not in ("", "/") or parsed.query or parsed.fragment
            or re.search(r"[\s\\]", value)):
        raise ValueError("Pass an origin without a path, query, fragment, or credentials")
    return f"{parsed.scheme}://{parsed.netloc}"


def broker_manifest(manifest, image, broker, public_url, workos_issuer=None, workos_client_id=None,
                    *, pipes=False, router_google=False, gmail_token_url=None):
    broker = origin(broker, ("https",))
    public_url = origin(public_url, ("http", "https"))
    if not IMAGE_DIGEST.fullmatch(image):
        raise ValueError("Pass a broker-enabled Inbox image pinned by SHA-256 digest")
    settings = {
        (PIPES_ORIGIN if pipes else BROKER_URL): broker,
        "AUTH_URL": public_url,
        "NEXT_PUBLIC_BASE_URL": public_url,
        "GOOGLE_CLIENT_ID": "microstacks-inbox",
        "GOOGLE_CLIENT_SECRET": "unconfigured",
    }
    if pipes or workos_issuer is not None or workos_client_id is not None:
        if not workos_issuer or not workos_client_id or not re.fullmatch(
            r"client_[a-zA-Z0-9]{4,128}", workos_client_id
        ):
            raise ValueError("Pass the WorkOS AuthKit HTTPS origin and public Connect client ID together")
        settings[WORKOS_ISSUER] = origin(workos_issuer, ("https",))
        settings[WORKOS_CLIENT_ID] = workos_client_id
    if router_google:
        if not pipes or public_url not in ("http://inbox.microstacks.local", "https://inbox.microstacks.local"):
            raise ValueError("Router Google consent requires WorkOS Pipes on inbox.microstacks.local")
        settings[ROUTER_AUTH] = settings[ROUTER_GOOGLE] = "1"
    if gmail_token_url is not None:
        if not pipes or not re.fullmatch(
            r"http://(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]{1,5})?/google/token", gmail_token_url
        ):
            raise ValueError("Gmail token URL requires WorkOS Pipes and an HTTP loopback /google/token endpoint")
        urlsplit(gmail_token_url).port  # Reject ports outside the valid range.
        settings[TOKEN_URL] = gmail_token_url
    manifest["image"] = {"name": image}
    manifest["hash"] = hashlib.md5(f"/{image}".encode()).hexdigest()
    manifest["env"] = [
        entry for entry in manifest["env"]
        if entry["key"] not in {DESKTOP_CLIENT_ID, DESKTOP_OAUTH, BROKER_URL, PIPES_ORIGIN,
                                WORKOS_ISSUER, WORKOS_CLIENT_ID, ROUTER_AUTH, ROUTER_GOOGLE,
                                TOKEN_URL, LEGACY_TOKEN_PROXY, *SHARED_AUTH_FLAGS, *settings}
    ] + [{"key": key, "value": value} for key, value in settings.items()]
    return manifest


def write_router_google(directory, public_url, *, mounted_google=False):
    gateway = json.loads((ROOT / "startup" / "router-google.stack").read_text())
    if mounted_google:
        for item in gateway["env"]:
            if item["key"] == "INBOX_GATEWAY_LOCAL_GOOGLE_ENTRY":
                item["value"] = "false"
    if public_url == "https://inbox.microstacks.local":
        gateway["args"][1] = (gateway["args"][1]
            .replace("'  admin off' ", "'  admin off' '  auto_https disable_redirects' ")
            .replace("':80 {'", "'https://inbox.microstacks.local {' '  tls internal'"))
        gateway["endpoints"][0]["port"] = 443
        gateway["volumes"] = [{"type": "volume", "source": "inbox-zero-tls", "target": "/data"}]
    directory.mkdir(parents=True, exist_ok=True)
    (directory / ".stack").write_text(json.dumps(gateway, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="action", required=True)
    subparsers.add_parser("check", help="Apply the patches and run the Node 24 checks")
    build = subparsers.add_parser("publish-image", help="Build and push the patched Inbox image")
    build.add_argument("--platform", required=True, help="For example linux/arm64")
    build.add_argument("--tag", required=True, help="Use a new, versioned registry tag")
    build.add_argument("--node-heap-mib", type=int, help="Next.js build heap limit (default: 8192 MiB)")
    configure = subparsers.add_parser("configure", help="Set the image and public desktop client ID")
    transport = configure.add_mutually_exclusive_group()
    transport.add_argument("--client", type=Path, help="Optional Google Desktop client JSON")
    configure.add_argument("--image", required=True)
    transport.add_argument("--broker", help="Use a published HTTPS OAuth broker instead of Desktop OAuth")
    transport.add_argument("--workos-pipes", help="HTTPS origin of the StackHub backend running Inbox Gmail Pipes")
    configure.add_argument("--public-url", default="http://127.0.0.1", help="Inbox browser origin in broker mode")
    configure.add_argument("--workos-issuer", help="HTTPS AuthKit origin for StackHub sign-in")
    configure.add_argument("--workos-client-id", help="Public WorkOS Connect client ID")
    configure.add_argument("--router-google", type=Path, metavar="DIR",
                           help="Generate the /google gateway manifest in DIR")
    configure.add_argument("--gmail-token-url", help="Private loopback URL of the mounted /google/token endpoint")
    options = parser.parse_args()
    if options.action == "publish-image" and options.node_heap_mib is not None:
        if options.node_heap_mib <= 0:
            build.error("--node-heap-mib must be positive")
    if options.action == "configure":
        manifest = ROOT / ".block"
        if options.router_google and not options.workos_pipes:
            configure.error("--router-google requires --workos-pipes")
        if options.gmail_token_url is not None and not options.workos_pipes:
            configure.error("--gmail-token-url requires --workos-pipes")
        if options.broker or options.workos_pipes:
            result = broker_manifest(json.loads(manifest.read_text()), options.image,
                                     options.broker or options.workos_pipes, options.public_url,
                                     options.workos_issuer, options.workos_client_id,
                                     pipes=bool(options.workos_pipes), router_google=bool(options.router_google),
                                     gmail_token_url=options.gmail_token_url)
            if options.router_google:
                write_router_google(options.router_google, origin(options.public_url, ("http", "https")),
                                    mounted_google=bool(options.gmail_token_url))
            print(json.dumps(result, indent=2))
            return
        if options.workos_issuer is not None or options.workos_client_id is not None:
            configure.error("WorkOS sign-in requires --broker or --workos-pipes for separate Gmail consent")
        client_id = (
            downloaded_client_id(json.loads(options.client.read_text()))
            if options.client else os.environ.get(DESKTOP_CLIENT_ID)
        )
        result = configured_manifest(
            json.loads(manifest.read_text()),
            options.image,
            client_id,
        )
        print(json.dumps(result, indent=2))
        return

    with tempfile.TemporaryDirectory(prefix="inbox-desktop-") as work:
        checkout(Path(work))
        if options.action == "check":
            for suite in ("google_desktop.mjs", "google_broker.mjs", "router-google.mjs", "outlook-broker.mjs", "owned-sign-in.mjs"):
                subprocess.run(["node", str(ROOT / "tests" / suite), work], check=True)
            if os.environ.get("WORKOS_TEST_ROOT"):
                for suite in ("workos_device.mjs", "shared-stackhub.mjs"):
                    subprocess.run(["node", str(ROOT / "tests" / suite), work], check=True)
        else:
            heap_args = []
            if options.node_heap_mib is not None:
                heap_args = ["--build-arg", f"BUILD_NODE_HEAP_MIB={options.node_heap_mib}"]
            subprocess.run(
                ["docker", "buildx", "build", "--platform", options.platform,
                 "--push", "--tag", options.tag, "--file", "docker/Dockerfile.local",
                 "--label", f"org.opencontainers.image.revision={REVISION}", *heap_args, "."],
                cwd=work,
                check=True,
            )


if __name__ == "__main__":
    main()
