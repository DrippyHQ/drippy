/**
 * Sign-in for AI assistants (OAuth 2.1 with PKCE, as the MCP authorization
 * spec asks). Drippy is both the authorization server and the resource
 * server, and keeps it small:
 *
 * - Assistants register themselves (dynamic client registration). They are
 *   public clients: no secret, PKCE S256 on every sign-in.
 * - The person signs in to Drippy as usual, picks a workspace and allows it
 *   on the consent page (ee/web/AuthorizePage.tsx).
 * - The code is exchanged for an ordinary Drippy API token for that one
 *   workspace. It shows in Settings → Integrations → API tokens, where the
 *   person can revoke it like any other token. No refresh tokens.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { db } from '../db/client.ts';
import { members, roles, workspaces } from '../db/schema.ts';
import { config } from '../config.ts';
import { newToken, sha256 } from '../auth/sessions.ts';
import { loadAccess } from '../data/access.ts';
import { createApiToken } from '../data/apiTokens.ts';
import { oauthClients, oauthCodes } from '../db/schema.ts';

const CODE_MINUTES = 5;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export const issuer = () => config.appUrl.replace(/\/+$/, '');
export const mcpUrl = () => `${issuer()}/api/mcp`;
export const resourceMetadataUrl = () => `${issuer()}/.well-known/oauth-protected-resource/api/mcp`;

/** RFC 9728: where the MCP server sends assistants to sign in. */
export function protectedResourceMetadata() {
  return {
    resource: mcpUrl(),
    authorization_servers: [issuer()],
    scopes_supported: ['mcp'],
    bearer_methods_supported: ['header'],
    resource_name: 'Drippy',
  };
}

