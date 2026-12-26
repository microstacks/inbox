# Outlook through StackHub

On the shared-auth stack, Inbox signs users in through StackHub as before.
**Connect Outlook** uses the separate `/microsoft` authorization component.
Only the exact browser route is exposed through Caddy. Inbox's server uses the
private loopback mount for consent status and token refresh, then calls Microsoft
Graph directly. There is no Microsoft client secret in the Inbox stack.

## One-time WorkOS and StackHub setup

1. In the same WorkOS environment, configure the generic Pipes provider
   `microsoft`. Grant delegated Graph permissions `User.Read`, `Mail.ReadWrite`,
   `Mail.Send`, and `MailboxSettings.ReadWrite` in Microsoft Entra and configure
   the same scopes plus `offline_access` in WorkOS. Do not add Contacts or
   Calendar scopes to this mailbox connection.
2. Keep the existing WorkOS Pipes return URL
   `https://stackhub-oauth.onrender.com/api/microsoft/callback`. Do not register
   the local Inbox URL in WorkOS or Entra.
3. Deploy the StackHub OAuth backend with this `STACKHUB_MICROSOFT_APPS` JSON
   (retain any other configured apps). DaMail allows the additional scope from
   the shared provider but does not require it:

   ```json
   {
     "damail": {
       "origin": "https://damail.microstacks.local",
       "provider": "microsoft",
       "returnPath": "/api/oauth/microsoft/complete",
       "scopes": ["Mail.ReadWrite", "Mail.Send", "User.Read"],
       "optionalScopes": ["MailboxSettings.ReadWrite"]
     },
     "inbox": {
       "origin": "https://inbox.microstacks.local",
       "provider": "microsoft",
       "returnPath": "/api/outlook/linking/callback",
       "scopes": ["Mail.ReadWrite", "Mail.Send", "User.Read", "MailboxSettings.ReadWrite"]
     }
   }
   ```
4. Verify `https://stackhub-oauth.onrender.com/api/microsoft/inbox/health`.
   After CI publishes and pins the images on `shared-auth`, deploy that pinned
   commit. Use the same stack name and leave named volumes in place.

Sign into Inbox, select **Connect Outlook** in mailbox setup or Accounts, and
approve Microsoft consent. If you signed in before adding the broker config, or
if the five-minute mailbox proof expired, sign out and back in and start a new
connection. Existing Gmail connections do not need reauthorization. To verify
refresh, revisit the connected Outlook mailbox after its first access token expires.

This adds Outlook mail, not Outlook Calendar or OneDrive. It does not expose
Inbound Graph webhooks from a local-only stack.
