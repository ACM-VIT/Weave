import type { InfiniteData, QueryClient } from '@tanstack/react-query';

import type { FeedPage } from './feed';
import { apiV2ForOwner, changeForOwner } from './owner-request';
import { authSessionLifecycle } from './session-lifecycle';

export const reasons = {
  harassment: 'Harassment or bullying',
  hate: 'Hate speech',
  spam: 'Spam or scams',
  sexual: 'Sexual content',
  violence: 'Violence or threats',
  other: 'Something else',
} as const;

export type ReportReason = keyof typeof reasons;
export type ReportTarget = { kind: 'comment' | 'profile' | 'board'; id: string };
export type BlockPage = { items: { user_id: string; username: string }[]; next: string | null };
export type Decision = {
  report_id: string;
  kind: ReportTarget['kind'];
  reason: ReportReason;
  reviewed_at: string;
  appeal: 'available' | 'pending' | 'upheld';
};

export function report(viewer: string, target: ReportTarget, reason: ReportReason) {
  return apiV2ForOwner(viewer, '/safety/reports', {
    method: 'POST', body: JSON.stringify({ kind: target.kind, target_id: target.id, reason }),
  });
}

export function blockedPeople(viewer: string, after: string | null, signal: AbortSignal) {
  return apiV2ForOwner<BlockPage>(viewer, '/safety/blocks' + (after ? '?after=' + encodeURIComponent(after) : ''), { signal });
}

export function decisions(viewer: string, signal: AbortSignal) {
  return apiV2ForOwner<{ items: Decision[] }>(viewer, '/safety/decisions', { signal });
}

export function appeal(viewer: string, decision: string, explanation: string) {
  return apiV2ForOwner(viewer, `/safety/decisions/${encodeURIComponent(decision)}/appeal`, {
    method: 'POST', body: JSON.stringify({ explanation }),
  });
}

const socialQueries = new Set([
  'public-user-profile', 'public-profile-lists', 'comments', 'comment-author',
  'board-repositories', 'repository-preview', 'connections', 'explore-search', 'user-follow-state', 'safety-blocks',
]);

export async function changeBlock(client: QueryClient, viewer: string, subject: string, blocked: boolean) {
  const generation = authSessionLifecycle.currentGeneration();
  await changeForOwner(viewer, `/safety/blocks/${encodeURIComponent(subject)}`, blocked ? 'PUT' : 'DELETE');
  authSessionLifecycle.assertCurrent(generation);
  if (blocked) {
    // Strip the product identity without refetching or dropping a durable serve.
    client.setQueryData<InfiniteData<FeedPage>>(['feed', viewer], current => current && ({
      ...current,
      pages: current.pages.map(page => ({
        ...page,
        items: page.items.map(item => item.owner_user_id === subject || item.owner_profile_claimed_user_id === subject
          ? { ...item, owner_user_id: null, owner_profile_id: null, owner_profile_claimed_user_id: null,
              owner_username: null, owner_display_name: null, owner_avatar_url: null, owner_bio: null,
              owner_profile: null, owner_profile_kind: null, viewer_follows_owner: null }
          : item),
      })),
    }));
  }
  // Discard stale pages before refetching so an offline or delayed request
  // cannot keep showing someone just blocked. Preserve local drafts and serves.
  void client.resetQueries({ predicate: ({ queryKey: [key, owner] }) =>
    typeof key === 'string' && socialQueries.has(key) && owner === viewer,
  });
}
