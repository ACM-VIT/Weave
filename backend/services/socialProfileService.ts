import { changeFollow } from './followService.js';
import { sqlClient } from '../db/index.js';
import type postgres from 'postgres';

type TransactionSql = postgres.TransactionSql;

type SocialFollowOptions = {
  followerId: string;
  profileId: string;
  following: boolean;
};

type VerifiedGithubClaim = {
  userId: string;
  githubId: string;
  githubHandle: string;
  displayName?: string | null;
  avatarUrl?: string | null;
};

type GithubProfileIdentity = {
  kind?: 'user' | 'organization';
  githubId: string;
  githubHandle: string;
};

function domainError(message: string, statusCode: number): Error & { statusCode: number } {
  return Object.assign(new Error(message), { statusCode });
}

/** Compare positive GitHub numeric subjects without unbounded numeric casts. */
export function canonicalGithubProfileSubject(subject: string): string {
  if (!/^[0-9]{1,32}$/.test(subject)) throw domainError('Invalid GitHub identity.', 400);
  const canonical = subject.replace(/^0+/, '');
  if (!canonical) throw domainError('Invalid GitHub identity.', 400);
  return canonical;
}

async function bumpFeedVersion(tx: TransactionSql, userId: string): Promise<void> {
  await tx`
    INSERT INTO app.user_feed_state (user_id,feed_version,updated_at)
    VALUES (${userId}::uuid,2,now())
    ON CONFLICT (user_id) DO UPDATE SET
      feed_version=app.user_feed_state.feed_version+1,
      updated_at=now()
  `;
}

export async function setSocialProfileFollowing({
  followerId,
  profileId,
  following,
}: SocialFollowOptions): Promise<{ changed: boolean; claimedUserId: string | null }> {
  return sqlClient.begin(async (tx) => {
    // Lock accounts in the same UUID order as direct follow and block before
    // locking the profile. Reject an ownership change between lookup and lock.
    const [observed] = await tx`
      SELECT claimed_by_user_id FROM app.social_profiles WHERE profile_id=${profileId}::uuid
    `;
    if (!observed) throw domainError('Profile not found.', 404);
    const followers = await tx`
      SELECT u.user_id,u.status,(stats.user_id IS NOT NULL) AS has_stats
      FROM app.users u
      LEFT JOIN app.user_stats stats USING(user_id)
      WHERE u.user_id IN (${followerId}::uuid,${observed.claimed_by_user_id}::uuid)
      ORDER BY u.user_id
      FOR UPDATE OF u
    `;
    const profiles = await tx`
      SELECT profile_id,status,claimed_by_user_id
      FROM app.social_profiles
      WHERE profile_id=${profileId}::uuid
      FOR UPDATE
    `;
    const follower = followers.find(row => row.user_id === followerId);
    const profile = profiles[0];
    if (!follower || follower.status !== 'active') {
      throw domainError('Your account is not available for follow actions.', 403);
    }
    if (!follower.has_stats) throw domainError('User statistics are unavailable.', 500);
    if (!profile || profile.status !== 'active') throw domainError('Profile not found.', 404);

    const claimedUserId = profile.claimed_by_user_id == null
      ? null
      : String(profile.claimed_by_user_id);
    if (claimedUserId !== observed.claimed_by_user_id) {
      throw domainError('Profile changed. Please try again.', 409);
    }

    if (claimedUserId) {
      const result = await changeFollow(tx, { followerId, followingId: claimedUserId, following });
      return { ...result, claimedUserId };
    }
    if (following) {
      const [restricted] = await tx`SELECT 1 FROM app.safety_reports
        WHERE subject_id=${followerId}::uuid AND status='restricted' LIMIT 1`;
      if (restricted) throw domainError('Following is restricted for this account.', 403);
    }
    const changedRows = following
      ? await tx`
          INSERT INTO app.social_profile_follows(follower_id,profile_id)
          VALUES(${followerId}::uuid,${profileId}::uuid)
          ON CONFLICT DO NOTHING RETURNING follower_id
        `
      : await tx`
          DELETE FROM app.social_profile_follows
          WHERE follower_id=${followerId}::uuid AND profile_id=${profileId}::uuid
          RETURNING follower_id
        `;
    if (changedRows.length > 0) {
      await tx`
        UPDATE app.user_stats
        SET following_count=GREATEST(0,following_count+${following ? 1 : -1}),updated_at=now()
        WHERE user_id=${followerId}::uuid
      `;
    }

    if (changedRows.length === 0) return { changed: false, claimedUserId };
    await bumpFeedVersion(tx, followerId);
    return { changed: true, claimedUserId };
  });
}

