# Connect Outlook through StackHub

Inbox and DaMail use the same WorkOS Pipes callback:
`https://stackhub-oauth.onrender.com/api/gmail/callback`. The name is historical;
both providers return there. No local redirect URL or `STACKHUB_MICROSOFT_APPS`
entry is required. The StackHub sign-in callback is separate and unchanged.

## One-time provider setup

In the existing WorkOS environment, enable the generic Microsoft Pipes provider
with delegated Microsoft Graph scopes `User.Read`, `Mail.ReadWrite`, `Mail.Send`,
and `MailboxSettings.ReadWrite`, plus `offline_access`. Configure the delegated
permissions in the Entra app used by Pipes. Leave its WorkOS-managed provider
redirect URI unchanged. Keep the existing Gmail Pipes configuration.

Deploy the StackHub OAuth backend using its existing gateway sign-in and WorkOS
API credentials. Check `/api/mail/microsoft/health` and `/api/mail/gmail-api/health`
on the public StackHub origin. Remove any obsolete per-app Microsoft
configuration after upgrading the stacks. Old Outlook refresh grants continue
to work without it.

## Test on a Mac

Deploy the CI-pinned `shared-auth` commit using the existing Inbox stack name
and volumes. Sign in and select **Connect Outlook**. The browser returns to
`/microsoft/complete` on the same local origin; Inbox exchanges the attempt
privately and reads the mailbox directly through Microsoft Graph. Check refresh
again after the first access token expires. You do not need to sign out to start
another connection while the new StackHub session is active.

For Gmail, the corresponding browser routes are `/google` and `/google/complete`.
Start, status, token exchange, and refresh stay on the loopback mount. WorkOS
redirects back with an attempt ID, never a provider token.

This integration covers mail only, not Outlook Calendar, OneDrive, or public
Graph webhooks.
