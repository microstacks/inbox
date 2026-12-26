#!/usr/bin/env python3
"""Assemble an isolated HTTPS Inbox test stack from three local checkouts."""

import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import shlex
import subprocess
import tempfile
from urllib.parse import urlsplit

from prepare_desktop import IMAGE_DIGEST, ROOT, broker_manifest, origin


def load(path):
    return json.loads(path.read_text())


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n")


def update_env(manifest, **values):
    manifest["env"] = [item for item in manifest.get("env", []) if item["key"] not in values]
    manifest["env"].extend({"key": key, "value": value} for key, value in values.items())


def service(block, path, port):
    block.update(type="service", name=path, path="/" + path, rank=2)
    block["endpoints"][0]["virtual"] = port
    return block


def use_image(block, image, command, args, inline_bundle):
    if not IMAGE_DIGEST.fullmatch(image):
        raise ValueError("Pass a component image pinned by SHA-256 digest")
    block.update(image={"name": image}, hash=hashlib.md5(f"/{image}".encode()).hexdigest(),
                 command=command, args=args)
    block["env"] = [item for item in block.get("env", []) if item["key"] != inline_bundle]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--image", required=True, help="Inbox image digest built from the shared-auth source")
    parser.add_argument("--auth-repo", type=Path, required=True)
    parser.add_argument("--google-repo", type=Path, required=True)
    parser.add_argument("--auth-image", help="Published StackHub Auth image digest")
    parser.add_argument("--google-image", help="Published Google Authorization image digest")
    parser.add_argument("--output", type=Path, help="Generate into this new directory without running Stack")
    parser.add_argument("--volume-prefix", help="Stable prefix for the preview's isolated named volumes")
    parser.add_argument("--pipes-origin", default="https://stackhub-oauth.onrender.com")
    parser.add_argument("--sign-in-origin", default="https://stackhub-oauth.onrender.com")
    parser.add_argument("--sign-in-mode", choices=("stackhub", "workos"), default="stackhub")
    parser.add_argument("--issuer", default="https://panoramic-conch-67-staging.authkit.app")
    parser.add_argument("--client-id", default="client_01MAKDXZQ4YDAZP41R4PP9CPD7")
    options = parser.parse_args()

    public = "https://inbox.microstacks.local"
    if options.volume_prefix and not re.fullmatch(r"inbox-shared-auth-[a-z0-9-]+", options.volume_prefix):
        parser.error("--volume-prefix must begin with inbox-shared-auth-")
    directory = options.output or Path(tempfile.mkdtemp(prefix="inbox-shared-auth-")) / "inbox"
    volume_prefix = options.volume_prefix or directory.parent.name
    if not volume_prefix.startswith("inbox-shared-auth-"):
        parser.error("--output requires an isolated --volume-prefix")
    directory.mkdir(parents=True)
    for top in ("ollama", "postgres", "redis-http", "secrets"):
        for source in (ROOT / top).rglob(".block"):
            write(directory / source.relative_to(ROOT), load(source))
    sign_in_origin = origin(options.sign_in_origin, ("https",))
    pipes_origin = origin(options.pipes_origin, ("https",))
    owned = options.sign_in_mode == "stackhub"
    issuer = sign_in_origin if owned else origin(options.issuer, ("https",))
    if owned:
        if sign_in_origin != pipes_origin:
            parser.error("StackHub-owned sign-in and mailbox authorization must use the same broker origin")
        root = broker_manifest(load(ROOT / ".block"), options.image, pipes_origin, public)
        root["env"] = [item for item in root["env"] if item["key"] != "INBOX_GOOGLE_BROKER_URL"]
        update_env(root, INBOX_STACKHUB_ISSUER=issuer, INBOX_STACKHUB_OWNED_AUTH="1",
                   INBOX_GMAIL_STACKHUB_ORIGIN=pipes_origin, INBOX_ROUTER_GOOGLE="1",
                   INBOX_GMAIL_TOKEN_URL="http://127.0.0.1:18190/google/token")
    else:
        root = broker_manifest(load(ROOT / ".block"), options.image, pipes_origin, public,
                               issuer, options.client_id, pipes=True, router_google=True,
                               gmail_token_url="http://127.0.0.1:18190/google/token")
    update_env(root, INBOX_SHARED_STACKHUB="1", NEXT_PUBLIC_INBOX_SHARED_STACKHUB="1", INBOX_GENERIC_MAIL="1",
               INBOX_MICROSOFT_PIPES_ORIGIN=pipes_origin)
    root["env"] = [item for item in root["env"] if item["key"] != "INBOX_STACKHUB_SIGN_IN_ORIGIN"]
    for item in root["env"]:
        if item["key"] == "com.microstacks.require.endpoint":
            endpoints = [*item["value"].split(","), "127.0.0.1:18190", "127.0.0.1:18191", "127.0.0.1:18192"]
            item["value"] = ",".join(dict.fromkeys(endpoints))
    write(directory / ".block", root)

    auth = service(load(options.auth_repo / ".block"), "stack-auth", 18191)
    if options.auth_image:
        use_image(auth, options.auth_image, ["node"], ["/app/main.mjs"], "STACK_AUTH_BUNDLE")
    auth["env"] = [item for item in auth["env"] if item["key"] != "STACK_AUTH_WORKOS_ISSUER"]
    update_env(auth, STACK_AUTH_APP_NAME="Inbox", STACK_AUTH_PUBLIC_ORIGIN=public, STACK_AUTH_ISSUER=issuer,
               STACK_AUTH_SIGN_IN_MODE=options.sign_in_mode,
               STACK_AUTH_BROKER_ORIGIN=sign_in_origin, STACK_AUTH_AFTER_LOGOUT="/",
               STACK_AUTH_ROUTER_KEY="secret://127.0.0.1:7373/internal-api-key")
    write(directory / "stack-auth" / ".block", auth)
    secret_link = load(ROOT / "postgres" / "secrets" / ".block")
    secret_link["path"] = "/stack-auth/secrets"
    write(directory / "stack-auth" / "secrets" / ".block", secret_link)

    gmail = service(load(options.google_repo / ".block"), "google-auth", 18190)
    if options.google_image:
        use_image(gmail, options.google_image, ["/usr/local/bin/google-authorization"], [],
                  "GOOGLE_AUTHORIZATION_CADDYFILE")
    update_env(gmail, GOOGLE_AUTHORIZATION_STACKHUB_HOST=urlsplit(options.pipes_origin).netloc,
               GOOGLE_AUTHORIZATION_PROFILE="gmail-api")
    write(directory / "google-auth" / ".block", gmail)

    microsoft = load(ROOT / "startup" / "microsoft.block")
    update_env(microsoft, MICROSOFT_AUTHORIZATION_STACKHUB_HOST=urlsplit(pipes_origin).netloc)
    write(directory / "microsoft" / ".block", microsoft)

    gateway = load(ROOT / "startup" / "local-https.stack")
    encoded = base64.b64encode((ROOT / "startup" / "shared-auth.Caddyfile").read_bytes()).decode("ascii")
    gateway.update(command=["/bin/sh"], args=["-ec",
        r"""printf '%s' "\$INBOX_SHARED_CADDYFILE" | base64 -d | exec caddy run --config /dev/stdin --adapter caddyfile"""])
    update_env(gateway, INBOX_SHARED_CADDYFILE=encoded)

    # This staging stack never reuses the mail or auth volumes of an existing deployment.
    for path in directory.rglob(".block"):
        block = load(path)
        for volume in block.get("volumes", []):
            if volume.get("type") == "volume" and volume.get("source", "").startswith("inbox-zero-"):
                volume["source"] = volume_prefix + "-" + volume["source"]
        write(path, block)
    gateway["volumes"][0]["source"] = volume_prefix + "-tls"
    gateway["volumes"].append({"type": "volume", "source": "microstacks-local-tls",
                               "target": "/run/microstacks/tls", "readOnly": True})
    write(directory / ".stack", gateway)
    if options.output is None:
        subprocess.run(["stack", "ls", "-r", "inbox"], cwd=directory.parent, check=True)
        print(f"cd {shlex.quote(str(directory.parent))} && stack deploy inbox inbox.microstacks.local")


if __name__ == "__main__":
    main()
