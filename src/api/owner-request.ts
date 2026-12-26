import { apiV2, apiV2Raw } from './client';
import { accessTokenOwner } from './access-token-owner';
import { authSessionLifecycle, SessionChangedError } from './session-lifecycle';
import { getStorageItem } from '../utils/storage';

/** Bind deferred UI work to its account before allowing authenticated I/O. */
async function requestForOwner<T>(owner: string, options: RequestInit, send: (token: string) => Promise<T>): Promise<T> {
  const generation = authSessionLifecycle.currentGeneration();
  const token = await getStorageItem('access_token');
  authSessionLifecycle.assertCurrent(generation);
  if (!token || accessTokenOwner(token) !== owner) throw new SessionChangedError();
  if (options.signal?.aborted) throw Object.assign(new Error('Request cancelled.'), { name: 'AbortError' });
  return send(token);
}

export async function apiV2ForOwner<T>(owner: string, path: string, options: RequestInit = {}): Promise<T> {
  return requestForOwner(owner, options, token => apiV2<T>(path, options, token));
}

/** Successful deletes and relationship changes have no JSON envelope. */
export async function changeForOwner(owner: string, path: string, method: 'DELETE' | 'PUT'): Promise<void> {
  const options = { method };
  const { response } = await requestForOwner(owner, options, token => apiV2Raw(path, options, token));
  if (response.status !== 204) throw new Error('The change was not confirmed.');
}
