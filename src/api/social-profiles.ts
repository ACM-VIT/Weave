import { apiV2ForOwner } from './owner-request';
import type { RepositoryApiPayload } from './repositories';
import { keysetPageQuery, validateKeysetPageResponse, type KeysetPageMetadata, type KeysetPageOptions } from './keyset-pagination';

export type SocialProfile = {
  profile_id: string;
  provider: 'github';
  provider_subject: string | null;
  handle: string;
  display_name: string | null;
  avatar_url: string | null;
  username: string | null;
  bio: string | null;
  github_handle: string | null;
  profile_kind: 'user' | 'organization' | 'unknown';
  claimed_by_user_id: string | null;
  created_at: string;
  followers_count: number;
  following_count: number;
  likes_given_count: number;
  viewer_follows_profile: boolean;
  is_self: boolean;
  repositories: RepositoryApiPayload[];
};

export type SocialProfilePage = SocialProfile & KeysetPageMetadata;

export async function getSocialProfilePage(
  profileId: string,
  viewer: string,
  options: KeysetPageOptions = {},
  signal?: AbortSignal,
): Promise<SocialProfilePage> {
  const data = await apiV2ForOwner<SocialProfilePage>(viewer,
    `/profiles/${encodeURIComponent(profileId)}?${keysetPageQuery(options)}`,
    { signal },
  );
  validateKeysetPageResponse(data, 'repositories');
  return data;
}
