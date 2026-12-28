# Connect Slack

Do this once, in a Slack workspace where you are allowed to add apps.

**The quick way:** in Saathi, open **Connections** and click **Create the Slack app**. Everything is filled in, so you can go on with step 3.

1. Open https://api.slack.com/apps and click **Create New App**, then **From a manifest**.
2. Choose your workspace. Pick the **JSON** tab, delete what is there and paste this:

```json
{
  "display_information": {
    "name": "Saathi",
    "description": "Remembers the promises you make in chats you choose"
  },
  "oauth_config": {
    "scopes": {
      "user": [
        "channels:history",
        "channels:read",
        "groups:history",
        "groups:read",
        "im:history",
        "im:read",
        "mpim:history",
        "mpim:read",
        "users:read"
      ]
    }
  },
  "settings": {
    "org_deploy_enabled": false,
    "socket_mode_enabled": false,
    "token_rotation_enabled": false
  }
}
```

3. Click **Create**, then **Install to Workspace** and **Allow**.
4. Open **OAuth & Permissions** and copy the **User OAuth Token**. It starts with `xoxp-`.
5. In Saathi, open **Connections**, paste it under **Slack** and click **Connect**.
6. Tick the chats Saathi may read. It reads nothing until you do.

These permissions only read. Saathi cannot post in Slack. Treat the token like a password.

Replies inside threads are not read yet, unless they are also sent to the channel.
