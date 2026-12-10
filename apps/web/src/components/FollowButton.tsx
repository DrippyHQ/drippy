import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, put } from '../lib/api.ts';

interface Followers {
  followers: { userId: string; name: string }[];
  following: boolean;
}

/**
 * Follow or unfollow a task. Followers hear about its comments and status changes;
 * the creator, assignees and commenters follow automatically.
 */
export function FollowButton({ ws, taskId }: { ws: string; taskId: string }) {
  const qc = useQueryClient();
  const key = ['ws', ws, 'followers', taskId];
  const q = useQuery({ queryKey: key, queryFn: () => get<Followers>(`/w/${ws}/tasks/${taskId}/followers`) });
  if (!q.data) return null;
  const { following, followers } = q.data;
  const names = followers.map((f) => f.name).join(', ') || 'Nobody yet';
  return (
    <button
      className={`btn small ${following ? '' : 'ghost'}`}
      aria-pressed={following}
      title={`Followers: ${names}`}
      onClick={async () => qc.setQueryData(key, await put<Followers>(`/w/${ws}/tasks/${taskId}/follow`, { following: !following }))}
    >
      {following ? 'Following' : 'Follow'} · {followers.length}
    </button>
  );
}
