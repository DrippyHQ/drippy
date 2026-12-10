# Integrations

Ready-made connectors for automation tools. Both talk to Drippy's [REST API](../docs/api.md) with a
personal API token and listen to its [signed webhooks](../docs/api.md#webhooks), so they can do exactly
what the token's owner can, in that one workspace.

| Folder | What it is | How it ships |
| --- | --- | --- |
| [`n8n/`](n8n/) | `n8n-nodes-drippy`: a Drippy node (tasks, comments, Lists, search) and a Drippy Trigger | npm package; install it in n8n under Settings → Community nodes |
| [`make/`](make/) | The Drippy app for Make: task and comment modules, List picker, Watch Events trigger | Make custom app, uploaded with Make's VS Code extension |

They live outside the pnpm workspace because each is published on its own; the app's build and tests
don't need them. CI type-checks and tests the n8n node and checks the Make files are valid JSON.

## Before you start (both)

1. In Drippy, open **Integrations** in the workspace and create a **personal API token**. Copy it;
   it is shown once.
2. Note the workspace id: the part after `/w/` in the address bar.
3. For triggers, add a **webhook** on the same page with the address n8n or Make gives you, choose the
   events, and copy the secret it shows (also only once).
