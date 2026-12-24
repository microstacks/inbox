# Sign in with StackHub

Use one public WorkOS Connect OAuth application for Inbox. No WorkOS
secret, Google secret, callback URL, or per-user client registration is
needed in the Inbox stack. The existing Inbox session secret is still
generated for each installation.

## Configure WorkOS once

1. Open the [WorkOS dashboard](https://dashboard.workos.com/) and select
   the AuthKit environment used by StackHub. Use Staging for the first test.
2. Under **Applications**, create a **Connect OAuth** application named
   **Inbox Zero**. Choose **Public** at creation and **First-party** for
   the Inbox client maintained by your team.
3. Copy its public `client_...` ID and the environment's AuthKit HTTPS
   origin (for example, `https://example-staging.authkit.app`). Use the
   AuthKit origin, not the StackHub website and not `api.workos.com`.
   The device flow does not send a redirect URI or require a CORS origin.
   Do not register `http://inbox.microstacks.local` as a callback.
4. Keep AuthKit email verification enabled. Inbox requires a verified
   email in the signed identity token. The app requests only
   `openid profile email`; don't add Gmail scopes to this client.

See [WorkOS public OAuth apps](https://workos.com/docs/authkit/connect/oauth#public-applications)
and [Connect device authorization](https://workos.com/docs/authkit/cli-auth#connect).

## Publish the Inbox stack

In **Settings > Secrets and variables > Actions**, set the variable
`DOCKERHUB_USERNAME` and the secret `DOCKERHUB_TOKEN` with write access to
`microstacks/inbox-zero`. Push the `workos-device` preview branch to start
**Publish Inbox image**. Once the workflow is on the default branch, it
can also be started manually with **Run workflow**. The workflow builds
on native ARM64 and AMD64 runners, publishes a verified combined digest,
and pins it on the branch it built. Uncheck **Commit the verified image
pin to this branch** on manual runs to publish without changing the stack.
The run summary shows the exact Mac deploy command after the pin is pushed.
If branch protection rejects the bot's commit, use the published digest
to make the pin through the normal review process.

### Manual build

Build the patched Inbox image using `prepare_desktop.py publish-image`.
For an Apple Silicon test build, use `--platform linux/arm64`. Then build
`startup/Dockerfile` for the same platform with `BASE_IMAGE` set to the
published patched image digest. This preserves the existing startup
optimization. Generate the manifest with the final digest and the two
public values:

```sh
python3 prepare_desktop.py configure \
  --image 'microstacks/inbox-zero@sha256:<published-digest>' \
  --broker https://auth.stackhub.cloud \
  --public-url http://inbox.microstacks.local \
  --workos-issuer https://panoramic-conch-67-staging.authkit.app \
  --workos-client-id client_01MAKDXZQ4YDAZP41R4PP9CPD7 > .block.release
```

These public values are for StackHub Staging. For production, use the
production AuthKit origin and the Inbox Zero Connect client registered there.

Review and publish that manifest as `.block` in the Inbox stack. For an
ARM64-only preview, publish to a separate branch and pass its full commit
SHA with `?ref=<commit>`; leave the multi-platform default pin unchanged.
For a multi-platform release on the default branch, users keep the same
deploy command:

```sh
stack deploy github.com/microstacks/inbox inbox.microstacks.local
```

After clicking **Sign in with StackHub**, users enter the displayed code
on WorkOS in a browser tab. Inbox finishes its local session in the
original tab and opens **Connect your mailbox** if needed. Gmail
authorization and refresh still use the configured Google broker.
For a staging deployment that replaces the broker, see [Connect Gmail with
WorkOS Pipes](workos-pipes-gmail.md).

The WorkOS account is stored by issuer and subject, not matched by email
to an existing Inbox account. Users with an existing Inbox account can
keep using its original method under **Other sign-in options**. The
default single Web task keeps pending codes in memory; a restart expires
pending sign-ins without affecting established Inbox sessions.

Use the default HTTP origin on a trusted local machine or network only;
use HTTPS when exposing Inbox to an untrusted network.
