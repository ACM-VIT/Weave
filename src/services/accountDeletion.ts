import { accessTokenOwner } from '@/api/access-token-owner';
import { API_URL } from '@/api/config';
import { removeDeletedFeedSessions } from '@/api/feed-sessions';
import { authSessionLifecycle, SessionChangedError } from '@/api/session-lifecycle';
import { retireSessionIfCurrent } from '@/api/session-transitions';
import { getStorageItemStrict } from '@/utils/storage';
import { retireActivityOutbox } from './activityOutboxClient';
import { removeDeletedAccountPins } from './pinnedRepositoryStorage';

export type DeletionReceipt = { requestId: string; generation: number; localCleanupFailed: boolean };

export async function requestAccountDeletion(owner: string, generation: number): Promise<DeletionReceipt | 'reauthenticate' | null> {
  const token = await getStorageItemStrict('access_token');
  authSessionLifecycle.assertCurrent(generation);
  if (!token || accessTokenOwner(token) !== owner) throw new SessionChangedError();

  // Use only this sign-in. A refresh cannot prove recent authentication.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let requestId: unknown;
  try {
    const response = await fetch(`${API_URL}/auth/delete-account`, {
      method: 'POST', credentials: 'omit', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ user_id: owner, confirmation: 'delete' }),
    });
    if (response.status === 401 || response.status === 403) return 'reauthenticate';
    if (response.status !== 202) throw new Error('Account deletion was not confirmed.');
    requestId = (await response.json())?.data?.request_id;
    if (typeof requestId !== 'string' || !requestId) throw new Error('Missing account deletion receipt.');
  } finally {
    clearTimeout(timer);
  }

  // Even if a new viewer signed in during the request, erase only the
  // confirmed owner's data. A late response must never log out that viewer.
  let localCleanupFailed = false;
  let retired = false;
  try {
    retired = await retireSessionIfCurrent(generation);
  } catch {
    retired = authSessionLifecycle.retire(generation);
    localCleanupFailed = true;
  }
  const retiredGeneration = authSessionLifecycle.currentGeneration();
  const cleanup = await Promise.allSettled([
    retireActivityOutbox(owner), removeDeletedAccountPins(owner), removeDeletedFeedSessions(owner),
  ]);
  if (!retired || !authSessionLifecycle.isCurrent(retiredGeneration)) return null;
  return { requestId, generation: retiredGeneration, localCleanupFailed: localCleanupFailed || cleanup.some(result => result.status === 'rejected') };
}
