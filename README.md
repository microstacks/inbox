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

Use Microstacks with IP binding and startup secrets on a trusted, single-node
Sandbox. On an 8 GB MacBook, dedicate about 4 GB to Sandbox. Generation runs on
the VM's CPU and may take a while on the first request.

```sh
MICROSTACKS_OVERLAY_IMAGE=microstacks/overlay@sha256:2b9e4cac81ec65856a002e0031aba5d4c42fd0f813402ed881da47cab2fb5cd5 \
  stack deploy github.com/microstacks/inbox 127.0.0.1
stack ps -r inbox.microstacks.local
```

The image override selects an Overlay build that supports startup secrets.
It prepares the local runtime on the existing Sandbox without reinstalling it.

Open [http://127.0.0.1](http://127.0.0.1). Use this exact origin for the
application and its OAuth callbacks. The sign-in page starts without
credentials, but mailbox sign-in requires the setup below.

## Connect a Gmail test account

The [desktop OAuth release guide](docs/google-desktop.md) describes how to
ship **Connect Gmail** with a reviewed publisher client, so users do not have
to create a Google Cloud project. The stock image below uses a configurable
web OAuth client until a desktop image and client are released.

Enable the Gmail API and create a **Web application** OAuth client using the
[Inbox Zero Google OAuth guide](https://docs.getinboxzero.com/hosting/google-oauth).
For local testing, use `http://127.0.0.1` as the JavaScript origin and register
these redirect URIs:

- `http://127.0.0.1/api/auth/callback/google`
- `http://127.0.0.1/api/google/linking/callback`

Add the Gmail account to the OAuth app's test users. Before deploying, put the
following in a private file outside this repository (mode `600`):

```dotenv
GOOGLE_CLIENT_ID=your-client-id
GOOGLE_CLIENT_SECRET=your-client-secret
AUTH_ALLOWED_EMAILS=your-test-address@gmail.com
```

For a remote deployment, use an HTTPS hostname such as
`https://inbox.example.com` on a TLS reverse proxy. Use that same origin in the
Google OAuth client, replace the origin in both redirect URIs above, and add
`INBOX_PUBLIC_URL=https://inbox.example.com` to the private file. Do not use
`0.0.0.0` or a public IP as the OAuth origin.

Load the file into the app's private configuration volume. Its
contents do not go into the Stack manifest, Docker service environment, or image.

On macOS:

```sh
docker -H tcp://127.0.6.7:1983 run --rm -i --network none \
  -v inbox-zero-oauth:/config python:3.12-alpine sh -ec \
  'umask 077; f=$(mktemp /config/.oauth.XXXXXX); cat >"$f"; mv "$f" /config/oauth.env' \
  < "$HOME/.inbox-zero-oauth.env"
```

On a Linux host running the Vector Map, use the same command without
`-H tcp://127.0.6.7:1983`.

Then deploy and sign in. This laptop setup is for interactive testing.
Automatic processing of new mail requires a reachable HTTPS deployment and
[Google Pub/Sub](https://docs.getinboxzero.com/hosting/google-pubsub). No live
mailbox credentials are included.

## Model

The image packages the pinned GGUF artifacts from
[Ollama's Qwen 3.5 registry](https://ollama.com/library/qwen3.5). The default
image uses the 2B variant for the laptop. The Dockerfile also supports
`--build-arg MODEL_VARIANT=qwen4b` for a larger host. Publish that variant
under a different tag, update the Ollama block's image, and set
`DEFAULT_LLMS` and `OLLAMA_MODEL` in the root block to use it.
Qwen weights are separately licensed under Apache 2.0; the upstream license
is included in the model image.

Rebuild the laptop model image from the pinned source artifacts:

```sh
docker buildx build --platform linux/arm64,linux/amd64 \
  --output type=image,push=true,store=false,unpack=false \
  -t microstacks/inbox-zero-ollama:qwen3.5-2b-0689d44085e0 model
```
