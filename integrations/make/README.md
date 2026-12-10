# Drippy for Make

A [Make](https://www.make.com) custom app for [Drippy](https://github.com/DrippyHQ/drippy).

| Module | Type | What it does |
| --- | --- | --- |
| Create a Task | Action | A task in a List (List picker, title, description, due date, priority, status, assignees) |
| Update a Task | Action | Changes only the fields you fill in |
| Get a Task | Action | One task |
| Delete a Task | Action | Deletes it and its subtasks |
| List Tasks | Search | Every task in a List, one bundle each |
| Search Tasks | Search | Tasks whose title or description has all the words |
| Comment on a Task | Action | Adds a comment |
| Watch Events | Instant trigger | Runs the scenario on Drippy webhook events; `ping` is ignored |

The connection asks for the Drippy address, the workspace id and a personal API token, and checks
them by reading the workspace.

## Upload to Make

The folder follows the layout of Make's
[VS Code extension](https://developers.make.com/custom-apps-documentation/make-apps-editor/apps-sdk)
(`makecomapp.json` lists every component and its files). Create the app in Make, open it in VS Code with
the extension, and deploy this folder. Each component's code goes in the matching block in Make's web
editor if you prefer that.

## Watch Events

Make gives the trigger a webhook address. Add it as a webhook in Drippy (Integrations → Webhooks) and
choose the events. Make can't check Drippy's signature, so treat the address as a secret; use the n8n
trigger or your own code if you need signed deliveries.

Due dates are text in `YYYY-MM-DD`; map a date with `formatDate(date; "YYYY-MM-DD")`.
