# Release Connect Gmail

The desktop build of this Inbox example uses a public Google OAuth client
with PKCE, a browser callback on `127.0.0.1`, and Inbox's existing local
account and token storage. It does not need a public callback server. The
first release supports sign-in and Gmail mailbox linking, not Google Calendar
or Drive. Use it in the browser on the same machine as the deployment.

## Register the client

1. Create a Google Cloud project for this app. Use a separate project for
   internal testing if you need different branding, clients, or scopes.
2. In **APIs & Services > Library**, enable **Gmail API**.
3. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview).
   Under **Branding**, set the app name, support email, and developer contact.
   Use an app homepage and privacy policy on a domain you control. The
   homepage must be publicly accessible and link to the privacy policy.
   Add that domain to **Authorized domains** and verify ownership when
   prompted. These are review pages, not an OAuth callback server.
4. Under **Audience**, choose **External**. Leave the project in **Testing**
   while developing and add your Google account under **Test users**.
5. Under **Clients**, choose **Create client > Desktop app**. Name it
   **Microstacks Inbox Desktop** and download the client JSON. Do not choose
   **Web application** or enter a public redirect URI. The app sends
   `http://127.0.0.1/api/auth/callback/google` for sign-in and
   `http://127.0.0.1/api/google/linking/callback` for mailbox linking.
6. Under **Data Access > Add or remove scopes**, declare only the identity
   and Gmail scopes the desktop build requests:

   ```text
   openid
   https://www.googleapis.com/auth/userinfo.email
   https://www.googleapis.com/auth/userinfo.profile
   https://www.googleapis.com/auth/gmail.modify
   https://www.googleapis.com/auth/gmail.settings.basic
   ```

## Build and test

From this repository, on a machine with Node 24, Python 3, Git, and Docker
Buildx, run:

```sh
python3 prepare_desktop.py check
python3 prepare_desktop.py publish-image --platform linux/arm64 \
  --tag microstacks/inbox-zero:desktop-cbbd824-v1
```

Use `linux/amd64` for an x86-64 test host. For a release supporting both, use
native builders for both architectures and publish a multi-platform index.
The Next.js build allows an 8 GiB Node heap by default. Use a builder with
enough memory for the heap, Docker, and other workloads. Pass
`--node-heap-mib` to adjust the limit for your builder.
The build checks out the pinned upstream revision and applies the Inbox
patch. Follow the upstream license and include a link to the corresponding
source with any distributed image.

Take the resulting image digest from `docker buildx imagetools inspect`.
The Inbox manifest already carries the publisher's public Desktop client ID.
Generate the release manifest using the verified image reference:

```sh
python3 prepare_desktop.py configure \
  --image 'microstacks/inbox-zero@sha256:<digest>' > .block.release &&
  mv .block.release .block
```

Review the diff before committing. Pinning the patched image enables Desktop
OAuth. To test a different Desktop client, set `INBOX_GOOGLE_DESKTOP_CLIENT_ID`
when running the command or pass `--client` with a private Desktop client JSON.
Keep the downloaded JSON out of Git and do not publish a web client secret.
Test against the configured manifest on the same machine as the
browser, bound to `127.0.0.1`. Open the app at `http://127.0.0.1`, click
**Connect Gmail**, and check sign-in, a fresh mailbox connection, reconnect,
and token refresh before publishing. Do not advertise a wildcard bind or a
LAN URL for this flow.

## Submit for verification

1. On **Branding**, verify and publish the branding. Describe the actual
   data flow in the privacy policy: where tokens and mail are stored, what
   the local model processes, any external transfers, and how users can
   disconnect and delete their data.
2. In **Audience**, prepare the public release and choose **Publish app**
   when the console requires moving to **In production**. Publishing the
   audience is not the same as scope approval.
3. In **Verification Center**, submit the data access request. Explain
   `gmail.modify` with the mailbox read and triage actions you demonstrate,
   and `gmail.settings.basic` with the Gmail settings operations the app
   supports. Remove any scope that the product does not need.
4. Attach an unlisted demonstration video showing **Connect Gmail**, the
   consent screen and client ID, and how the app uses each restricted
   scope. Describe where each operation runs and where its data goes.
5. Complete any security assessment Google requests. Tell Google precisely
   what runs and stores data on the user's machine, including PostgreSQL
   inside the local Sandbox. Do not assume that calling the app
   self-hosted exempts it from review.
6. Once Google approves the required scopes, test with a Google account
   that is not on the test-user list. Then publish the configured manifest
   and image digest. Users should only need to deploy, open Inbox, and
   grant consent. They should not need their own OAuth client or public
   domain.

[Desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
| [Restricted-scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
