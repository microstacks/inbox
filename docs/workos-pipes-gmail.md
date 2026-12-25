# Connect Gmail with WorkOS Pipes

WorkOS Connect signs users into Inbox. WorkOS Pipes separately connects each
user's Gmail account and stores and refreshes its Google tokens. The existing
StackHub backend authorizes the connection and uses its WorkOS key to retrieve
short-lived Gmail tokens. Inbox calls Gmail directly. This mode does not use
`auth.stackhub.cloud` or need a shared WorkOS or Google secret in Inbox.

## Staging setup

1. In the same WorkOS environment as Inbox sign-in, enable **Pipes > Gmail**
   for **User** connections. Use your Google Web OAuth client with the
   exact Google redirect URI shown by WorkOS. Enable the Gmail API and
   approve `gmail.modify`, `gmail.settings.basic`, `openid`,
   `userinfo.email`, and `userinfo.profile` on that client. For a Google
   app still in Testing, use a configured test user.
2. In **WorkOS > Applications > StackHub > Redirects**, register the exact
   StackHub backend HTTPS origin with `/api/gmail/callback` appended.
   Inbox and DaMail share this callback.
   This is a different redirect from the WorkOS URL registered in Google.
   Do not register it against the local Inbox hostname.
3. Deploy the updated StackHub backend with its existing `WORKOS_API_KEY`
   and `WORKOS_CLIENT_ID`, plus `INBOX_GMAIL_PIPES_ENABLED=true`,
   `INBOX_WORKOS_ISSUER`, and `INBOX_WORKOS_CLIENT_ID`. Set the latter two
   to the same AuthKit issuer and public Connect client ID used by Inbox.
   `INBOX_WORKOS_PIPES_AUDIENCE` is optional when the Connect access-token
   audience already equals the backend's `WORKOS_CLIENT_ID`. Otherwise set
   it to the environment's actual token audience. When enabled, the backend
   applies its database migrations before accepting requests.
4. Confirm `GET /api/inbox/gmail/health` on that backend returns
   `{"ok":true,"provider":"workos-pipes","browser_handoff":true}`. This
   checks that the routes are enabled, not that a Gmail account has authorized them.

On `http://inbox.microstacks.local`, **Connect Gmail** opens Google consent
without another hosted StackHub sign-in. The return is tied to the browser
and Inbox session that started the connection. To connect a new mailbox,
the Inbox session needs a recent StackHub sign-in; the short-lived proof is
encrypted on the Inbox server and never sent to the browser. After connecting,
mail sync uses a mailbox-specific refresh handle and does not rely on a
browser session. Reconnect Gmail accounts previously linked through the old
broker; Inbox does not send their legacy refresh handles to WorkOS for redemption.

## Gateway routes for sign-in and consent

The preview uses `/login` and `/logout` for the StackHub session. Caddy delegates
session validation to Inbox: signed-out users go to `/login`; a signed-in
visit to the plain login URL goes to `/`. Logout always runs Inbox's existing
session and local mail cache cleanup. It does not disconnect mailboxes.

After sign-in, Inbox displays its mailbox choices for users without a
mailbox. Only clicking **Add Google** starts the flow at `/google`, including
when adding another account from settings. After approval or cancellation,
the browser returns to `/`. Reconnect keeps its existing mailbox-specific
flow. `/microsoft` is not mounted by this preview; **Add Microsoft** uses
Inbox's native Outlook integration.

`/google` is a local browser route, not the callback registered in WorkOS.
By default, Inbox exchanges codes and refreshes tokens with StackHub over HTTPS.
If the deployment already has a private Gmail component mounted, set Inbox's
`INBOX_GMAIL_TOKEN_URL=http://127.0.0.1/google/token`. Inbox uses that exact URL
for both grants, with its existing installation credential. The mounted
component must accept and forward the form-encoded OAuth token request to
StackHub. Attempt creation, status checks, and browser consent still use the
configured StackHub origin. Inbox does not create the mount or its ingress
rules, and it continues to call the Gmail API directly.

## Publish a candidate

The preview workflow defaults to `https://stackhub-oauth.onrender.com`. To use
a different StackHub backend, set the repository Actions variable
`INBOX_WORKOS_PIPES_ORIGIN` to its HTTPS origin. The workflow checks the
backend before pinning the image. Test the preview before promoting it to the
default deployment.
To generate the same manifest manually:

```sh
python3 prepare_desktop.py configure \
  --image 'microstacks/inbox-zero@sha256:<published-digest>' \
  --public-url http://inbox.microstacks.local \
  --workos-pipes https://stackhub-oauth.onrender.com \
  --router-google ./router-preview \
  --workos-issuer https://panoramic-conch-67-staging.authkit.app \
  --workos-client-id client_01MAKDXZQ4YDAZP41R4PP9CPD7 > .block.release
```