export async function reconcileGithubProfileForIngestion(
  tx: TransactionSql,
  identity: GithubProfileIdentity,
): Promise<string | null> {
  const githubId = canonicalGithubProfileSubject(identity.githubId);
  const matches = await tx`
    WITH locked AS MATERIALIZED (
      SELECT profile_id,provider_subject,handle,claimed_by_user_id,status,created_at
      FROM app.social_profiles
      WHERE provider='github'
        AND (
          ltrim(provider_subject,'0')=${githubId}
          OR (
            status='active'
            AND lower(handle)=lower(${identity.githubHandle})
          )
        )
      ORDER BY profile_id FOR UPDATE
    )
    SELECT profile_id,provider_subject,handle,claimed_by_user_id,status FROM locked
    ORDER BY (ltrim(provider_subject,'0')=${githubId}) DESC,created_at ASC
  `;
  const identified = matches.filter(
    profile => String(profile.provider_subject ?? '').replace(/^0+/, '') === githubId,
  );
  if (identified.length > 1) {
    throw domainError('This GitHub identity has multiple existing profiles; explicit resolution is required.', 409);
  }
  const affectedFollowerIds = new Set<string>();
  const identifiedHandleCollision = matches.find(
    (profile) =>
      profile.status === 'active'
      && profile.provider_subject != null
      && !identified.includes(profile)
      && String(profile.handle).toLowerCase() === identity.githubHandle.toLowerCase(),
  );
  if (identifiedHandleCollision) {
    const collisionId = String(identifiedHandleCollision.profile_id);
    const collisionFollowers = await tx`
      SELECT follower_id
      FROM app.social_profile_follows
      WHERE profile_id=${collisionId}::uuid
    `;
    for (const relationship of collisionFollowers) {
      affectedFollowerIds.add(String(relationship.follower_id));
    }
    await tx`
      UPDATE app.social_profiles
      SET status='deleted',updated_at=now()
      WHERE profile_id=${collisionId}::uuid
    `;
  }

  let canonical = identified[0] ?? matches.find(
    (profile) =>
      profile.status === 'active'
      && profile.provider_subject == null
      && profile.claimed_by_user_id == null,
  );
  if (!canonical) {
    const inserted = await tx`
      INSERT INTO app.social_profiles(provider,provider_subject,handle,profile_kind)
      VALUES ('github',${githubId},${identity.githubHandle},${identity.kind ?? 'unknown'})
      ON CONFLICT DO NOTHING
      RETURNING profile_id,provider_subject,handle,claimed_by_user_id,status
    `;
    canonical = inserted[0];
    for (const followerId of affectedFollowerIds) {
      await bumpFeedVersion(tx, followerId);
    }
    return canonical ? String(canonical.profile_id) : null;
  }

  const canonicalId = String(canonical.profile_id);
  const duplicateIds = matches
    .filter(
      (profile) =>
        profile.status === 'active'
        && profile.provider_subject == null
        && profile.claimed_by_user_id == null,
    )
    .map((profile) => String(profile.profile_id))
    .filter((profileId) => profileId !== canonicalId);

  if (String(canonical.provider_subject ?? '') !== githubId || canonical.status !== 'active') {
    const canonicalFollowers = await tx`
      SELECT follower_id
      FROM app.social_profile_follows
      WHERE profile_id=${canonicalId}::uuid
    `;
    for (const relationship of canonicalFollowers) {
      affectedFollowerIds.add(String(relationship.follower_id));
    }
  }

  for (const duplicateId of duplicateIds) {
    const duplicateFollowers = await tx`
      SELECT follower_id
      FROM app.social_profile_follows
      WHERE profile_id=${duplicateId}::uuid
    `;
    for (const relationship of duplicateFollowers) {
      affectedFollowerIds.add(String(relationship.follower_id));
    }
    const overlappingFollowers = await tx`
      SELECT duplicate_follow.follower_id
      FROM app.social_profile_follows duplicate_follow
      JOIN app.social_profile_follows canonical_follow
        ON canonical_follow.follower_id=duplicate_follow.follower_id
       AND canonical_follow.profile_id=${canonicalId}::uuid
      WHERE duplicate_follow.profile_id=${duplicateId}::uuid
    `;
    for (const overlap of overlappingFollowers) {
      await tx`
        UPDATE app.user_stats
        SET following_count=GREATEST(0,following_count-1),updated_at=now()
        WHERE user_id=${String(overlap.follower_id)}::uuid
      `;
    }
    await tx`
      UPDATE app.social_profiles canonical
      SET display_name=COALESCE(canonical.display_name,duplicate.display_name),
          avatar_url=COALESCE(canonical.avatar_url,duplicate.avatar_url),
          profile_kind=CASE
            WHEN canonical.profile_kind='unknown' THEN duplicate.profile_kind
            ELSE canonical.profile_kind
          END,
          updated_at=now()
      FROM app.social_profiles duplicate
      WHERE canonical.profile_id=${canonicalId}::uuid
        AND duplicate.profile_id=${duplicateId}::uuid
    `;
    await tx`
      INSERT INTO app.social_profile_follows(follower_id,profile_id,created_at)
      SELECT follower_id,${canonicalId}::uuid,created_at
      FROM app.social_profile_follows
      WHERE profile_id=${duplicateId}::uuid
      ON CONFLICT DO NOTHING
    `;
    await tx`DELETE FROM app.social_profile_follows WHERE profile_id=${duplicateId}::uuid`;
    await tx`DELETE FROM app.social_profiles WHERE profile_id=${duplicateId}::uuid`;
  }

  await tx`
    UPDATE app.social_profiles
    SET provider_subject=${githubId},
        handle=${identity.githubHandle},
        profile_kind=CASE WHEN claimed_by_user_id IS NULL
          THEN COALESCE(${identity.kind ?? null},profile_kind) ELSE profile_kind END,
        status='active',
        updated_at=now()
    WHERE profile_id=${canonicalId}::uuid
  `;
  for (const followerId of affectedFollowerIds) {
    await bumpFeedVersion(tx, followerId);
  }
  return canonicalId;
}

