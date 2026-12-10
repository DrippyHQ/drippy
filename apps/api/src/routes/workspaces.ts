import type { FastifyInstance } from 'fastify';
import { createWorkspaceSchema, updateWorkspaceSchema } from '@drippy/shared';
import { access, parse, requireUser } from '../server.ts';
import { createWorkspace, getWorkspace, renameWorkspace } from '../data/workspaces.ts';
import { publish } from '../lib/realtime.ts';
import { HttpError } from '../lib/errors.ts';
import { config } from '../config.ts';

export function workspaceRoutes(app: FastifyInstance) {
  app.post('/workspaces', async (req) => {
    const user = requireUser(req);
    if (config.requireEmailVerification && !user.emailVerified)
      throw new HttpError(403, 'Confirm your email address first. We sent you a link when you signed up.', 'email_unverified');
    const { name } = parse(createWorkspaceSchema, req.body);
    return { workspace: await createWorkspace(user.id, name) };
  });

  /** The workspace plus what the caller may do in it. */
  app.get('/w/:ws', async (req) => {
    const a = await access(req);
    return {
      workspace: await getWorkspace(a.workspaceId),
      me: {
        memberId: a.memberId,
        roleId: a.roleId,
        roleName: a.roleName,
        isGuest: a.isGuest,
        permissions: [...a.permissions],
        /** For guests, the Lists they may edit tasks in; null for members. */
        editableListIds: a.editableListIds ? [...a.editableListIds] : null,
        /** For guests, the Lists they may comment in; null for members. */
        commentableListIds: a.commentableListIds ? [...a.commentableListIds] : null,
      },
    };
  });

  app.patch('/w/:ws', async (req) => {
    const a = await access(req);
    a.require('workspace.manage');
    const { name } = parse(updateWorkspaceSchema, req.body);
    const workspace = await renameWorkspace(a.workspaceId, name);
    await publish({ workspaceId: a.workspaceId, topic: 'structure' });
    return { workspace };
  });
}
