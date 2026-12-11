# Inbox Zero

Run [Inbox Zero](https://github.com/elie222/inbox-zero) with PostgreSQL, Redis,
and a local Ollama model. The Ollama image includes Qwen 3.5 2B, so Inbox Zero
does not need an AI provider key or a separate model download.

```text
/                    Inbox Zero
|-- ollama           Qwen 3.5 2B
|-- postgres         PostgreSQL
|   `-- secrets      link to /secrets
|-- redis-http       Redis REST API
|   |-- redis        Redis
|   `-- secrets      link to /secrets
`-- secrets          generated startup credentials
```

The router listens on the host loopback address. PostgreSQL, Redis, Ollama,
and the secret service are private dependencies.

## Deploy

Use Microstacks `0.2.0-alpha` or later on a trusted, single-node Docker
Swarm. The published Inbox web image currently supports Linux AMD64 only.
Generation runs on the host CPU and may take a while on the first request.

```sh
stack deploy github.com/microstacks/inbox 127.0.0.1
stack ps -r inbox.microstacks.local
```

Open [http://127.0.0.1](http://127.0.0.1) and click **Connect Gmail**. The
manifest pins the web image and supplies the public Desktop client ID; no
local manifest edits, credentials file, or Overlay override is needed.
While the Google OAuth project is in Testing, sign-in is available only
to accounts on its test-user list.

For a remote Linux host, forward browser loopback to the deployment over SSH:

```sh
ssh -NT -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:80:127.0.0.1:80 user@your-linux-host
```

Keep the tunnel open during sign-in and use the loopback URL in your browser.
See the [desktop OAuth release guide](docs/google-desktop.md) for
publisher build and verification steps.

To use Inbox at a local hostname or another host address without a
browser-loopback tunnel, build and configure the optional
[Google OAuth broker](docs/google-broker.md).

## Model

The image packages the pinned GGUF artifacts from
[Ollama's Qwen 3.5 registry](https://ollama.com/library/qwen3.5). The default
image uses the 2B variant for smaller hosts. The Dockerfile also supports
`--build-arg MODEL_VARIANT=qwen4b` for a larger host. Publish that variant
under a different tag, update the Ollama block's image, and set
`DEFAULT_LLMS` and `OLLAMA_MODEL` in the root block to use it.
Qwen weights are separately licensed under Apache 2.0; the upstream license
is included in the model image.

Rebuild the model image from the pinned source artifacts:

```sh
docker buildx build --platform linux/arm64,linux/amd64 \
  --output type=image,push=true,store=false,unpack=false \
  -t microstacks/inbox-zero-ollama:qwen3.5-2b-0689d44085e0 model
```
