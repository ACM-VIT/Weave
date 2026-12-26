import type { SupabaseClient } from '@supabase/supabase-js';
import type { MlV2Client } from '../services/mlService.js';
import type { ErasureProviders } from '../workers/accountDeletionWorker.js';
import { ownsAvatar } from './supabaseProfileAvatarStorage.js';

export function accountErasureProviders(
  client: SupabaseClient, ml: MlV2Client, bucket: string, capability: string,
): ErasureProviders {
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(bucket) || !/^[a-f0-9]{64}$/.test(capability)) {
    throw new Error('Configure the profile photo bucket and a separate erasure capability.');
  }
  const photos = client.storage.from(bucket);
  return {
    eraseProfile: (userId, requestId) => ml.eraseProfile(userId, requestId, capability),
    async removePhotos(userId) {
      // Account for abandoned uploads as well as the current photo. Bound
      // each claim to one page of removals, then verify the prefix is empty.
      const page = await photos.list(userId, { limit: 100 });
      if (page.error || !Array.isArray(page.data)) throw new Error('Photo listing failed.');
      if (!page.data.length) return;
      const paths = page.data.map(file => `${userId}/${file.name}`);
      if (paths.some(path => !ownsAvatar(userId, path))) throw new Error('Unrecognized photo path.');
      const deleted = await photos.remove(paths);
      if (deleted.error) throw new Error('Photo cleanup failed.');
      const remaining = await photos.list(userId, { limit: 1 });
      if (remaining.error || remaining.data?.length !== 0) throw new Error('Photo cleanup pending.');
    },
    async deleteIdentity(userId) {
      const result = await client.auth.admin.deleteUser(userId);
      if (result.error && result.error.code !== 'user_not_found') throw new Error('Auth removal failed.');
    },
    async verifyIdentityGone(userId) {
      const result = await client.auth.admin.getUserById(userId);
      if (result.error?.status !== 404 || result.error.code !== 'user_not_found') {
        throw new Error('Auth removal unconfirmed.');
      }
    },
  };
}
