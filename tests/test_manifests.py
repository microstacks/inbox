# Copyright 2026 Infranet Technologies, PBC
# Author: Ashish Thakwani
# SPDX-License-Identifier: BUSL-1.1

import hashlib
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[1]


def load(name):
    return json.loads((ROOT / name).read_text())


def env(block):
    return {item["key"]: item["value"] for item in block.get("env", ())}


class ManifestTests(unittest.TestCase):
    def test_block_paths_and_private_ports(self):
        gateway = load(".stack")
        self.assertEqual(gateway["endpoints"], [{"port": 80, "protocol": "tcp"}])
        root = load(".block")
        identity = f'/{root["image"]["name"]}'.encode()
        self.assertEqual(root["hash"], hashlib.md5(identity).hexdigest())
        for manifest in ROOT.rglob(".block"):
            block = json.loads(manifest.read_text())
            path = manifest.relative_to(ROOT).parent
            self.assertEqual(block["path"], "/" if path == Path(".") else f"/{path}")
            if "link" in block:
                self.assertEqual(block["link"], "inbox/secrets")
        self.assertEqual(load("redis-http/.block")["endpoints"][0]["virtual"], 8079)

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


if __name__ == "__main__":
    unittest.main()
