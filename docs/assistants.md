# AI assistants (MCP)

Claude, and any other assistant that speaks the [Model Context Protocol](https://modelcontextprotocol.io),
can work in a Drippy workspace: find tasks, read them, create and update them, assign people, comment
and log time. It is free, on by default in every Drippy, and lives in `apps/api/src/mcp/` with the
pages `apps/web/src/pages/AssistantsPage.tsx` and `AuthorizePage.tsx`.

## Connect Claude

The server URL is `<APP_URL>/api/mcp`, for example `https://drippy.example.com/api/mcp`. Claude
reaches it from the internet, so a self-hosted Drippy needs a public HTTPS address for Claude on the
web; Claude Code on your own computer can also use a local one. Each person also
finds it, with these steps, in **Settings → AI assistants**.

**Claude on the web, desktop and mobile**

1. In Claude, open **Settings → Connectors** and choose **Add custom connector**.
2. Name it `Drippy`, paste the server URL and add it. Leave the OAuth client ID and secret empty.
3. Choose **Connect**. Drippy opens: sign in if asked, pick the workspace and choose **Allow**.
4. In a chat, turn the Drippy connector on and ask, for example, "What's assigned to me in Drippy this
   week?" or "Log 45 minutes on the proposal task".

On Claude Team and Enterprise plans an organisation Owner adds the connector once; each person then
connects with their own Drippy account.

**Claude Code**

```bash
claude mcp add --transport http drippy https://drippy.example.com/api/mcp
```

Then run `/mcp` in Claude Code and choose **Authenticate**. A browser window opens for the same sign-in.

**Other assistants** use the same URL with OAuth, or send an API token made in **Settings →
Integrations** as `Authorization: Bearer drp_…`.

**Disconnect:** every connection is an API token named `<app> (AI assistant)` in **Settings →
Integrations → API tokens**. Delete it and the assistant loses access at once.

## What it can do

| Tool | Does | REST route it calls |
| --- | --- | --- |
| `get_workspace` | The workspace, your role and permissions | `GET /w/:ws` |
| `list_members` | People and their user ids (for assignees) | `GET /w/:ws/members` |
| `search` | Tasks and Lists matching words | `GET /w/:ws/search` |
| `list_spaces` | Spaces, Folders and Lists as a tree | `GET /w/:ws/tree` |
| `list_tasks` | A List's open tasks (or all), optionally only someone's | `GET /w/:ws/lists/:id/tasks`, `…/meta` |
| `get_task` | A task with subtasks, comments, dependencies, statuses it can move to | `GET /w/:ws/tasks/:id` |
| `create_task` | A task or subtask; status by name | `POST /w/:ws/tasks` |
| `update_task` | Title, description, status, priority, due date, move to another List | `PATCH /w/:ws/tasks/:id` |
| `assign_task` | Add or remove assignees (`"me"` works) | `PATCH /w/:ws/tasks/:id` |
| `add_comment` | A comment; `@[Name](userId)` mentions notify | `POST /w/:ws/tasks/:id/comments` |
| `list_time_entries` | Time logged on a task | `GET /w/:ws/tasks/:id/time` |
| `log_time` | Log minutes on a task | `POST /w/:ws/tasks/:id/time` |
| `start_timer`, `stop_timer` | Your timer | `POST /w/:ws/tasks/:id/timer`, `DELETE /w/:ws/timer` |

It cannot delete anything, change settings, or manage people.

## How it works

```
Claude ──POST /api/mcp (Bearer drp_…)──▶ Fastify route (src/mcp/routes.ts)
                                           │  core onRequest hook: token → user + its one workspace
                                           ▼
                                MCP SDK (stateless, one JSON answer per request)
                                           │  tool handler (src/mcp/tools.ts)
                                           ▼
                         app.inject('/api/w/:ws/…', same Bearer token)  → the normal REST routes
```

- **The tools call the REST API in-process** with the person's own token. Roles, guest shares, a
  read-only or suspended workspace, notifications, followers, webhooks and the activity log all work
  exactly as in the app. The MCP code never touches the database for workspace data, so it cannot
  get permissions wrong in a way the app does not.
- **One token, one workspace.** As with every API token. Browser session cookies are refused on
  `/api/mcp`.
- **Guests** cannot connect, because the core never gives guests API tokens. If one somehow had a
  token, the REST routes would still hold them to their shares (the tests check this).
- **Stateless.** No MCP sessions are kept, so any number of API containers can serve it. It speaks the
  current protocol (2026-07-28) and the older 2025 one, through `@modelcontextprotocol/server` v2.

## Sign-in (OAuth)

Drippy is its own OAuth 2.1 authorization server, kept small:

| Step | Endpoint |
| --- | --- |
| Assistant calls `/api/mcp` without a token | `401` with `WWW-Authenticate: Bearer resource_metadata="<APP_URL>/.well-known/oauth-protected-resource/api/mcp", scope="mcp"` |
| Finds the sign-in server | `GET /.well-known/oauth-protected-resource/api/mcp` (RFC 9728), `GET /.well-known/oauth-authorization-server` (RFC 8414) |
| Registers itself | `POST /api/oauth/register` (RFC 7591). Public clients only: no secret. Redirect URIs must be `https`, or `http` on `localhost`/`127.0.0.1` |
| Sends the person to the consent page | `GET <APP_URL>/oauth/authorize?response_type=code&client_id&redirect_uri&code_challenge&code_challenge_method=S256&state&resource` (the web app; it calls `GET`/`POST /api/oauth/authorize` and `POST /api/oauth/deny`) |
| Exchanges the code | `POST /api/oauth/token` (form-encoded): `grant_type=authorization_code`, `code`, `redirect_uri`, `client_id`, `code_verifier` → `{ access_token: "drp_…", token_type: "Bearer", scope: "mcp" }` |

- PKCE S256 is required. Codes last 5 minutes and work once. The redirect back carries `iss` (RFC 9207).
- A loopback redirect (Claude Code) matches on any port, as RFC 8252 asks.
- The access token is an ordinary API token that does not expire, so there are no refresh tokens;
  the person revokes it in Integrations.
- The consent page names the app and the host it sends you back to, warns when that is an app on
  this computer, and only offers workspaces where you are a member (not a guest) and that are not suspended.
- Tables: `oauth_clients` (registrations) and `oauth_codes` (one-time codes, hashed). The worker's
  hourly `cleanup` job removes expired codes and registrations nobody signed in through within a week.
- Rate limits per address: register 10/min, authorize and token 30/min.

## Settings

Nothing new. It uses `APP_URL` for every URL above, so set it to the public address. Your HTTPS proxy
must send `/.well-known/oauth-*` to Drippy as well as `/api` (a proxy that forwards everything, as
in [Self-hosting](self-hosting.md), already does). In development, Vite forwards `/.well-known` too.

## Test

`pnpm --filter @drippy/api test` includes `apps/api/test/assistants.test.ts`: the 401 challenge, every tool through a real MCP client over HTTP (both protocol versions), a guest token
held to its shares, a read-only workspace, and the whole OAuth flow.

To try it by hand, make an API token in Integrations, then:

```bash
npx @modelcontextprotocol/inspector   # Streamable HTTP, URL http://localhost:3000/api/mcp, header Authorization: Bearer drp_…
```
