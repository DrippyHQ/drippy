import type { FastifyInstance } from 'fastify';
import { access } from '../server.ts';
import { onChange } from '../lib/realtime.ts';

/**
 * One WebSocket per open workspace tab. The server pushes "something changed"
 * events; the client refetches through the normal API, which applies
 * permissions. Guests get the topic only, never ids.
 */
export function liveRoutes(app: FastifyInstance) {
  app.get('/w/:ws/live', { websocket: true }, async (socket, req) => {
    let a;
    try {
      a = await access(req);
    } catch {
      socket.close(4401, 'unauthorized');
      return;
    }
    const off = onChange((ev) => {
      if (ev.workspaceId !== a.workspaceId) return;
      // Inbox events go only to the people they are for.
      if (ev.topic === 'notifications' && !ev.userIds?.includes(a.userId)) return;
      const out = a.isGuest || ev.topic === 'notifications' ? { topic: ev.topic } : ev;
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(out));
    });
    const ping = setInterval(() => socket.readyState === socket.OPEN && socket.ping(), 30_000);
    socket.on('close', () => {
      off();
      clearInterval(ping);
    });
  });
}
