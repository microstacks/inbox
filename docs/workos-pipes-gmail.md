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
  --workos-issuer https://panoramic-conch-67-staging.authkit.app \
  --workos-client-id client_01MAKDXZQ4YDAZP41R4PP9CPD7 > .block.release
```

Use the actual staging backend origin in place of the example when it differs.
On the Mac, sign in with StackHub and use **Connect Gmail** inside Inbox.
Confirm the selected mailbox loads, then verify a background sync after the
first Google access token has expired.

## Local HTTPS on macOS

Inbox's Mail view requires a secure browser origin for its local mailbox cache.
For a local HTTPS deployment of `inbox.microstacks.local`, use
`startup/local-https.stack` as `.stack` and generate `.block` with the same
published image and `--public-url https://inbox.microstacks.local`. This sets
both `AUTH_URL` and `NEXT_PUBLIC_BASE_URL`. Do not change the shared Gmail
callback in WorkOS. The staging backend must report `https_handoff: true` at
`/api/inbox/gmail/health`.

Caddy issues a local certificate and stores its CA in the separate
`inbox-zero-tls` volume. Trust only this router's public CA certificate on
the Mac, scoped to SSL for `inbox.microstacks.local`. Never copy its private
key out of Sandbox. Keep the same Vector Map name and do not remove the
existing Inbox volumes. The browser will need a new Inbox session at the
HTTPS origin; connecting Gmail does not require a second sign-in.
