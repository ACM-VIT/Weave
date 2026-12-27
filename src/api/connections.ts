import { requestKeysetItems, type KeysetPage, type KeysetPageOptions } from './keyset-pagination';
import { apiV2ForOwner, changeForOwner } from './owner-request';

export type ConnectionType = 'followers' | 'following';

export type ConnectionUser = {
  user_id: string | null;
  profile_id: string | null;
  username: string;
  full_name: string | null;
  avatar_url: string | null;
  created_at: string;
  viewer_follows_user: boolean;
  viewer_follows_profile: boolean;
};

const CONNECTION_PAGE_SIZE = 50;

export async function setFollowing(
  viewer: string,
  target: { userId?: string | null; profileId?: string | null },
  following: boolean,
): Promise<void> {
  const id = target.profileId || target.userId;
  if (!id) throw new Error('This profile is unavailable.');
  const resource = target.profileId ? 'profiles' : 'users';
  await changeForOwner(viewer, `/${resource}/${encodeURIComponent(id)}/follow`, following ? 'PUT' : 'DELETE');
}

export type ConnectionKeysetPage = KeysetPage<ConnectionUser>;

export async function getUserConnectionsPage(
  userId: string, type: ConnectionType, viewer: string,
  options: KeysetPageOptions & { signal?: AbortSignal } = {},
): Promise<ConnectionKeysetPage> {
  return requestKeysetItems<ConnectionUser>(`/users/${encodeURIComponent(userId)}/${type}`,
    { ...options, limit: options.limit ?? CONNECTION_PAGE_SIZE },
    path => apiV2ForOwner<unknown>(viewer, path, { signal: options.signal }));
}
