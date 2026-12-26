export type ConnectionIdentity = {
  user_id?: string | null;
  profile_id?: string | null;
};

export type ConnectionFollowState = ConnectionIdentity & {
  viewer_follows_user?: boolean;
  viewer_follows_profile?: boolean;
};

export function connectionIdentity(item: ConnectionIdentity): string | null {
  if (item.profile_id) return `profile:${item.profile_id}`;
  if (item.user_id) return `user:${item.user_id}`;
  return null;
}

export function connectionFollowState(
  item: ConnectionFollowState,
  isViewerFollowingList: boolean,
  override?: boolean,
): { following: boolean; stateKnown: boolean } {
  const serverFollowing = item.profile_id
    ? item.viewer_follows_profile
    : item.viewer_follows_user;

  return {
    following: override ?? (isViewerFollowingList || serverFollowing === true),
    stateKnown: override !== undefined
      || isViewerFollowingList
      || typeof serverFollowing === 'boolean',
  };
}

export function mergeConnectionPages<T extends ConnectionIdentity>(
  pages: readonly { items: T[] }[],
): T[] {
  const seen = new Set<string>();
  const merged: T[] = [];

  for (const page of pages) {
    for (const item of page.items) {
      const identity = connectionIdentity(item);
      if (!identity || seen.has(identity)) continue;
      seen.add(identity);
      merged.push(item);
    }
  }

  return merged;
}
