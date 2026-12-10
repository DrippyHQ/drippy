# n8n-nodes-drippy

[n8n](https://n8n.io) community nodes for [Drippy](https://github.com/DrippyHQ/drippy).

- **Drippy**: create, get, update, delete, list and search tasks; comment on a task; list every List.
  The List field offers the Lists the token can see.
- **Drippy Trigger**: starts a workflow on Drippy webhook events (`task.created`, `task.commented`, …).
  It refuses deliveries without a valid `Drippy-Signature`, ignores `ping`, and can filter by event.

## Install

In n8n: **Settings → Community nodes → Install** and enter `n8n-nodes-drippy`.

## Set up

1. **Credential "Drippy API"**: your Drippy address (for example `https://app.drippy.app`), the
   workspace id, and a personal API token from Integrations in that workspace.
2. **Trigger**: add the Drippy Trigger, copy its webhook URL, add a webhook with that URL in Drippy
   (Integrations → Webhooks), and paste the secret Drippy shows into the node's **Webhook Secret**.
   Use the Test URL while building the workflow and the Production URL once it is active.

## Develop

```bash
npm ci
npm test        # builds, then checks the signature check
npm run build   # writes dist/
npm link        # then `npm link n8n-nodes-drippy` in ~/.n8n/custom to try it in a local n8n
```

Publish with `npm publish` from this folder (the `n8n-community-node-package` keyword makes it show up
in n8n's search). MIT licensed, unlike Drippy itself, so it can be installed anywhere.