/** RFC 8414 authorization server metadata. */
export function authorizationServerMetadata() {
  const base = issuer();
  return {
    issuer: base,
    authorization_endpoint: `${base}/oauth/authorize`,
    token_endpoint: `${base}/api/oauth/token`,
    registration_endpoint: `${base}/api/oauth/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['mcp'],
    authorization_response_iss_parameter_supported: true,
  };
}

/** An OAuth error with its RFC 6749 code, sent as { error, error_description }. */
export class OAuthError extends Error {
  constructor(
    public code: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

function isLoopback(u: URL) {
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname);
}

/** https anywhere, or http on this computer (assistants such as Claude Code listen on a local port). */
function checkRedirectUri(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 2000 || !URL.canParse(raw)) throw new OAuthError('invalid_redirect_uri', 'Redirect URIs must be absolute URLs');
  const u = new URL(raw);
  if (u.hash) throw new OAuthError('invalid_redirect_uri', 'Redirect URIs cannot have a fragment');
  if (u.protocol !== 'https:' && !isLoopback(u)) throw new OAuthError('invalid_redirect_uri', 'Redirect URIs must use https, or http on localhost');
  return raw;
}

/** RFC 7591 dynamic client registration. */
export async function registerClient(body: unknown) {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!Array.isArray(b.redirect_uris) || b.redirect_uris.length === 0 || b.redirect_uris.length > 10)
    throw new OAuthError('invalid_redirect_uri', 'Give between 1 and 10 redirect_uris');
  const redirectUris = b.redirect_uris.map(checkRedirectUri);
  if (b.token_endpoint_auth_method !== undefined && b.token_endpoint_auth_method !== 'none')
    throw new OAuthError('invalid_client_metadata', 'Only public clients (token_endpoint_auth_method "none") are supported');
  const name = typeof b.client_name === 'string' && b.client_name.trim() ? b.client_name.trim().slice(0, 100) : 'AI assistant';
  const [client] = await db.insert(oauthClients).values({ name, redirectUris }).returning();
  return {
    client_id: client!.id,
    client_id_issued_at: Math.floor(client!.createdAt.getTime() / 1000),
    client_name: name,
    redirect_uris: redirectUris,
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code'],
    response_types: ['code'],
  };
}

/** Exact match, except that a loopback redirect may use any port (RFC 8252 §7.3). */
function redirectMatches(registered: string[], requested: string) {
  if (registered.includes(requested)) return true;
  if (!URL.canParse(requested)) return false;
  const r = new URL(requested);
  if (!isLoopback(r)) return false;
  return registered.some((x) => {
    const u = new URL(x);
    return isLoopback(u) && u.hostname === r.hostname && u.pathname === r.pathname && u.search === r.search;
  });
}

export interface AuthorizeParams {
  client_id?: string;
  redirect_uri?: string;
  response_type?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  state?: string;
  resource?: string;
}

/**
 * Checks the client and redirect URI. Until this passes, errors are shown to
 * the person instead of being sent to the redirect URI.
 */
export async function checkClient(p: AuthorizeParams) {
  if (!p.client_id || !/^[0-9a-f-]{36}$/i.test(p.client_id)) throw new OAuthError('invalid_client', 'This app is not registered with Drippy');
  const [client] = await db.select().from(oauthClients).where(eq(oauthClients.id, p.client_id));
  if (!client) throw new OAuthError('invalid_client', 'This app is not registered with Drippy');
  if (!p.redirect_uri || !redirectMatches(client.redirectUris, p.redirect_uri))
    throw new OAuthError('invalid_request', 'The redirect URI does not match what this app registered');
  return { client, redirectUri: p.redirect_uri };
}

/** The rest of the request, once the client is known to be real. */
function checkRequest(p: AuthorizeParams) {
  if (p.response_type !== 'code') throw new OAuthError('unsupported_response_type', 'Only response_type=code is supported');
  if (p.code_challenge_method !== 'S256' || !p.code_challenge || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_challenge))
    throw new OAuthError('invalid_request', 'PKCE with code_challenge_method=S256 is required');
  if (p.resource && p.resource.replace(/\/+$/, '') !== mcpUrl()) throw new OAuthError('invalid_target', `The resource must be ${mcpUrl()}`);
}

/** Where to send the browser back to, with the code or error, state and iss (RFC 9207). */
function backTo(redirectUri: string, params: Record<string, string | undefined>) {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries({ ...params, iss: issuer() })) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

/**
 * Why a workspace cannot be connected, or null. Guests are left out because
 * the core never gives guests API tokens (and they could not revoke one).
 */
function refusal(w: { status: string; kind: string }): string | null {
  if (w.kind === 'guest') return 'Guests cannot connect AI assistants';
  if (w.status === 'suspended') return 'This workspace is suspended';
  return null;
}

/** What the consent page shows: the app, where it sends you back, and your workspaces. */
export async function consentInfo(userId: string, p: AuthorizeParams) {
  const { client, redirectUri } = await checkClient(p);
  checkRequest(p);
  const rows = await db
    .select({ id: workspaces.id, name: workspaces.name, status: workspaces.status, kind: roles.kind })
    .from(members)
    .innerJoin(workspaces, eq(workspaces.id, members.workspaceId))
    .innerJoin(roles, eq(roles.id, members.roleId))
    .where(eq(members.userId, userId))
    .orderBy(workspaces.name);
  const r = new URL(redirectUri);
  return {
    client: { name: client.name },
    redirectHost: r.host,
    localApp: isLoopback(r),
    workspaces: rows.map((w) => ({ id: w.id, name: w.name, allowed: !refusal(w), reason: refusal(w) })),
  };
}

/** The person allowed it: a short-lived code for the chosen workspace. */
export async function approve(userId: string, p: AuthorizeParams & { workspace_id?: string }) {
  const { client, redirectUri } = await checkClient(p);
  checkRequest(p);
  if (!p.workspace_id) throw new OAuthError('invalid_request', 'Pick a workspace');
  const a = await loadAccess(userId, p.workspace_id); // 404 unless they are in it
  const [ws] = await db.select({ status: workspaces.status }).from(workspaces).where(eq(workspaces.id, p.workspace_id));
  const no = ws ? refusal({ ...ws, kind: a.isGuest ? 'guest' : 'member' }) : 'Workspace not found';
  if (no) throw new OAuthError('access_denied', no, 403);
  const code = newToken();
  await db.insert(oauthCodes).values({
    id: sha256(code),
    clientId: client.id,
    userId,
    workspaceId: p.workspace_id,
    redirectUri,
    codeChallenge: p.code_challenge!,
    expiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
  });
  return { redirectTo: backTo(redirectUri, { code, state: p.state }) };
}

/** The person said no. */
export async function deny(p: AuthorizeParams) {
  const { redirectUri } = await checkClient(p);
  return { redirectTo: backTo(redirectUri, { error: 'access_denied', state: p.state }) };
}

const s256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Token endpoint: a code (used once) for an API token. */
export async function exchangeCode(body: Record<string, string | undefined>) {
  if (body.grant_type !== 'authorization_code') throw new OAuthError('unsupported_grant_type', 'Only authorization_code is supported');
  const { code, redirect_uri, client_id, code_verifier } = body;
  if (!code || !redirect_uri || !client_id || !code_verifier) throw new OAuthError('invalid_request', 'code, redirect_uri, client_id and code_verifier are required');
  if (body.resource && body.resource.replace(/\/+$/, '') !== mcpUrl()) throw new OAuthError('invalid_target', `The resource must be ${mcpUrl()}`);
  const [row] = await db.delete(oauthCodes).where(eq(oauthCodes.id, sha256(code))).returning();
  if (!row || row.expiresAt < new Date()) throw new OAuthError('invalid_grant', 'This code is not valid or has expired');
  if (row.clientId !== client_id || row.redirectUri !== redirect_uri) throw new OAuthError('invalid_grant', 'This code was issued to another app');
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(code_verifier) || !same(s256(code_verifier), row.codeChallenge))
    throw new OAuthError('invalid_grant', 'The code_verifier does not match');

  const [client] = await db.update(oauthClients).set({ usedAt: new Date() }).where(eq(oauthClients.id, row.clientId)).returning();
  const a = await loadAccess(row.userId, row.workspaceId).catch(() => {
    throw new OAuthError('invalid_grant', 'You are no longer in this workspace');
  });
  if (a.isGuest) throw new OAuthError('invalid_grant', 'Guests cannot connect AI assistants');
  const { token } = await createApiToken(a, `${client!.name} (AI assistant)`.slice(0, 60));
  return { access_token: token, token_type: 'Bearer', scope: 'mcp' };
}

/** Daily: expired codes, and registrations nobody signed in through within a week. */
export async function oauthSweep() {
  await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, new Date()));
  const weekAgo = new Date(Date.now() - 7 * 86_400_000);
  const gone = await db
    .delete(oauthClients)
    .where(and(isNull(oauthClients.usedAt), lt(oauthClients.createdAt, weekAgo)))
    .returning({ id: oauthClients.id });
  return gone.length;
}
