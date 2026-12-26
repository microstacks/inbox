# Copyright 2026 Infranet Technologies, PBC
# Author: Ashish Thakwani
# SPDX-License-Identifier: BUSL-1.1

import base64
import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlsplit

from prepare_desktop import broker_manifest, configured_manifest, downloaded_client_id, write_router_google
from prepare_desktop import main as prepare_desktop


ROOT = Path(__file__).resolve().parents[1]


def load(name):
    return json.loads((ROOT / name).read_text())


def env(block):
    return {item["key"]: item["value"] for item in block.get("env", ())}


class ManifestTests(unittest.TestCase):
    def test_google_router_does_not_provision_a_private_mount(self):
        root = load(".block")
        address = "https://inbox.microstacks.local"
        manifest = broker_manifest(
            root, root["image"]["name"], "https://stackhub.test", address,
            "https://test.authkit.app", "client_inbox", pipes=True, router_google=True,
        )
        self.assertEqual(env(manifest)["INBOX_ROUTER_GOOGLE"], "1")
        self.assertEqual(env(manifest)["INBOX_ROUTER_AUTH"], "1")
        self.assertNotIn("INBOX_GMAIL_TOKEN_URL", env(manifest))
        self.assertNotIn("INBOX_GMAIL_TOKEN_PROXY", env(manifest))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            write_router_google(path, address)
            gateway = json.loads((path / ".stack").read_text())
            self.assertEqual(list(path.iterdir()), [path / ".stack"])
        self.assertEqual(gateway["endpoints"], [{"port": 443, "protocol": "tcp"}])
        self.assertIn("path /login /logout", gateway["args"][1])
        self.assertIn("'    path /google'", gateway["args"][1])
        self.assertEqual(env(gateway)["INBOX_GATEWAY_LOCAL_GOOGLE_ENTRY"], "true")
        self.assertNotIn("/Google", gateway["args"][1])
        self.assertNotIn("path /microsoft", gateway["args"][1])
        self.assertNotIn("/google/token", gateway["args"][1])

    def test_tokens_can_use_the_existing_loopback_mount(self):
        root = load(".block")
        args = (root, root["image"]["name"], "https://stackhub.test",
                "http://inbox.microstacks.local", "https://test.authkit.app", "client_inbox")
        url = "http://127.0.0.1/google/token"
        manifest = broker_manifest(*args, pipes=True, gmail_token_url=url)
        self.assertEqual(env(manifest)["INBOX_GMAIL_TOKEN_URL"], url)
        self.assertEqual(env(manifest)["INBOX_WORKOS_PIPES_ORIGIN"], "https://stackhub.test")
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            write_router_google(output, "http://inbox.microstacks.local", mounted_google=True)
            self.assertEqual(env(json.loads((output / ".stack").read_text()))["INBOX_GATEWAY_LOCAL_GOOGLE_ENTRY"], "false")
        for invalid in ("http://inbox.microstacks.local/google/token", "http://localhost/google"):
            with self.assertRaises(ValueError):
                broker_manifest(*args, pipes=True, gmail_token_url=invalid)

    def test_block_paths_and_private_ports(self):
        gateway = load(".stack")
        root = load(".block")
        port = 443 if env(root).get("INBOX_SHARED_STACKHUB") == "1" else 80
        self.assertEqual(gateway["endpoints"], [{"port": port, "protocol": "tcp"}])
        identity = f'/{root["image"]["name"]}'.encode()
        self.assertEqual(root["hash"], hashlib.md5(identity).hexdigest())
        for manifest in ROOT.rglob(".block"):
            block = json.loads(manifest.read_text())
            path = manifest.relative_to(ROOT).parent
            self.assertEqual(block["path"], "/" if path == Path(".") else f"/{path}")
            if "link" in block:
                self.assertEqual(block["link"], "inbox/secrets")
        self.assertEqual(load("redis-http/.block")["endpoints"][0]["virtual"], 8079)

    def test_redis_http_declares_its_startup_command(self):
        block = load("redis-http/.block")
        self.assertEqual(block["command"], ["/app/_build/prod/rel/prod/bin/prod"])
        self.assertEqual(block["args"], ["start"])

    def test_startup_secret_keys_and_database_credentials(self):
        provider = load("secrets/.block")
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "secrets.json"
            subprocess.run(
                [sys.executable, *provider["args"]],
                env={**os.environ, "MICROSTACKS_SECRET_FILE": str(path)},
                check=True,
            )
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            values = json.loads(path.read_text())
            for block in (".block", "postgres/.block", "redis-http/.block"):
                for value in env(load(block)).values():
                    if value.startswith("secret://"):
                        self.assertEqual(urlsplit(value).netloc, "127.0.0.1:7373")
                        self.assertIn(urlsplit(value).path[1:], values)
            database = urlsplit(values["database-url"])
            self.assertEqual(database.password, values["postgres-password"])
            self.assertEqual(database.username, env(load("postgres/.block"))["POSTGRES_USER"])

    def test_laptop_configured_for_local_inference(self):
        web = env(load(".block"))
        self.assertEqual(web["DEFAULT_LLMS"], f'ollama:{web["OLLAMA_MODEL"]}')
        self.assertEqual(web["OLLAMA_MODEL"], "qwen3.5:2b")
        self.assertEqual(web["OLLAMA_BASE_URL"], "http://127.0.0.1:11434/api")
        self.assertEqual(web["AUTH_URL"], web["NEXT_PUBLIC_BASE_URL"])

    def test_oauth_loader_preserves_variables_and_sets_both_urls(self):
        root = load(".block")
        legacy = env(root)
        legacy.pop("INBOX_GOOGLE_DESKTOP_OAUTH", None)
        legacy.pop("INBOX_GOOGLE_BROKER_URL", None)
        client_id = "1234-example.apps.googleusercontent.com"
        desktop_manifest = configured_manifest(load(".block"), root["image"]["name"], client_id)
        flags, script = root["args"]
        # Overlay consumes one level of escaping before invoking the shell.
        self.assertNotIn("$", script.replace(r"\$", ""))
        script = script.replace(r"\$", "$")
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "oauth.env"
            config.write_text(
                "UNRELATED=ignore\nGOOGLE_CLIENT_ID=example-client\n"
                "GOOGLE_CLIENT_SECRET=a$literal=b\n"
                "INBOX_PUBLIC_URL=https://inbox.example.com"
            )
            script = script.replace("/run/inbox-zero/oauth.env", '"$1"')
            script = script.replace("exec /app/docker/scripts/start.sh", "exec env")
            result = subprocess.run(
                [*root["command"], flags, script, "test", str(config)],
                env=legacy, text=True, capture_output=True, check=True,
            )
            desktop = subprocess.run(
                [*root["command"], flags, script, "test", str(config)],
                env=env(desktop_manifest),
                text=True, capture_output=True, check=True,
            )
        output = dict(line.split("=", 1) for line in result.stdout.splitlines())
        self.assertEqual(output["GOOGLE_CLIENT_ID"], "example-client")
        self.assertEqual(output["GOOGLE_CLIENT_SECRET"], "a$literal=b")
        self.assertEqual(output["AUTH_URL"], "https://inbox.example.com")
        self.assertEqual(output["NEXT_PUBLIC_BASE_URL"], output["AUTH_URL"])
        self.assertNotIn("UNRELATED", output)
        desktop_env = dict(line.split("=", 1) for line in desktop.stdout.splitlines())
        self.assertEqual(desktop_env["GOOGLE_CLIENT_ID"], client_id)
        self.assertEqual(desktop_env["GOOGLE_CLIENT_SECRET"], "unconfigured")
        self.assertEqual(desktop_env["INBOX_GOOGLE_DESKTOP_OAUTH"], "1")
        self.assertEqual(desktop_env["AUTH_URL"], "http://127.0.0.1")
        self.assertEqual(desktop_env["NEXT_PUBLIC_BASE_URL"], desktop_env["AUTH_URL"])

    def test_release_manifest_only_embeds_public_desktop_client_id(self):
        client_id = "1234-example.apps.googleusercontent.com"
        credentials = {"client_id": client_id, "client_secret": "do-not-copy"}
        image = f"microstacks/inbox-zero@sha256:{'a' * 64}"
        manifest = configured_manifest(
            load(".block"), image, downloaded_client_id({"installed": credentials})
        )
        self.assertEqual(env(manifest)["INBOX_GOOGLE_DESKTOP_CLIENT_ID"], client_id)
        self.assertEqual(env(manifest)["INBOX_GOOGLE_DESKTOP_OAUTH"], "1")
        self.assertEqual(manifest["hash"], hashlib.md5(f"/{image}".encode()).hexdigest())
        self.assertNotIn("do-not-copy", json.dumps(manifest))
        with self.assertRaises(ValueError):
            downloaded_client_id({"web": credentials})
        with self.assertRaises(ValueError):
            configured_manifest(load(".block"), "inbox:latest")

    def test_desktop_configuration_reuses_the_manifest_client_id(self):
        image = f"microstacks/inbox-zero@sha256:{'b' * 64}"
        publisher = "1234-example.apps.googleusercontent.com"
        root = configured_manifest(load(".block"), image, publisher)
        configured = configured_manifest(root, image)
        self.assertEqual(env(configured)["INBOX_GOOGLE_DESKTOP_CLIENT_ID"], publisher)
        self.assertEqual(env(configured)["INBOX_GOOGLE_DESKTOP_OAUTH"], "1")

    def test_preview_manifest_keeps_provider_credentials_off_host(self):
        root = load(".block")
        settings = env(root)
        self.assertRegex(root["image"]["name"], r"^microstacks/inbox-zero@sha256:[0-9a-f]{64}$")
        if settings.get("INBOX_STACKHUB_OWNED_AUTH") == "1":
            self.assertRegex(settings["INBOX_STACKHUB_ISSUER"], r"^https://[^/]+$")
            self.assertNotIn("INBOX_WORKOS_PIPES_ORIGIN", settings)
        else:
            self.assertRegex(settings["INBOX_WORKOS_PIPES_ORIGIN"], r"^https://[^/]+$")
        self.assertNotIn("INBOX_GOOGLE_BROKER_URL", settings)
        scheme = "https" if settings.get("INBOX_SHARED_STACKHUB") == "1" else "http"
        self.assertEqual(settings["AUTH_URL"], f"{scheme}://inbox.microstacks.local")
        self.assertEqual(settings["AUTH_URL"], settings["NEXT_PUBLIC_BASE_URL"])
        self.assertNotIn("INBOX_GOOGLE_DESKTOP_OAUTH", settings)
        self.assertNotIn("INBOX_GOOGLE_DESKTOP_CLIENT_ID", settings)
        self.assertEqual(settings["GOOGLE_CLIENT_SECRET"], "unconfigured")

    def test_shared_publish_pins_three_images_and_isolates_preview_volumes(self):
        inbox = f"microstacks/inbox-zero@sha256:{'a' * 64}"
        auth = f"microstacks/stackhub-auth@sha256:{'b' * 64}"
        google = f"microstacks/google-authorization@sha256:{'c' * 64}"
        prefix = "inbox-shared-auth-preview"
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            for repo, key in (("auth", "STACK_AUTH_BUNDLE"), ("google", "GOOGLE_AUTHORIZATION_CADDYFILE")):
                spec = {"endpoints": [{"port": 8787, "virtual": 80, "protocol": "tcp"}],
                        "env": [{"key": key, "value": "inline"}]}
                (path / repo).mkdir()
                (path / repo / ".block").write_text(json.dumps(spec))
            out = path / "inbox"
            subprocess.run([
                sys.executable, str(ROOT / "prepare_shared_preview.py"), "--image", inbox,
                "--auth-image", auth, "--auth-repo", str(path / "auth"),
                "--google-image", google, "--google-repo", str(path / "google"),
                "--output", str(out), "--volume-prefix", prefix,
            ], check=True)
            root = json.loads((out / ".block").read_text())
            self.assertEqual(root["image"]["name"], inbox)
            self.assertEqual(env(root)["NEXT_PUBLIC_INBOX_SHARED_STACKHUB"], "1")
            self.assertNotIn("INBOX_WORKOS_ISSUER", env(root))
            self.assertNotIn("INBOX_WORKOS_PIPES_ORIGIN", env(root))
            self.assertEqual(env(root)["INBOX_STACKHUB_ISSUER"], "https://stackhub-oauth.onrender.com")
            self.assertEqual(env(root)["INBOX_STACKHUB_OWNED_AUTH"], "1")
            self.assertEqual(env(root)["INBOX_GMAIL_STACKHUB_ORIGIN"], env(root)["INBOX_STACKHUB_ISSUER"])
            self.assertEqual(env(root)["INBOX_GMAIL_TOKEN_URL"], "http://127.0.0.1:18190/google/token")
            self.assertEqual(env(root)["INBOX_ROUTER_GOOGLE"], "1")
            self.assertEqual(env(root)["INBOX_MICROSOFT_PIPES_ORIGIN"], "https://stackhub-oauth.onrender.com")
            self.assertEqual(env(root)["INBOX_GENERIC_MAIL"], "1")
            self.assertNotIn("INBOX_STACKHUB_SIGN_IN_ORIGIN", env(root))
            required = env(root)["com.microstacks.require.endpoint"].split(",")
            for component, image, port, command, key in (
                ("stack-auth", auth, 18191, "node", "STACK_AUTH_BUNDLE"),
                ("google-auth", google, 18190, "/usr/local/bin/google-authorization",
                 "GOOGLE_AUTHORIZATION_CADDYFILE"),
            ):
                block = json.loads((out / component / ".block").read_text())
                self.assertEqual(block["type"], "service")
                self.assertEqual(block["image"]["name"], image)
                self.assertEqual(block["endpoints"][0]["virtual"], port)
                self.assertEqual(block["command"], [command])
                self.assertNotIn(key, env(block))
                self.assertEqual(required.count(f"127.0.0.1:{port}"), 1)
            microsoft = json.loads((out / "microsoft" / ".block").read_text())
            self.assertEqual(microsoft["endpoints"], [{"port": 8787, "virtual": 18192, "protocol": "tcp"}])
            self.assertEqual(microsoft["path"], "/microsoft")
            self.assertEqual(required.count("127.0.0.1:18192"), 1)
            self.assertNotIn("MICROSOFT_AUTHORIZATION_APP", env(microsoft))
            self.assertEqual(env(microsoft)["MICROSOFT_AUTHORIZATION_START_PATH"], "/api/outlook/linking/authorize")
            self.assertIn(b"/api/mail/microsoft/", base64.b64decode(env(microsoft)["MICROSOFT_AUTHORIZATION_CADDYFILE"]))
            self.assertEqual(env(json.loads((out / "google-auth" / ".block").read_text()))["GOOGLE_AUTHORIZATION_PROFILE"], "gmail-api")
            gateway = json.loads((out / ".stack").read_text())
            auth_settings = env(json.loads((out / "stack-auth" / ".block").read_text()))
            self.assertEqual(auth_settings["STACK_AUTH_BROKER_ORIGIN"], "https://stackhub-oauth.onrender.com")
            self.assertEqual(auth_settings["STACK_AUTH_ISSUER"], auth_settings["STACK_AUTH_BROKER_ORIGIN"])
            self.assertEqual(auth_settings["STACK_AUTH_SIGN_IN_MODE"], "stackhub")
            self.assertEqual(auth_settings["STACK_AUTH_AFTER_LOGOUT"], "/")
            self.assertEqual(gateway["volumes"], [
                {"type": "volume", "source": f"{prefix}-tls", "target": "/data"},
                {"type": "volume", "source": "microstacks-local-tls",
                 "target": "/run/microstacks/tls", "readOnly": True},
            ])
            pinned = load(".stack")
            self.assertEqual(pinned["volumes"], gateway["volumes"])
            caddy = base64.b64decode(env(gateway)["INBOX_SHARED_CADDYFILE"])
            self.assertEqual(caddy, (ROOT / "startup/shared-auth.Caddyfile").read_bytes())
            self.assertIn(b"\ttls /run/microstacks/tls/local/wildcard.crt /run/microstacks/tls/local/wildcard.key\n", caddy)
            self.assertIn(b"path /_stack/auth/start", caddy)
            self.assertIn(b"query state=*", caddy)
            self.assertIn(b"path /microsoft\n", caddy)
            self.assertIn(b"path /microsoft/*\n", caddy)
            for manifest in out.rglob(".block"):
                block = json.loads(manifest.read_text())
                for volume in block.get("volumes", []):
                    self.assertFalse(volume.get("source", "").startswith("inbox-zero-"))

    def test_local_https_router_and_pipes_origin_match(self):
        router = load("startup/local-https.stack")
        public_url = "https://inbox.microstacks.local"
        self.assertEqual(router["args"][router["args"].index("--from") + 1], public_url)
        self.assertIn("--internal-certs", router["args"])
        self.assertEqual(router["endpoints"], [{"port": 443, "protocol": "tcp"}])
        self.assertEqual(router["volumes"], [
            {"type": "volume", "source": "inbox-zero-tls", "target": "/data"}
        ])
        root = broker_manifest(load(".block"), f"microstacks/inbox-zero@sha256:{'a' * 64}",
                               "https://stackhub.example.com", public_url,
                               "https://stackhub-test.authkit.app", "client_inboxtest", pipes=True)
        self.assertEqual(env(root)["AUTH_URL"], public_url)
        self.assertEqual(env(root)["NEXT_PUBLIC_BASE_URL"], public_url)

    def test_broker_manifest_uses_no_publisher_secrets(self):
        image = f"microstacks/inbox-zero@sha256:{'a' * 64}"
        configured = broker_manifest(load(".block"), image,
                                     "https://auth.example.com/",
                                     "http://inbox.microstacks.local")
        settings = env(configured)
        self.assertNotIn("INBOX_GOOGLE_DESKTOP_OAUTH", settings)
        self.assertNotIn("INBOX_GOOGLE_DESKTOP_CLIENT_ID", settings)
        self.assertEqual(settings["GOOGLE_CLIENT_SECRET"], "unconfigured")
        self.assertEqual(settings["INBOX_GOOGLE_BROKER_URL"], "https://auth.example.com")
        self.assertEqual(settings["AUTH_URL"], "http://inbox.microstacks.local")
        self.assertEqual(settings["AUTH_URL"], settings["NEXT_PUBLIC_BASE_URL"])
        self.assertEqual(settings["AUTH_SECRET"], env(load(".block"))["AUTH_SECRET"])
        with self.assertRaises(ValueError):
            broker_manifest(load(".block"), image, "http://auth.example.com",
                            settings["AUTH_URL"])

    def test_workos_configuration_preserves_gmail_broker_and_uses_only_public_values(self):
        image = f"microstacks/inbox-zero@sha256:{'a' * 64}"
        args = (load(".block"), image, "https://auth.stackhub.cloud",
                "http://inbox.microstacks.local")
        manifest = broker_manifest(*args, "https://stackhub-test.authkit.app/", "client_inboxtest")
        settings = env(manifest)
        self.assertEqual(settings["INBOX_WORKOS_ISSUER"], "https://stackhub-test.authkit.app")
        self.assertEqual(settings["INBOX_WORKOS_CLIENT_ID"], "client_inboxtest")
        self.assertEqual(settings["INBOX_GOOGLE_BROKER_URL"], "https://auth.stackhub.cloud")
        self.assertEqual(settings["AUTH_URL"], "http://inbox.microstacks.local")
        self.assertEqual(settings["AUTH_SECRET"], env(load(".block"))["AUTH_SECRET"])
        self.assertEqual(sorted(key for key in settings if "WORKOS" in key),
                         ["INBOX_WORKOS_CLIENT_ID", "INBOX_WORKOS_ISSUER"])
        with self.assertRaises(ValueError):
            broker_manifest(*args, "https://stackhub-test.authkit.app")
        with self.assertRaises(ValueError):
            broker_manifest(*args, "http://stackhub-test.authkit.app", "client_inboxtest")

    def test_configure_command_accepts_the_client_id_as_an_environment_variable(self):
        client_id = "1234-override.apps.googleusercontent.com"
        result = subprocess.run(
            [sys.executable, str(ROOT / "prepare_desktop.py"), "configure",
             "--image", f"microstacks/inbox-zero@sha256:{'c' * 64}"],
            env={**os.environ, "INBOX_GOOGLE_DESKTOP_CLIENT_ID": client_id},
            text=True, capture_output=True, check=True,
        )
        self.assertEqual(env(json.loads(result.stdout))["INBOX_GOOGLE_DESKTOP_CLIENT_ID"], client_id)

    def test_pipes_manifest_removes_broker_and_never_needs_a_workos_secret(self):
        image = f"microstacks/inbox-zero@sha256:{'c' * 64}"
        original = load(".block")
        settings = env(broker_manifest(load(".block"), image, "https://stackhub.test/",
                                       "http://inbox.microstacks.local", "https://stackhub-test.authkit.app",
                                       "client_inboxtest", pipes=True))
        self.assertEqual(settings["INBOX_WORKOS_PIPES_ORIGIN"], "https://stackhub.test")
        self.assertEqual(settings["AUTH_SECRET"], env(original)["AUTH_SECRET"])
        self.assertNotIn("INBOX_GOOGLE_BROKER_URL", settings)
        self.assertNotIn("WORKOS_API_KEY", settings)
        with self.assertRaises(ValueError):
            broker_manifest(load(".block"), image, "https://stackhub.test", settings["AUTH_URL"], pipes=True)

    def test_publish_passes_the_next_heap_limit_to_docker(self):
        args = [
            "prepare_desktop.py", "publish-image", "--platform", "linux/amd64",
            "--tag", "inbox:test", "--node-heap-mib", "6144",
        ]
        with patch.object(sys, "argv", args), patch("prepare_desktop.checkout"), patch(
            "prepare_desktop.subprocess.run"
        ) as run:
            prepare_desktop()
        command = run.call_args.args[0]
        self.assertEqual(command[command.index("--build-arg") + 1], "BUILD_NODE_HEAP_MIB=6144")


if __name__ == "__main__":
    unittest.main()
