import { englishDataset, englishRecommendedTransformers, RegExpMatcher } from 'obscenity';
import { sqlClient } from '../db/index.js';

const filter = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

// This is an initial English-language screen. Reports and human review remain
// available for harassment, images, context and languages it cannot recognize.
export function needsRevision(...fields: (string | null | undefined)[]): boolean {
  return fields.some(text => {
    if (!text) return false;
    const normalized = text.normalize('NFKC').replace(/\bbrainfuck\b/gi, ' ');
    return filter.getAllMatches(normalized).some(match => {
      const { phraseMetadata } = englishDataset.getPayloadWithPhraseMetadata(match);
      // A common given name should not exclude someone from the app.
      return phraseMetadata?.originalWord !== 'dick';
    });
  });
}

const reportKinds = ['comment', 'profile', 'board'] as const;
const reportReasons = ['harassment', 'hate', 'spam', 'violence', 'sexual', 'other'] as const;
export type ReportKind = typeof reportKinds[number];
export type ReportReason = typeof reportReasons[number];

export const validKind = (value: unknown): value is ReportKind => reportKinds.some(item => value === item);
export const validReason = (value: unknown): value is ReportReason => reportReasons.some(item => value === item);

export async function reportContent(viewer: string, kind: ReportKind, target: string, reason: ReportReason) {
  return sqlClient.begin(async tx => {
    // Serialize admissions per reporter. The client supplies a reference, never
    // the author identity or the evidence that a reviewer will see.
    const [account] = await tx`SELECT 1 FROM app.users WHERE user_id=${viewer}::uuid AND status='active' FOR UPDATE`;
    if (!account) return 'unavailable';
    const [existing] = await tx`SELECT 1 FROM app.safety_reports WHERE reporter_id=${viewer}::uuid
      AND kind=${kind} AND target_id=${target}::uuid AND status='open'`;
    if (existing) return 'accepted';
    const [limited] = await tx`SELECT 1 FROM app.safety_reports WHERE reporter_id=${viewer}::uuid
      AND created_at > now() - interval '24 hours' LIMIT 1 OFFSET 31`;
    if (limited) return 'limited';

    const content = kind === 'comment'
      ? tx`SELECT user_id,jsonb_build_object('body',body,'repo_id',repo_id) AS evidence
           FROM app.comments WHERE comment_id=${target}::uuid`
      : kind === 'board'
        ? tx`SELECT user_id,jsonb_build_object('name',name,'description',description) AS evidence
             FROM app.boards WHERE board_id=${target}::uuid AND visibility IN ('public','unlisted')`
        : tx`SELECT user_id,jsonb_build_object('name',full_name,'handle',username,'bio',bio,'avatar',avatar_url) AS evidence
             FROM app.users WHERE user_id=${target}::uuid`;
    const [created] = await tx`
      INSERT INTO app.safety_reports(reporter_id,subject_id,kind,target_id,reason,evidence)
      SELECT ${viewer}::uuid,u.user_id,${kind},${target}::uuid,${reason},item.evidence
      FROM (${content}) item JOIN app.users u USING(user_id)
      WHERE u.status='active' AND u.user_id<>${viewer}::uuid
        AND u.user_id NOT IN (SELECT app.social_exclusions(${viewer}::uuid))
      RETURNING report_id`;
    return created ? 'accepted' : 'unavailable';
  });
}
