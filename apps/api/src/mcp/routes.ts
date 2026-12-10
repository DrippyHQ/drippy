/**
 * The MCP server for AI assistants such as Claude.
 *
 *   POST /api/mcp                                   MCP over Streamable HTTP (stateless)
 *   GET  /.well-known/oauth-protected-resource…     where to sign in (RFC 9728)
 *   GET  /.well-known/oauth-authorization-server    sign-in endpoints (RFC 8414)
 *   POST /api/oauth/register                        assistants register themselves (RFC 7591)
 *   GET  /api/oauth/authorize, POST …/authorize|deny  for the consent page at /oauth/authorize
 *   POST /api/oauth/token                           code → API token
 *   GET  /api/w/:ws/assistants                      for Settings → AI assistants
 *
 * Assistants authenticate with an ordinary workspace API token
 * (Authorization: Bearer drp_…), from the OAuth sign-in or made by hand.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { requireUser, parse } from '../server.ts';
import { loadAccess } from '../data/access.ts';
import { buildMcpServer, restCaller } from './tools.ts';
import {
  OAuthError,
  approve,
  authorizationServerMetadata,
  consentInfo,
  deny,
  exchangeCode,
  mcpUrl,
  protectedResourceMetadata,
  registerClient,
  resourceMetadataUrl,
  type AuthorizeParams,
} from './oauth.ts';

const challenge = () => `Bearer resource_metadata="${resourceMetadataUrl()}", scope="mcp"`;
const isMcp = (url: string) => url === '/api/mcp' || url.startsWith('/api/mcp?');
const limited = (max: number) => ({ config: { rateLimit: { max, timeWindow: '1 minute' } } });

function oauthError(reply: FastifyReply, err: unknown) {
  if (!(err instanceof OAuthError)) throw err;
  return reply.status(err.status).header('cache-control', 'no-store').send({ error: err.code, error_description: err.message });
}

/** Registers everything above on the root app. */
export async function registerAssistants(app: FastifyInstance) {
  root = app;
  node ??= mcpHandler();
  // A missing or revoked token on /api/mcp must say where to sign in, or assistants cannot start OAuth.
  // The core answers bad tokens before any route runs, so this is added on the way out.
  app.addHook('onSend', async (req, reply, payload) => {
    if (reply.statusCode === 401 && isMcp(req.url)) reply.header('www-authenticate', challenge());
    return payload;
  });

  const metadata = (doc: () => object) => async (_req: FastifyRequest, reply: FastifyReply) =>
    reply.header('access-control-allow-origin', '*').header('cache-control', 'public, max-age=3600').send(doc());
  app.get('/.well-known/oauth-protected-resource/api/mcp', metadata(protectedResourceMetadata));
  app.get('/.well-known/oauth-protected-resource', metadata(protectedResourceMetadata));
  app.get('/.well-known/oauth-authorization-server', metadata(authorizationServerMetadata));

  await app.register(api, { prefix: '/api' });
}

/** The whole app: tools call its REST routes in-process. */
let root: FastifyInstance;
let node: ReturnType<typeof toNodeHandler>;

function mcpHandler() {
  const handler = createMcpHandler(
    (ctx) => {
      const extra = ctx.authInfo?.extra as { workspaceId: string };
      return buildMcpServer(restCaller(root, ctx.authInfo!.token, extra.workspaceId));
    },
    // One JSON answer per request: no sessions, nothing kept between requests. Our tools send no
    // progress messages, so the SDK's start-up warning about dropping them is left out of the logs.
    { responseMode: 'json', logger: { ...console, warn: (msg: unknown, ...rest: unknown[]) => void (String(msg).startsWith("responseMode: 'json'") || console.warn(msg, ...rest)) } },
  );
  return toNodeHandler(handler);
}

async function api(app: FastifyInstance) {
  // The token endpoint takes form posts (RFC 6749).
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    done(null, Object.fromEntries(new URLSearchParams(body as string)));
  });

  // ------------------------------------------------------------ MCP

  app.route({
    method: ['GET', 'POST', 'DELETE'],
    url: '/mcp',
    handler: async (req, reply) => {
      const token = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
      // Only API tokens: a browser session cookie must never drive the MCP server.
      if (!token || !req.user || !req.tokenWorkspaceId)
        return reply.status(401).send({ error: 'Sign in to Drippy to connect this assistant', code: 'unauthorized' });
      const auth = {
        token,
        clientId: req.user.id,
        scopes: ['mcp'],
        resource: new URL(mcpUrl()),
        extra: { workspaceId: req.tokenWorkspaceId },
      };
      reply.hijack();
      await node(Object.assign(req.raw, { auth }), reply.raw, req.body);
    },
  });

  // ------------------------------------------------------------ OAuth

  app.post('/oauth/register', limited(10), async (req, reply) => {
    try {
      return reply.status(201).header('cache-control', 'no-store').send(await registerClient(req.body));
    } catch (err) {
      return oauthError(reply, err);
    }
  });

  /** For the consent page. Signed-in people only (a session, not an API token). */
  app.get('/oauth/authorize', async (req, reply) => {
    const user = requireUser(req);
    try {
      return await consentInfo(user.id, req.query as AuthorizeParams);
    } catch (err) {
      return oauthError(reply, err);
    }
  });

  app.post('/oauth/authorize', limited(30), async (req, reply) => {
    const user = requireUser(req);
    try {
      return await approve(user.id, (req.body ?? {}) as AuthorizeParams & { workspace_id?: string });
    } catch (err) {
      return oauthError(reply, err);
    }
  });

  app.post('/oauth/deny', async (req, reply) => {
    requireUser(req);
    try {
      return await deny((req.body ?? {}) as AuthorizeParams);
    } catch (err) {
      return oauthError(reply, err);
    }
  });

  app.post('/oauth/token', limited(30), async (req, reply) => {
    try {
      return reply.header('cache-control', 'no-store').send(await exchangeCode((req.body ?? {}) as Record<string, string>));
    } catch (err) {
      return oauthError(reply, err);
    }
  });

  // ------------------------------------------------------------ settings page

  app.get('/w/:ws/assistants', async (req) => {
    const user = requireUser(req);
    const { ws } = parse(z.object({ ws: z.uuid() }), req.params);
    const a = await loadAccess(user.id, ws);
    return { mcpUrl: mcpUrl(), guest: a.isGuest };
  });
}
