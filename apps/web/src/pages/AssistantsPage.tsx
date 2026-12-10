import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { useWsId } from '../lib/queries.ts';
import { get } from '../lib/api.ts';

interface Assistants {
  mcpUrl: string;
  guest: boolean;
}

/** Settings → AI assistants: how to connect Claude and other MCP clients. */
export function AssistantsPage() {
  const ws = useWsId();
  const q = useQuery({ queryKey: ['ws', ws, 'assistants'], queryFn: () => get<Assistants>(`/w/${ws}/assistants`) });
  if (!q.data) return <div className="settings muted">Loading…</div>;
  const d = q.data;
  return (
    <div className="settings">
      <h1>AI assistants</h1>
      <p className="muted">
        Connect Claude, or any assistant that speaks MCP, and ask it to find tasks, update them, comment and log time for you. It can only see and
        change what you can.
      </p>
      {d.guest && <p className="error">Guests cannot connect AI assistants.</p>}
      <h2>Server URL</h2>
      <pre className="card-box">{d.mcpUrl}</pre>
      <h2>Claude (web, desktop and mobile)</h2>
      <ol>
        <li>In Claude, open Settings → Connectors and choose Add custom connector.</li>
        <li>Name it Drippy, paste the server URL above, and add it.</li>
        <li>Click Connect, sign in to Drippy if asked, pick this workspace and choose Allow.</li>
      </ol>
      <h2>Claude Code</h2>
      <pre className="card-box">claude mcp add --transport http drippy {d.mcpUrl}</pre>
      <p className="small muted">Then run /mcp in Claude Code and choose Authenticate.</p>
      <h2>Other assistants</h2>
      <p className="small">
        Use the server URL with OAuth sign-in, or send an API token from <Link to={`/w/${ws}/settings/integrations`}>Integrations</Link> as{' '}
        <code>Authorization: Bearer drp_…</code>. Each connection shows up there as an API token; delete it to disconnect.
      </p>
    </div>
  );
}
