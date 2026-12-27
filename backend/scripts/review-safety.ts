import postgres from 'postgres';
import { isValidUuid } from '../utils/validators.js';

// Deliberately separate from both the API pool and internal ML credentials.
// Use an individually attributable database login with moderation grants.
async function main(): Promise<void> {
  const [action = 'queue', id, ...extra] = process.argv.slice(2);
  const url = process.env.SAFETY_REVIEW_DATABASE_URL;
  if (!url) throw new Error('SAFETY_REVIEW_DATABASE_URL is required.');
  if (extra.length || (action === 'queue' ? id !== undefined
    : !['show', 'restrict', 'dismiss', 'restore', 'uphold'].includes(action) || !id || !isValidUuid(id))) {
    throw new Error('Use queue, or show|restrict|dismiss|restore|uphold followed by the report UUID.');
  }
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 5,
    connection: { statement_timeout: 10_000, lock_timeout: 3_000 } });
  try {
    if (action === 'queue') {
      const rows = await sql`
        SELECT r.report_id,r.kind,r.reason,coalesce(a.created_at,r.created_at) AS received_at,
          CASE WHEN a.report_id IS NULL THEN 'report' ELSE 'appeal' END AS queue
        FROM app.safety_reports r LEFT JOIN app.safety_appeals a USING(report_id)
        WHERE r.status='open' OR (r.status='restricted' AND a.report_id IS NOT NULL AND a.reviewed_at IS NULL)
        ORDER BY received_at,r.report_id LIMIT 50`;
      console.log(JSON.stringify(rows));
      return;
    }
    if (action === 'show') {
      const [item] = await sql`
        SELECT r.report_id,r.kind,r.reason,r.evidence,r.status,r.created_at,r.reviewed_at,
          a.explanation,a.created_at AS appealed_at,a.reviewed_at AS appeal_reviewed_at
        FROM app.safety_reports r LEFT JOIN app.safety_appeals a USING(report_id)
        WHERE r.report_id=${id}::uuid`;
      if (!item) throw new Error('Report not found.');
      console.log(JSON.stringify(item));
      return;
    }
    // The pending-state predicates make a second operator's stale action fail.
    await sql.begin(async tx => {
      if (action === 'restrict' || action === 'dismiss') {
        const [decided] = await tx`
          UPDATE app.safety_reports SET status=${action === 'restrict' ? 'restricted' : 'dismissed'},
            reviewed_at=now(),reviewed_by=session_user
          WHERE report_id=${id}::uuid AND status='open' RETURNING report_id`;
        if (!decided) throw new Error('No open report for that ID.');
      } else {
        const [appeal] = await tx`
          UPDATE app.safety_appeals SET reviewed_at=now(),reviewed_by=session_user
          WHERE report_id=${id}::uuid AND reviewed_at IS NULL RETURNING report_id`;
        if (!appeal) throw new Error('No pending appeal for that ID.');
        if (action === 'restore') {
          const [restored] = await tx`UPDATE app.safety_reports SET status='restored'
            WHERE report_id=${id}::uuid AND status='restricted' RETURNING report_id`;
          if (!restored) throw new Error('Decision changed. Review the report again.');
        }
      }
    });
    console.log(JSON.stringify({ report_id: id, action }));
  } finally {
    await sql.end({ timeout: 2 });
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && !('code' in error) ? error.message : 'Moderation operation failed.');
  process.exitCode = 1;
});
