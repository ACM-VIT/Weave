import 'dotenv/config';
import { setTimeout as delay } from 'node:timers/promises';
import postgres from 'postgres';
import { accountErasureProviders } from '../adapters/accountErasureProviders.js';
import { createAvatarStorageClient } from '../config/supabase.js';
import { MlV2Client } from '../services/mlService.js';
import { processAccountDeletion } from '../workers/accountDeletionWorker.js';

async function main() {
  const url = process.env.ACCOUNT_ERASURE_DATABASE_URL;
  const capability = process.env.ACCOUNT_ERASURE_CAPABILITY;
  if (!url || !capability || capability === process.env.INTERNAL_API_SECRET) {
    throw new Error('Missing dedicated erasure credentials.');
  }
  const providers = accountErasureProviders(
    createAvatarStorageClient(), new MlV2Client(), process.env.PROFILE_AVATAR_BUCKET ?? '', capability,
  );
  const db = postgres(url, { prepare: false, max: 1, connect_timeout: 5,
    connection: { statement_timeout: 10_000, lock_timeout: 3_000 } });
  const shutdown = new AbortController();
  const stop = () => shutdown.abort();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const [role] = await db`SELECT pg_has_role(current_user,'ghsocial_account_erasure','USAGE')
      AND NOT has_table_privilege(current_user,'app.users','DELETE')
      AND NOT has_any_column_privilege(current_user,'app.account_deletions','INSERT')
      AND NOT has_column_privilege(current_user,'app.account_deletions','user_id','UPDATE') AS scoped`;
    if (!role?.scoped) throw new Error('A dedicated erasure worker role is required.');
    do {
      const result = await processAccountDeletion(db, providers);
      if (result !== 'idle') console.info(JSON.stringify({ worker: 'account_deletion', result }));
      if (process.argv.includes('--once')) {
        if (result !== 'complete' && result !== 'idle') process.exitCode = 1;
        return;
      }
      if (result === 'idle') {
        await delay(15_000, undefined, { signal: shutdown.signal }).catch(error => {
          if (!shutdown.signal.aborted) throw error;
        });
      }
    } while (!shutdown.signal.aborted);
  } finally {
    await db.end({ timeout: 5 });
  }
}
main().catch(() => {
  console.error('Account deletion worker stopped. Check configuration, database grants and connectivity.');
  process.exitCode = 1;
});
