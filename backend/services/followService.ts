import type { TransactionSql } from 'postgres';
import { sqlClient } from '../db/index.js';

type FollowMutationOptions = {
  followerId: string;
  followingId: string;
  following: boolean;
};

export type FollowMutationResult = {
  changed: boolean;
};

function domainError(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

export function setFollowRelationship(options: FollowMutationOptions): Promise<FollowMutationResult> {
  return sqlClient.begin(tx => changeFollow(tx, options));
}

export async function changeFollow(tx: TransactionSql, {
  followerId,
  followingId,
  following,
}: FollowMutationOptions): Promise<FollowMutationResult> {
  if (followerId === followingId) {
    throw domainError('A user cannot follow themselves.', 400);
  }
  // Lock both user rows in a stable order. This serializes concurrent
  // follow/unfollow requests and keeps the relationship and counters aligned.
  const users = await tx`
    SELECT u.user_id,u.status,(s.user_id IS NOT NULL) AS has_stats
    FROM app.users u
    LEFT JOIN app.user_stats s USING(user_id)
    WHERE u.user_id IN (${followerId}::uuid,${followingId}::uuid)
    ORDER BY u.user_id
    FOR UPDATE OF u
  `;
  const follower = users.find((row) => String(row.user_id) === followerId);
  const target = users.find((row) => String(row.user_id) === followingId);

  if (!follower || (following && follower.status !== 'active')) {
    throw domainError('Your account is not available for follow actions.', 403);
  }
  if (!target || (following && target.status !== 'active')) {
    throw domainError('Target user not found.', 404);
  }
  if (!follower.has_stats || !target.has_stats) {
    throw domainError('User statistics are unavailable.', 500);
  }

  if (following) {
    // Read after acquiring both locks so a concurrent block cannot be missed.
    const [denied] = await tx`
      SELECT 1 FROM app.social_exclusions(${followerId}::uuid) AS hidden(id)
      WHERE id IN (${followingId}::uuid,${followerId}::uuid) LIMIT 1
    `;
    if (denied) throw domainError('Target user not found.', 404);
  }

  const changedRows = following
    ? await tx`
        INSERT INTO app.follows(follower_id,following_id)
        VALUES(${followerId}::uuid,${followingId}::uuid)
        ON CONFLICT DO NOTHING
        RETURNING follower_id
      `
    : await tx`
        DELETE FROM app.follows
        WHERE follower_id=${followerId}::uuid AND following_id=${followingId}::uuid
        RETURNING follower_id
      `;

  if (changedRows.length === 0) return { changed: false };

  const followerStats = await tx`
    UPDATE app.user_stats
    SET following_count=GREATEST(0,following_count+${following ? 1 : -1}),updated_at=now()
    WHERE user_id=${followerId}::uuid
    RETURNING user_id
  `;
  const targetStats = await tx`
    UPDATE app.user_stats
    SET followers_count=GREATEST(0,followers_count+${following ? 1 : -1}),updated_at=now()
    WHERE user_id=${followingId}::uuid
    RETURNING user_id
  `;
  if (followerStats.length !== 1 || targetStats.length !== 1) {
    throw domainError('User statistics could not be updated.', 500);
  }

  // Preserve the current recommendation contract: a changed social graph
  // invalidates only the follower's queued feed. Duplicate requests do not.
  await tx`
    INSERT INTO app.user_feed_state (user_id,feed_version,updated_at)
    VALUES (${followerId}::uuid,2,now())
    ON CONFLICT (user_id) DO UPDATE SET
      feed_version=app.user_feed_state.feed_version+1,
      updated_at=now()
  `;

  return { changed: true };
}

export async function setUserBlock(viewer: string, target: string, blocked: boolean): Promise<void> {
  if (viewer === target) throw domainError('You cannot block yourself.', 400);
  await sqlClient.begin(async tx => {
    const pair = await tx`
      SELECT user_id FROM app.users WHERE user_id IN (${viewer}::uuid,${target}::uuid)
      ORDER BY user_id FOR UPDATE
    `;
    if (pair.length !== 2) throw domainError('User not found.', 404);
    if (!blocked) {
      await tx`DELETE FROM app.user_blocks WHERE blocker_id=${viewer}::uuid AND blocked_id=${target}::uuid`;
      return;
    }
    await tx`INSERT INTO app.user_blocks(blocker_id,blocked_id)
      VALUES (${viewer}::uuid,${target}::uuid) ON CONFLICT DO NOTHING`;
    // Reuse the counter and feed-version transitions in both directions. Unblocking
    // never recreates a relationship on either person's behalf.
    const relationships = await tx`SELECT follower_id,following_id FROM app.follows
      WHERE (follower_id=${viewer}::uuid AND following_id=${target}::uuid)
         OR (follower_id=${target}::uuid AND following_id=${viewer}::uuid)`;
    for (const edge of relationships) {
      await changeFollow(tx, { followerId: edge.follower_id, followingId: edge.following_id, following: false });
    }
  });
}
