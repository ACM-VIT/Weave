import { keysetPageQuery, validateKeysetPageResponse, type KeysetPage, type KeysetPageOptions } from './keyset-pagination';
import type { ListDto } from '../models/list';
import { apiV2ForOwner } from './owner-request';
import { mapCollectionList, mapLegacyBoardList } from '../models/list';
import type {
  CollectionListRecord,
  LegacyBoardListRecord,
} from './lists';

export async function getProfileCollections(viewer: string, signal?: AbortSignal) {
  const { items } = await apiV2ForOwner<{ items: CollectionListRecord[] }>(viewer, '/collections', { signal });
  return items.map(mapCollectionList);
}

export type PublicUserProfile = {
  user_id: string;
  username: string;
  full_name: string | null;
  bio: string | null;
  github_handle: string | null;
  avatar_url: string | null;
  followers_count: number;
  following_count: number;
  likes_given_count?: number;
  is_self: boolean;
  viewer_follows_user: boolean;
  topics: string[];
};

export function getPublicUserProfile(
  userId: string,
  viewer: string,
  signal?: AbortSignal,
): Promise<PublicUserProfile> {
  return apiV2ForOwner<PublicUserProfile>(viewer,
    `/users/${encodeURIComponent(userId)}`,
    { signal },
  );
}

/** Public Boards only; owner Collections and unlisted Boards are not discoverable. */
export async function getPublicUserBoardsPage(userId: string, viewer: string,
  options: KeysetPageOptions = {}, signal?: AbortSignal): Promise<KeysetPage<ListDto>> {
  const data = await apiV2ForOwner<KeysetPage<LegacyBoardListRecord>>(viewer,
    `/users/${encodeURIComponent(userId)}/boards?${keysetPageQuery(options)}`, { signal },
  );
  validateKeysetPageResponse(data);
  return { ...data, items: data.items.map(mapLegacyBoardList) };
}
