import type { Sql } from 'postgres';

type FailureStage = 'profile' | 'storage' | 'auth' | 'verification';
export type AccountDeletionResult = 'idle' | 'lost' | 'review' | 'complete' | FailureStage;
export interface ErasureProviders {
  eraseProfile(userId: string, requestId: string): Promise<void>;
  removePhotos(userId: string): Promise<void>;
  deleteIdentity(userId: string): Promise<void>;
  verifyIdentityGone(userId: string): Promise<void>;
}

/**
 * Claim one receipt. No transaction stays open over provider calls. The
 * available time is also the reclaim deadline after a worker exits. Retries
 * use the original request UUID and each step tolerates an already absent item.
 */
export async function processAccountDeletion(sql: Sql, providers: ErasureProviders): Promise<AccountDeletionResult> {
  const [ticket] = await sql`
    WITH ready AS (
      SELECT user_id FROM app.account_deletions
      WHERE status='pending' AND available_at<=clock_timestamp()
      ORDER BY available_at,user_id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE app.account_deletions d SET claim_token=gen_random_uuid(),
      attempts=attempts+1, available_at=clock_timestamp()+interval '4 minutes'
    FROM ready WHERE d.user_id=ready.user_id
    RETURNING d.user_id,d.request_id,d.claim_token,app.requires_retention_review(d.user_id) AS protected`;
  if (!ticket) return 'idle';
  const owner = String(ticket.user_id);
  const claim = String(ticket.claim_token);
  if (ticket.protected) {
    const rows = await sql`UPDATE app.account_deletions SET status='review',last_error='retention',claim_token=NULL
      WHERE user_id=${owner}::uuid AND claim_token=${claim}::uuid RETURNING user_id`;
    return rows.length ? 'review' : 'lost';
  }

  let stage: FailureStage = 'profile';
  try {
    await providers.eraseProfile(owner, String(ticket.request_id));
    stage = 'storage';
    await providers.removePhotos(owner);
    stage = 'auth';
    // Do not start the irreversible cascade on an expired/reassigned lease.
    const [live] = await sql`SELECT user_id FROM app.account_deletions
      WHERE user_id=${owner}::uuid AND claim_token=${claim}::uuid
        AND available_at>clock_timestamp()+interval '30 seconds'`;
    if (!live) return 'lost';
    await providers.deleteIdentity(owner);
    stage = 'verification';
    await providers.verifyIdentityGone(owner);
    const rows = await sql`UPDATE app.account_deletions d
      SET status='complete',completed_at=clock_timestamp(),claim_token=NULL,last_error=NULL
      WHERE d.user_id=${owner}::uuid AND d.claim_token=${claim}::uuid AND d.available_at>clock_timestamp()
        AND NOT EXISTS (SELECT 1 FROM app.users u WHERE u.user_id=d.user_id) RETURNING d.user_id`;
    if (rows.length) return 'complete';
  } catch {
    // Only persist a bounded stage. Provider errors can include personal data.
  }
  const retry = await sql`UPDATE app.account_deletions SET claim_token=NULL,last_error=${stage},
    available_at=clock_timestamp()+make_interval(secs=>least(3600,15*power(2,least(attempts,8))))
    WHERE user_id=${owner}::uuid AND claim_token=${claim}::uuid RETURNING user_id`;
  return retry.length ? stage : 'lost';
}
