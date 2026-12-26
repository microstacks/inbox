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

PostgreSQL, Redis, Ollama, and the secret service are private dependencies.

## Deploy

On the `shared-auth` preview, use the [StackHub-owned sign-in and Outlook
setup](https://github.com/Stackhub-cloud/StackHub/blob/oauth/docs/direct-outlook.md).
Sign in through StackHub, then choose **Add Outlook**. No OAuth app
registration is needed on the Mac. Keep all existing volumes and reconnect
any Outlook or Gmail mailbox previously linked through WorkOS. For Gmail,
use the [shared Gmail setup guide](https://github.com/Stackhub-cloud/StackHub/blob/oauth/docs/direct-gmail.md).
The standalone deployment below is separate.

Use Microstacks `0.2.0-alpha` or later on Apple Silicon macOS or a trusted,
single-node Linux Docker Swarm (AMD64 or ARM64). Generation runs on the host
CPU and may take a while on the first request.

```sh
stack deploy github.com/microstacks/inbox inbox.microstacks.local
```

Open [http://inbox.microstacks.local](http://inbox.microstacks.local) and click
**Connect Gmail**. The stack uses the [StackHub OAuth broker](https://auth.stackhub.cloud)
for Google consent and token refresh. Inbox calls Gmail directly. No local
Google OAuth client, credentials file, or Overlay override is needed.
Reconnect any accounts previously linked using Desktop OAuth.

For custom Inbox origins or your own broker, see the
[Google OAuth broker guide](docs/google-broker.md).

Publishers can add [Sign in with StackHub](docs/workos-device.md) with one
public WorkOS Connect client. Users sign in to Inbox and connect Gmail
separately.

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