Use the actual staging backend origin in place of the example when it differs.
Deploy the generated `.block.release` as `.block` together with the generated
`router-preview/.stack` in the stack root. If using an existing private mount,
add `--gmail-token-url http://127.0.0.1/google/token` to the configure command.
The preview publishing workflow combines these files automatically.
On the Mac, sign in with StackHub and use **Connect Gmail** inside Inbox.
Confirm the selected mailbox loads, then verify a background sync after the
first Google access token has expired.

## Local HTTPS on macOS

Inbox's Mail view requires a secure browser origin for its local mailbox cache.
For a local HTTPS deployment of `inbox.microstacks.local`, use
the same preview generation command, generating `.block` with the same
published image and `--public-url https://inbox.microstacks.local`. This sets
both `AUTH_URL` and `NEXT_PUBLIC_BASE_URL` and generates an HTTPS router. Do not change the shared Gmail
callback in WorkOS. The staging backend must report `https_handoff: true` at
`/api/inbox/gmail/health`.

Caddy issues a local certificate and stores its CA in the separate
`inbox-zero-tls` volume. Trust only this router's public CA certificate on
the Mac, scoped to SSL for `inbox.microstacks.local`. Never copy its private
key out of Sandbox. Keep the same Vector Map name and do not remove the
existing Inbox volumes. The browser will need a new Inbox session at the
HTTPS origin; connecting Gmail does not require a second sign-in.

## Shared authentication preview

This opt-in stack shows the full Inbox Zero homepage at `/login`. The
**Login via StackHub** buttons in the hero and navigation start sign-in
through StackHub Auth; the same component processes the
callback and handles `/logout`. Google Authorization handles `/google`. Caddy checks the
shared session through Inbox's private backchannel. Inbox creates or reuses
its own session based on the verified WorkOS subject, not an email match.
The Gmail permission proof stays on the private backchannel.

The shared-auth router reads `local/wildcard.crt` and `local/wildcard.key` from
the installer's `microstacks-local-tls` volume, mounted read-only. Use a Sandbox
provisioned with local HTTPS.
Unlike the standalone HTTPS preview above, this router does not issue its
own CA or require adding another certificate to the Mac's trust store.

Register the existing public StackHub callback `/api/auth/workos/callback` on
the public WorkOS Connect application. For staging that is
`https://stackhub-oauth.onrender.com/api/auth/workos/callback`. Enable
`STACK_SIGN_IN_HANDOFF_ENABLED=true` on the StackHub service. Installers and
users do not register a local callback. A signed-out visit opens the Inbox
login page. **Login via StackHub** opens hosted sign-in without a device
code, then StackHub sends the browser back to Inbox
with a short-lived one-time ticket. Inbox redeems it over HTTPS using its
private verifier. This does not change **Add Google** or its callback.

Run the route smoke test without changing a deployed stack:

```sh
sh tests/shared-gateway-smoke.sh
```

Push the pinned component commits first, then push the Inbox `shared-auth`
branch. **Publish Inbox image** builds and publishes Inbox, StackHub Auth, and
Google Authorization for Linux AMD64 and ARM64. Only after all three digests
are verified does it pin the preview stack and print a `stack deploy` command
with the exact Git commit in the Actions summary. The existing `workos-device`
branch is not changed by this publish.

The Inbox repository's `DOCKERHUB_USERNAME` variable and `DOCKERHUB_TOKEN`
secret must have write access to all three public Docker Hub repositories:
`microstacks/inbox-zero`, `microstacks/stackhub-auth`, and
`microstacks/google-authorization`. The component source repositories,
`Stackhub-cloud/auth` and `Stackhub-cloud/google`, must be public so CI can
check out their pinned revisions. When updating a component, update its
revision in `.github/workflows/publish.yml`.

To assemble the preview locally instead, pass a built Inbox digest and the
local component checkouts:

```sh
python3 prepare_shared_preview.py \
  --image 'microstacks/inbox-zero@sha256:<preview-image-digest>' \
  --auth-repo /path/to/stackhub-auth \
  --google-repo /path/to/google-authorization
```

Run the printed deploy command from a clean Sandbox or after stopping the
existing Inbox map without deleting its volumes. The CI preview uses distinct
named volumes that persist across preview redeploys and uses the installer's
trusted certificate for `inbox.microstacks.local`. Sign in, choose **Add
Google**, confirm Inbox loads mail, then sign out. Logout clears the local and
gateway sessions without disconnecting the mailbox.
