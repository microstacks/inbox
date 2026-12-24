# Use a Google OAuth broker

The published Block Stack uses `https://auth.stackhub.cloud` by default. This
guide is for operators running their own broker or configuring another Inbox
origin. Broker mode uses Inbox's existing Google sign-in and Gmail
account-linking callbacks. Consent opens in a separate browser tab. The Inbox
tab waits for the broker and resumes the same local flow. Google never
redirects to an Inbox installation, and the broker never redirects to a
caller-supplied URL. Gmail API traffic goes directly from Inbox to Google.

## Host the broker

1. In Google Auth Platform, create a **Web application** OAuth client and
   enable the Gmail API. For a broker at `https://auth.microstacks.com`,
   register exactly `https://auth.microstacks.com/oauth/google/callback`.
   Start with an external test audience and add the Google test accounts.
2. Build the service with `docker build -t inbox-google-broker broker` or
   run `node broker/server.mjs` with Node 24. Terminate HTTPS at the hosting
   platform and forward to port 8080 (or set `PORT`). The health probe is
   `GET /health`.
3. Inject `INBOX_BROKER_PUBLIC_ORIGIN` (HTTPS, without a trailing slash),
   `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and
   `INBOX_BROKER_SEAL_KEY` through the hosting platform's environment.
   The sealing key is a persistent, randomly generated 32-byte value encoded
   as base64url. Store the client secret and sealing key in the host's secret
   manager. Never put them in an Inbox manifest or Docker build argument.

Run one broker replica: unclaimed attempts expire after five minutes and are
kept in memory. A restart interrupts pending sign-ins but does not break
existing grants if the sealing key is unchanged. Rotating the key requires
users to reconnect. Apply hosting-side rate limits to the public endpoints
and avoid recording callback queries, request bodies, and authorization headers.

## Configure Inbox

Build and publish a new Inbox image using the repository's
`prepare_desktop.py publish-image` command. It applies the repository's patches to the
pinned upstream source. Then generate a broker-enabled root manifest:

```sh
python3 prepare_desktop.py configure \
  --broker https://auth.microstacks.com \
  --public-url http://inbox.microstacks.local \
  --image 'microstacks/inbox-zero@sha256:<image-digest>' > .block.release
```

Review the generated manifest before replacing `.block` in the version
you deploy. `--public-url` is the origin actually opened by the user, not
`0.0.0.0`. Use HTTPS on public networks. Keep each Inbox installation's
existing `AUTH_SECRET` private and stable to preserve its ability to
redeem and refresh grants. It is used to derive a separate broker credential
for that installation; it is not the Google client secret.

The broker doesn't persist access tokens or mail. Inbox stores an encrypted
handle for the Google refresh token in its existing credential storage.
Inbox sends that handle to the broker for refresh. The broker will only open
it for the installation it was issued to. Existing desktop Google grants
must be reconnected when switching to broker mode. Calendar, Drive and
optional Contacts scopes are not part of this mode.

## Check before making it public

Run `python3 prepare_desktop.py check` with Node 24. For the SDK-level
regressions, also set `BETTER_AUTH_TEST_ROOT` and `GOOGLE_SDK_TEST_ROOT` to
directories with the pinned upstream Better Auth and Google SDK packages.
Set `NEXT_TEST_ROOT` to a directory with the pinned Next.js package to
exercise the Inbox relay route through Next's request and cookie types.
These checks use simulated Google responses. Test sign-in, Gmail linking,
reconnect, and refresh after a restart with a Google test account before
pinning a public Inbox image. Restrict Google Data Access to the required
Gmail scopes and identity scopes documented in [Desktop OAuth](google-desktop.md).
For a public consumer app, submit Google verification and disclose the
broker's credential handling and the actual mailbox data flow.