export async function claimVerifiedGithubProfile(
  tx: TransactionSql,
  claim: VerifiedGithubClaim,
): Promise<string> {
  const githubId = canonicalGithubProfileSubject(claim.githubId);
  await tx`
    SELECT pg_advisory_xact_lock(
      hashtextextended(${'github-owner:' + githubId},0)
    )
  `;
  const matches = await tx`
    WITH locked AS MATERIALIZED (
      SELECT profile_id,provider_subject,handle,claimed_by_user_id,created_at
      FROM app.social_profiles
      WHERE provider='github'
        AND (
          ltrim(provider_subject,'0')=${githubId}
          OR (provider_subject IS NULL AND lower(handle)=lower(${claim.githubHandle}))
        )
      ORDER BY profile_id FOR UPDATE
    )
    SELECT profile_id,provider_subject,handle,claimed_by_user_id FROM locked
    ORDER BY (ltrim(provider_subject,'0')=${githubId}) DESC,created_at ASC
  `;
  const identified = matches.filter(
    profile => String(profile.provider_subject ?? '').replace(/^0+/, '') === githubId,
  );
  if (identified.length > 1) {
    throw domainError('This GitHub identity has multiple existing profiles; explicit resolution is required.', 409);
  }
  const claimedByAnother = matches.find((profile) =>
    profile.claimed_by_user_id != null && String(profile.claimed_by_user_id) !== claim.userId
  );
  if (claimedByAnother) {
    throw domainError('This GitHub identity is already claimed by another account.', 409);
  }

  let canonical = identified[0] ?? matches[0];
  if (!canonical) {
    const inserted = await tx`
      INSERT INTO app.social_profiles(
        provider,provider_subject,handle,display_name,avatar_url,profile_kind,claimed_by_user_id
      ) VALUES (
        'github',${githubId},${claim.githubHandle},${claim.displayName ?? null},
        ${claim.avatarUrl ?? null},'user',${claim.userId}::uuid
      )
      RETURNING profile_id,provider_subject,handle,claimed_by_user_id
    `;
    canonical = inserted[0];
  }
  const canonicalId = String(canonical.profile_id);

  for (const duplicate of matches) {
    const duplicateId = String(duplicate.profile_id);
    if (duplicateId === canonicalId) continue;
    const overlappingFollowers = await tx`
      SELECT duplicate_follow.follower_id
      FROM app.social_profile_follows duplicate_follow
      JOIN app.social_profile_follows canonical_follow
        ON canonical_follow.follower_id=duplicate_follow.follower_id
       AND canonical_follow.profile_id=${canonicalId}::uuid
      WHERE duplicate_follow.profile_id=${duplicateId}::uuid
    `;
    for (const overlap of overlappingFollowers) {
      await tx`
        UPDATE app.user_stats
        SET following_count=GREATEST(0,following_count-1),updated_at=now()
        WHERE user_id=${String(overlap.follower_id)}::uuid
      `;
    }
    await tx`
      INSERT INTO app.social_profile_follows(follower_id,profile_id,created_at)
      SELECT follower_id,${canonicalId}::uuid,created_at
      FROM app.social_profile_follows
      WHERE profile_id=${duplicateId}::uuid
      ON CONFLICT DO NOTHING
    `;
    await tx`DELETE FROM app.social_profile_follows WHERE profile_id=${duplicateId}::uuid`;
    await tx`DELETE FROM app.social_profiles WHERE profile_id=${duplicateId}::uuid`;
  }

  await tx`
    UPDATE app.social_profiles
    SET provider_subject=${githubId},
        handle=${claim.githubHandle},
        display_name=COALESCE(${claim.displayName ?? null},display_name),
        avatar_url=COALESCE(${claim.avatarUrl ?? null},avatar_url),
        profile_kind='user',
        claimed_by_user_id=${claim.userId}::uuid,
        status='active',
        updated_at=now()
    WHERE profile_id=${canonicalId}::uuid
  `;

  const externalFollowers = await tx`
    DELETE FROM app.social_profile_follows
    WHERE profile_id=${canonicalId}::uuid
    RETURNING follower_id,created_at
  `;
  const affectedFollowerIds = new Set<string>();
  let insertedCount = 0;
  for (const relationship of externalFollowers) {
    const followerId = String(relationship.follower_id);
    affectedFollowerIds.add(followerId);
    if (followerId === claim.userId) {
      await tx`
        UPDATE app.user_stats
        SET following_count=GREATEST(0,following_count-1),updated_at=now()
        WHERE user_id=${followerId}::uuid
      `;
      continue;
    }
    const inserted = await tx`
      INSERT INTO app.follows(follower_id,following_id,created_at)
      SELECT ${followerId}::uuid,${claim.userId}::uuid,${relationship.created_at}::timestamptz
      WHERE NOT EXISTS (
        SELECT 1 FROM app.social_exclusions(${followerId}::uuid) hidden(id)
        WHERE id IN (${followerId}::uuid,${claim.userId}::uuid)
      )
      ON CONFLICT DO NOTHING RETURNING follower_id
    `;
    if (inserted.length > 0) {
      insertedCount += 1;
    } else {
      // A direct follow already exists or the accounts cannot interact.
      await tx`
        UPDATE app.user_stats
        SET following_count=GREATEST(0,following_count-1),updated_at=now()
        WHERE user_id=${followerId}::uuid
      `;
    }
  }
  if (insertedCount > 0) {
    await tx`
      UPDATE app.user_stats
      SET followers_count=followers_count+${insertedCount},updated_at=now()
      WHERE user_id=${claim.userId}::uuid
    `;
  }
  for (const followerId of affectedFollowerIds) {
    await bumpFeedVersion(tx, followerId);
  }
  return canonicalId;
}
