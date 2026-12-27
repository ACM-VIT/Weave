import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Server } from 'node:http';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { gzipSync } from 'node:zlib';
import type { RepositoryReadmeV2 } from '../../contracts/repository.v2.js';

import { sqlClient } from '../../db/index.js';
import { PostgresFeedPersistence } from '../../adapters/postgresFeedPersistence.js';
import { FeedCursorCodec } from '../../services/feedCursor.js';
import { deriveReadmeMediaManifest } from '../../services/readmeMediaManifest.js';

const integration = process.env.RUN_HTTP_INTEGRATION === '1' ? test : test.skip;
const userId = '00000000-0000-4000-8000-000000000201';
const repoId = '00000000-0000-4000-8000-000000000202';
const deferredRepoId = '00000000-0000-4000-8000-000000000212';
const sessionId = '00000000-0000-4000-8000-000000000203';
const spoofOwnerUserId = '00000000-0000-4000-8000-000000000204';
const ownerUserId = '00000000-0000-4000-8000-000000000205';
const ownerProfileId = '00000000-0000-4000-8000-000000000206';
const externalProfileId = '00000000-0000-4000-8000-000000000207';
const ingestionCanonicalProfileId = '00000000-0000-4000-8000-000000000208';
const ingestionDuplicateProfileId = '00000000-0000-4000-8000-000000000209';
const renamedIngestionProfileId = '00000000-0000-4000-8000-000000000210';
const recycledHandleProfileId = '00000000-0000-4000-8000-000000000211';

const fixtureReadme = '# HTTP Repo\n\nComplete README content.\n' + 'Full source documentation. '.repeat(40_000);
const deferredFixtureReadme = '![Screen](https://cdn.example.com/deferred-screen.png)\n'
  + '[Demo](https://cdn.example.com/deferred-demo.mp4)\n\n' + fixtureReadme;
const deferredFixtureManifest = deriveReadmeMediaManifest({
  markdown: deferredFixtureReadme, contentVersion: 1, contentHash: 'http-deferred-fixture',
  context: { fullName: 'owner/deferred-feed-fixture', githubUrl: 'https://github.com/owner/deferred-feed-fixture',
    sourcePath: null, defaultBranch: null, baseUrl: null },
});

async function seed(): Promise<void> {
  await sqlClient`
    TRUNCATE app.account_deletions,app.social_profiles,app.users,app.repos,app.trending_snapshots,
      telemetry.ml_outbox,telemetry.generation_attempts CASCADE
  `;
  await sqlClient`
    INSERT INTO auth.users (id,raw_user_meta_data) VALUES
      (${userId}::uuid,'{}'::jsonb),
      (${spoofOwnerUserId}::uuid,'{}'::jsonb),
      (${ownerUserId}::uuid,'{}'::jsonb)
    ON CONFLICT DO NOTHING
  `;
  await sqlClient`
    INSERT INTO app.users (
      user_id,username,full_name,date_of_birth,github_id,github_handle,github_identity_verified_at,status
    ) VALUES
      (${userId}::uuid,'http_test','Synthetic HTTP Viewer','1990-01-01',NULL,'http-viewer',NULL,'active'),
      (${spoofOwnerUserId}::uuid,'http_spoof',NULL,NULL,NULL,'owner',NULL,'active'),
      (${ownerUserId}::uuid,'http_owner',NULL,NULL,'9001','owner',now(),'active')
  `;
  await sqlClient`INSERT INTO app.user_stats (user_id) VALUES (${userId}::uuid),(${ownerUserId}::uuid)`;
  await sqlClient`INSERT INTO app.user_feed_state (user_id) VALUES (${userId}::uuid)`;
  await sqlClient`
    INSERT INTO app.social_profiles(
      profile_id,provider,provider_subject,handle,profile_kind,claimed_by_user_id
    ) VALUES
      (${ownerProfileId}::uuid,'github','9001','owner','user',${ownerUserId}::uuid),
      (${externalProfileId}::uuid,'github',NULL,'external-owner','organization',NULL)
  `;
  await sqlClient`
    INSERT INTO app.repos (repo_id,github_id,owner_github_id,full_name,owner,name,url,status)
    VALUES (${repoId}::uuid,202,9001,'owner/http-repo','owner','http-repo','https://github.com/owner/http-repo','active')
  `;
  await sqlClient`
    INSERT INTO app.repos (repo_id,github_id,full_name,owner,name,url,status)
    VALUES (${deferredRepoId}::uuid,212,'owner/deferred-feed-fixture','owner','deferred-feed-fixture',
      'https://github.com/owner/deferred-feed-fixture','active')
  `;
  await sqlClient`
    INSERT INTO app.repo_content (
      repo_id,content_hash,description,readme,readme_source_path,
      readme_default_branch,readme_base_url,primary_language,languages
    ) VALUES (
      ${repoId}::uuid,'http-test','repo',${fixtureReadme},
      'docs/README.md','main','https://raw.githubusercontent.com/owner/http-repo/refs/heads/main/docs/',
      'TypeScript','["TypeScript","SQL"]'::jsonb
    )
  `;
  await sqlClient`INSERT INTO app.repo_content(repo_id,content_hash,description,readme,content_version,readme_media_manifest)
    VALUES(${deferredRepoId}::uuid,'http-deferred-fixture','Deferred feed fixture',${deferredFixtureReadme},1,
      ${JSON.stringify(deferredFixtureManifest)}::jsonb)`;
  await sqlClient`INSERT INTO app.repo_engagement (repo_id) VALUES (${repoId}::uuid)`;
  await sqlClient`INSERT INTO app.repo_engagement (repo_id) VALUES (${deferredRepoId}::uuid)`;
  await sqlClient`
    INSERT INTO app.repo_stat_snapshots (
      repo_id,star_count,fork_count,open_issues_count,observed_at
    ) VALUES (${repoId}::uuid,12,3,2,now())
  `;
  const [topic] = await sqlClient`
    INSERT INTO app.topics(slug,display_name) VALUES('phase-two','Phase Two')
    ON CONFLICT(slug) DO UPDATE SET display_name=EXCLUDED.display_name
    RETURNING topic_id
  `;
  await sqlClient`
    INSERT INTO app.repo_topics(repo_id,topic_id)
    VALUES(${repoId}::uuid,${String(topic.topic_id)}::bigint)
  `;
  await sqlClient`
    INSERT INTO app.repo_card_summaries(
      repo_id,content_version,prompt_version,model_version,format_version,
      summary,highlights,source,active
    ) VALUES(
      ${repoId}::uuid,1,'repo-card-summary-v1','http-summary-v1','repo-card-summary-json-v1',
      'Concise generated repository summary.','["Internal navigation"]'::jsonb,'generated',true
    )
  `;
  await sqlClient`
    INSERT INTO app.trending_snapshots (snapshot_id,period,source,computed_at,complete,active,activated_at)
    VALUES ('00000000-0000-4000-8000-000000000204','daily','http',now(),true,true,now())
  `;
  await sqlClient`
    INSERT INTO app.trending_snapshot_items (snapshot_id,position,repo_id)
    VALUES ('00000000-0000-4000-8000-000000000204',0,${repoId}::uuid)
  `;
}

integration('registered v2 HTTP paths complete controlled integration flows', async t => {
  Object.assign(process.env, {
    DB_SCHEMA_V2_READS: 'true',
    DB_SCHEMA_V2_WRITES: 'true',
    FEED_V2: 'true',
    FEED_RESERVATIONS: 'true',
    ML_V2_RECOMMENDATIONS: 'false',
    // The HTTP suite verifies durable outbox writes, not live ML delivery/health.
    ML_FEEDBACK_OUTBOX: 'false',
    ML_QDRANT_ONLY: 'true',
    TRENDING_FALLBACK: 'true',
  });
  const [{ default: app }, { default: redisClient }, { getApplicationRuntime }] = await Promise.all([
    import('../../app.js'), import('../../config/redis.js'), import('../../runtime/applicationRuntime.js'),
  ]);
  await seed();
  await redisClient.flushdb();
  const feedPersistence = new PostgresFeedPersistence();
  await sqlClient`
    INSERT INTO app.follows (follower_id,following_id)
    VALUES (${userId}::uuid,${spoofOwnerUserId}::uuid)
  `;
  assert.deepEqual(
    await feedPersistence.listFollowedRepositoryIds(userId, 10),
    [],
    'an unverified application profile must never impersonate a GitHub repository owner',
  );
  await sqlClient`
    DELETE FROM app.follows
    WHERE follower_id=${userId}::uuid AND following_id=${spoofOwnerUserId}::uuid
  `;
  const server: Server = await new Promise((resolve) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('HTTP integration server did not bind');
  const base = `http://127.0.0.1:${address.port}`;
  const token = jwt.sign({ userId, email: 'test@example.com' }, process.env.JWT_SECRET!);
  const authHeaders = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
  // Recommendation fixtures belong to this isolated HTTP test, never the live catalogue.
  const seedRecommendation = async (candidateRepoId = repoId) => getApplicationRuntime().queue.replace(
    userId, await feedPersistence.getFeedVersion(userId),
    [{repo_id:candidateRepoId,score:1,source:'semantic',model_version:'http-test-model',summary_id:null}],600,
  );
  try {
    const codec = new FeedCursorCodec(process.env.JWT_SECRET);
    for (const [cursor, expectedCode] of [
      [codec.encode({ user_id: userId, session_id: sessionId, feed_version: '0', offset: 0 }), 'FEED_CURSOR_STALE'],
      [codec.encode({ user_id: ownerUserId, session_id: sessionId, feed_version: '0', offset: 0 }), undefined],
      ['malformed', undefined],
    ] as const) {
      const rejected = await fetch(`${base}/api/v2/feed`, { method: 'POST', headers: authHeaders,
        body: JSON.stringify({ feed_request_id: crypto.randomUUID(), session_id: sessionId, limit: 10, cursor }) });
      assert.equal(rejected.status, 400);
      assert.equal(((await rejected.json()) as { code?: string }).code, expectedCode);
    }
    const publicShare = await fetch(`${base}/api/v2/repositories/${repoId}/share`);
    assert.equal(publicShare.status, 200);
    const publicShareData = (await publicShare.json()) as { data: { full_name: string; url: string } };
    assert.equal(publicShareData.data.full_name, 'owner/http-repo');
    assert.equal(publicShareData.data.url, 'https://github.com/owner/http-repo');

    const spoofHandle = await fetch(`${base}/api/v2/users/me`, {
      method: 'PATCH', headers: authHeaders, body: JSON.stringify({ github_handle: 'owner' }),
    });
    assert.equal(spoofHandle.status, 400);

    const unavailable = await fetch(`${base}/api/v2/feed`, {
      method:'POST',headers:authHeaders,body:JSON.stringify({
        feed_request_id:crypto.randomUUID(),session_id:sessionId,limit:10,cursor:null,
      }),
    });
    assert.equal(unavailable.status,503,'Missing ML generations must not invent personalized recommendations');
    await seedRecommendation();
    const feedRequestId = crypto.randomUUID();
    const inlineStartedAt = process.hrtime.bigint();
    const feed = await fetch(`${base}/api/v2/feed`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-request-id': 'http-integration' },
      body: JSON.stringify({ feed_request_id: feedRequestId, session_id: sessionId, limit: 10, cursor: null }),
    });
    assert.equal(feed.status, 200);
    assert.equal(feed.headers.get('x-request-id'), 'http-integration');
    assert.equal(feed.headers.get('content-encoding'), null,
      'Express serves this local JSON response without HTTP compression');
    const inlineBodyText = await feed.text();
    const inlineElapsedMs = Number(process.hrtime.bigint() - inlineStartedAt) / 1_000_000;
    const inlineResponseBytes = Buffer.byteLength(inlineBodyText);
    const inlineGzip6Bytes = gzipSync(Buffer.from(inlineBodyText), { level: 6 }).byteLength;
    const served = JSON.parse(inlineBodyText) as {
      serve_id: string;
      source: string;
      items: Array<{
        repo_id: string;
        repository: {
          owner_user_id: string | null;
          owner_profile_id: string | null;
          viewer_follows_owner: boolean;
          summary_prompt_version: string | null;
          readme_source_path: string | null;
          readme_base_url: string | null;
          content_version: number;
          content_hash: string;
          readme_available: boolean;
          readme_md: string | null;
        };
      }>;
    };
    assert.equal(served.source, 'personalized');
    assert.deepEqual(served.items.map((item) => item.repo_id), [repoId]);
    assert.equal(served.items[0].repository.owner_user_id, ownerUserId);
    assert.equal(served.items[0].repository.owner_profile_id, ownerProfileId);
    assert.equal(served.items[0].repository.viewer_follows_owner, false);
    assert.equal(served.items[0].repository.summary_prompt_version, 'repo-card-summary-v1');
    assert.equal(served.items[0].repository.readme_source_path, 'docs/README.md');
    assert.equal(
      served.items[0].repository.readme_base_url,
      'https://raw.githubusercontent.com/owner/http-repo/refs/heads/main/docs/',
    );
    assert.equal(served.items[0].repository.content_version, 1);
    assert.equal(served.items[0].repository.content_hash, 'http-test');
    assert.equal(served.items[0].repository.readme_available, true);
    assert.equal(served.items[0].repository.readme_md, fixtureReadme,
      'the default legacy mode retains the exact inline README');

    await seedRecommendation(deferredRepoId);
    const deferredFeedRequestId = crypto.randomUUID();
    const deferredStartedAt = process.hrtime.bigint();
    const deferredFeed = await fetch(`${base}/api/v2/feed`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ feed_request_id: deferredFeedRequestId, session_id: sessionId,
        limit: 10, cursor: null, readme_mode: 'deferred' }),
    });
    assert.equal(deferredFeed.status, 200);
    assert.equal(deferredFeed.headers.get('content-encoding'), null,
      'Express serves this local JSON response without HTTP compression');
    const deferredBodyText = await deferredFeed.text();
    const deferredElapsedMs = Number(process.hrtime.bigint() - deferredStartedAt) / 1_000_000;
    const deferredResponseBytes = Buffer.byteLength(deferredBodyText);
    const deferredGzip6Bytes = gzipSync(Buffer.from(deferredBodyText), { level: 6 }).byteLength;
    const deferredServed = JSON.parse(deferredBodyText) as {
      serve_id: string;
      items: Array<{
        repo_id: string;
        position: number;
        repository: {
          readme_md?: string | null;
          content_version: number;
          content_hash: string;
          readme_available: boolean;
          readme_media_manifest: {
            schema_version: number;
            content_version: number;
            content_hash: string;
            readme_available: boolean;
            representation: string;
            poster: { alt: string; url: string } | null;
            images: Array<{ alt: string; url: string }>;
            videos: string[];
          } | null;
        };
      }>;
    };
    assert.deepEqual(deferredServed.items.map(item => item.repo_id), [deferredRepoId]);
    const deferredProjection = deferredServed.items[0].repository;
    assert.equal('readme_md' in deferredProjection, false,
      'deferred feed omits canonical Markdown at the HTTP boundary');
    assert.equal(deferredProjection.content_version, 1);
    assert.equal(deferredProjection.content_hash, 'http-deferred-fixture');
    assert.equal(deferredProjection.readme_available, true);
    const deferredManifest = deferredProjection.readme_media_manifest;
    assert.ok(deferredManifest);
    assert.equal(deferredManifest.schema_version, 2);
    assert.equal(deferredManifest.representation, 'deferred');
    assert.equal(deferredManifest.content_version, deferredProjection.content_version);
    assert.equal(deferredManifest.content_hash, deferredProjection.content_hash);
    assert.equal(deferredManifest.readme_available, true);
    assert.ok(deferredManifest.poster);
    assert.ok(deferredManifest.images.length > 0);
    assert.ok(deferredManifest.videos.length > 0);
    const deferredPosition = deferredServed.items[0].position;

    const deferredReplaySamplesMs: number[] = [];
    for (let replayIndex = 0; replayIndex < 5; replayIndex += 1) {
      const replayStartedAt = process.hrtime.bigint();
      const replay = await fetch(`${base}/api/v2/feed`, {
        method: 'POST', headers: authHeaders,
        body: JSON.stringify({ feed_request_id: deferredFeedRequestId, session_id: sessionId,
          limit: 10, cursor: null, readme_mode: 'inline' }),
      });
      assert.equal(replay.status, 200);
      const replayText = await replay.text();
      deferredReplaySamplesMs.push(Number(process.hrtime.bigint() - replayStartedAt) / 1_000_000);
      const replayBody = JSON.parse(replayText) as typeof deferredServed;
      assert.equal(replayBody.serve_id, deferredServed.serve_id);
      assert.equal('readme_md' in replayBody.items[0].repository, false,
        'same-request replay retains the originally stored deferred representation');
    }

    const changedDeferredReadme = '# Updated deferred fixture\n\nThe current canonical version has no media manifest yet.\n';
    await sqlClient`UPDATE app.repo_content
      SET content_version=2,content_hash='http-deferred-next',readme=${changedDeferredReadme}
      WHERE repo_id=${deferredRepoId}::uuid`;
    const staleManifestReplay = await fetch(`${base}/api/v2/feed`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ feed_request_id: deferredFeedRequestId, session_id: sessionId,
        limit: 10, cursor: null, readme_mode: 'deferred' }),
    });
    assert.equal(staleManifestReplay.status, 200);
    const staleManifestReplayBody = JSON.parse(await staleManifestReplay.text()) as typeof deferredServed;
    assert.equal(staleManifestReplayBody.serve_id, deferredServed.serve_id,
      'stale-manifest recovery replays the original durable serve');
    assert.equal(staleManifestReplayBody.items[0].repo_id, deferredRepoId);
    assert.equal(staleManifestReplayBody.items[0].position, deferredPosition);
    assert.equal(staleManifestReplayBody.items[0].repository.content_version, 2);
    assert.equal(staleManifestReplayBody.items[0].repository.content_hash, 'http-deferred-next');
    assert.equal(staleManifestReplayBody.items[0].repository.readme_md, changedDeferredReadme,
      'deferred replay returns current canonical bytes when its media identity is stale');
    assert.equal(staleManifestReplayBody.items[0].repository.readme_available, true);
    assert.equal(staleManifestReplayBody.items[0].repository.readme_media_manifest, null,
      'a stale manifest is never published as current media metadata');
    const deferredServeRows = await sqlClient`
      SELECT readme_mode FROM telemetry.feed_serves WHERE feed_request_id=${deferredFeedRequestId}::uuid
    `;
    assert.equal(deferredServeRows.length, 1, 'replay fallback does not create a second durable serve');
    assert.equal(deferredServeRows[0].readme_mode, 'deferred');
    const sortedDeferredReplayMs = [...deferredReplaySamplesMs].sort((left, right) => left - right);
    const deferredReplayP50Ms = sortedDeferredReplayMs[Math.floor(sortedDeferredReplayMs.length * 0.5)];
    const deferredReplayP95Ms = sortedDeferredReplayMs[Math.ceil(sortedDeferredReplayMs.length * 0.95) - 1];
    console.log('HTTP_README_FEED_MEASURE', JSON.stringify({
      loopback: true,
      contentEncoding: { inline: feed.headers.get('content-encoding'), deferred: deferredFeed.headers.get('content-encoding') },
      inline: { responseBytes: inlineResponseBytes, gzip6Bytes: inlineGzip6Bytes, roundTripMs: inlineElapsedMs },
      deferred: { responseBytes: deferredResponseBytes, gzip6Bytes: deferredGzip6Bytes, roundTripMs: deferredElapsedMs },
      deferredReplay: { samples: deferredReplaySamplesMs.length, p50Ms: deferredReplayP50Ms, p95Ms: deferredReplayP95Ms },
    }));
    await sqlClient`UPDATE app.repos SET status='archived' WHERE repo_id=${deferredRepoId}::uuid`;

    await sqlClient`
      UPDATE telemetry.feed_serve_items SET summary_id=NULL
      WHERE serve_id=${served.serve_id}::uuid
    `;
    const replayWithLegacyMissingSummary = await feedPersistence.getServeByRequest(userId, feedRequestId);
    assert.match(replayWithLegacyMissingSummary?.items[0].summary_id ?? '', /^[0-9a-f-]{36}$/);
    assert.equal(
      replayWithLegacyMissingSummary?.items[0].repository.summary,
      'Concise generated repository summary.',
    );

    const interaction = await fetch(`${base}/api/v2/interactions/batch`, {
      method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ events: [{
        event_id: crypto.randomUUID(), schema_version: 2, session_id: sessionId, serve_id: served.serve_id,
        repo_id: repoId, position: 0, event_type: 'like', dwell_ms: null,
        client_occurred_at: new Date().toISOString(), context: {},
      }] }),
    });
    assert.equal(interaction.status, 202);
    assert.equal(Number((await sqlClient`SELECT count(*) AS count FROM telemetry.ml_outbox`)[0].count), 1);

    const unauthenticatedDetail = await fetch(`${base}/api/v2/repositories/${repoId}`);
    assert.equal(unauthenticatedDetail.status, 401);
    const repositoryDetail = await fetch(`${base}/api/v2/repositories/${repoId}`, { headers: authHeaders });
    assert.equal(repositoryDetail.status, 200);
    const repositoryDetailData = (await repositoryDetail.json()) as {
      data: {
        repo_id: string;
        github_id: string;
        full_name: string;
        owner_user_id: string | null;
        owner_profile_id: string | null;
        owner_display_name: string | null;
        description: string | null;
        summary: string | null;
        summary_highlights: string[];
        summary_prompt_version: string | null;
        summary_format_version: string | null;
        summary_source: string | null;
        readme: string | null;
        readme_md: string | null;
        readme_source_path: string | null;
        readme_default_branch: string | null;
        readme_base_url: string | null;
        languages: string[];
        topics: string[];
        star_count: number;
        fork_count: number;
        open_issues_count: number;
        viewer_reaction: 'like' | 'dislike' | null;
        viewer_saved: boolean;
        selected_list_ids: string[];
      };
    };
    assert.equal(repositoryDetailData.data.repo_id, repoId);
    assert.equal(repositoryDetailData.data.github_id, '202');
    assert.equal(repositoryDetailData.data.full_name, 'owner/http-repo');
    assert.equal(repositoryDetailData.data.owner_user_id, ownerUserId);
    assert.equal(repositoryDetailData.data.owner_profile_id, ownerProfileId);
    assert.equal(repositoryDetailData.data.owner_display_name, 'owner');
    assert.equal(repositoryDetailData.data.description, 'repo');
    assert.equal(repositoryDetailData.data.summary, 'Concise generated repository summary.');
    assert.deepEqual(repositoryDetailData.data.summary_highlights, ['Internal navigation']);
    assert.equal(repositoryDetailData.data.summary_prompt_version, 'repo-card-summary-v1');
    assert.equal(repositoryDetailData.data.summary_format_version, 'repo-card-summary-json-v1');
    assert.equal(repositoryDetailData.data.summary_source, 'generated');
    assert.equal(repositoryDetailData.data.readme_md, fixtureReadme, 'Detail retains the entire million-character document');
    assert.equal(repositoryDetailData.data.readme, fixtureReadme);
    assert.equal('readme_available' in repositoryDetailData.data, false, 'Legacy full projection remains unchanged');
    assert.equal(repositoryDetailData.data.readme_source_path, 'docs/README.md');
    assert.equal(repositoryDetailData.data.readme_default_branch, 'main');
    assert.equal(
      repositoryDetailData.data.readme_base_url,
      'https://raw.githubusercontent.com/owner/http-repo/refs/heads/main/docs/',
    );
    assert.deepEqual(repositoryDetailData.data.languages, ['TypeScript', 'SQL']);
    assert.deepEqual(repositoryDetailData.data.topics, ['phase-two']);
    assert.equal(repositoryDetailData.data.star_count, 12);
    assert.equal(repositoryDetailData.data.fork_count, 3);
    assert.equal(repositoryDetailData.data.open_issues_count, 2);
    assert.equal(repositoryDetailData.data.viewer_reaction, 'like');
    assert.equal(repositoryDetailData.data.viewer_saved, false);
    assert.deepEqual(repositoryDetailData.data.selected_list_ids, []);

    {
      // Metadata arrives without transferring either full-body compatibility alias.
      const metadataResponse = await fetch(`${base}/api/v2/repositories/${repoId}?projection=metadata`, { headers: authHeaders });
      assert.equal(metadataResponse.status, 200);
      const metadataText = await metadataResponse.text();
      const metadata = JSON.parse(metadataText).data;
      assert.equal(metadata.readme, null);
      assert.equal(metadata.readme_md, null);
      assert.equal(metadata.readme_available, true);
      assert.equal(metadata.content_version, 1);
      assert.equal(metadata.content_hash, 'http-test');
      assert.equal(metadata.summary, repositoryDetailData.data.summary);
      assert.equal(metadata.owner_user_id, ownerUserId);
      assert.equal(metadata.viewer_reaction, 'like');
      assert.ok(Buffer.byteLength(metadataText) < Buffer.byteLength(fixtureReadme) / 100);
      const readmeUrl = `${base}/api/v2/repositories/${repoId}/readme`;
      assert.equal((await fetch(readmeUrl)).status, 401);
      for (const query of ['', '?content_version=0', '?content_version=1.5', '?content_version=2147483648']) {
        assert.equal((await fetch(readmeUrl + query, { headers: authHeaders })).status, 400);
      }
      const bodyResponse = await fetch(`${readmeUrl}?content_version=1`, { headers: authHeaders });
      assert.equal(bodyResponse.status, 200);
      const body = ((await bodyResponse.json()) as {data: RepositoryReadmeV2}).data;
      assert.equal(body.readme_md, fixtureReadme);
      assert.equal('readme' in body, false, 'Deferred document has one body field');
      assert.equal(body.repo_id, repoId);
      assert.equal(body.content_hash, metadata.content_hash);
      assert.equal(body.content_version, metadata.content_version);
      assert.equal(body.readme_available, true);
      assert.equal(body.readme_source_path, repositoryDetailData.data.readme_source_path);
      assert.equal(body.readme_base_url, repositoryDetailData.data.readme_base_url);
      // A newer canonical document must never be published under the old cache identity.
      await sqlClient`UPDATE app.repo_content SET content_version=2,content_hash='http-next',readme='# New document' WHERE repo_id=${repoId}::uuid`;
      const changedResponse = await fetch(`${readmeUrl}?content_version=1`, { headers: authHeaders });
      assert.equal(changedResponse.status, 409);
      const changed = (await changedResponse.json()) as {code: string};
      assert.equal(changed.code, 'README_VERSION_CHANGED');
      assert.equal('data' in changed, false);
      await sqlClient`UPDATE app.repo_content SET readme=NULL WHERE repo_id=${repoId}::uuid`;
      const absent = await fetch(`${readmeUrl}?content_version=2`, { headers: authHeaders });
      assert.equal(absent.status, 200);
      const absentBody = ((await absent.json()) as {data: RepositoryReadmeV2}).data;
      assert.equal(absentBody.readme_available, false);
      assert.equal(absentBody.readme_md, null);
      const absentMetadata = await fetch(`${base}/api/v2/repositories/${repoId}?projection=metadata`, { headers: authHeaders });
      assert.equal(((await absentMetadata.json()) as {data: {readme_available: boolean}}).data.readme_available, false);
      await sqlClient`UPDATE app.repos SET status='blocked' WHERE repo_id=${repoId}::uuid`;
      assert.equal((await fetch(`${readmeUrl}?content_version=2`, { headers: authHeaders })).status, 404);
      assert.equal((await fetch(`${base}/api/v2/repositories/${repoId}?projection=metadata`, { headers: authHeaders })).status, 404);
      await sqlClient`UPDATE app.repos SET status='active' WHERE repo_id=${repoId}::uuid`;
      await sqlClient`UPDATE app.repo_content SET content_version=1,content_hash='http-test',readme=${fixtureReadme} WHERE repo_id=${repoId}::uuid`;

    }

    type ViewerAwareRepositoryListItem = {
      repo_id: string;
      summary: string | null;
      summary_prompt_version: string | null;
      summary_source: string | null;
      readme_source_path: string | null;
      readme_default_branch: string | null;
      readme_base_url: string | null;
      languages: string[];
      topics: string[];
      viewer_reaction: 'like' | 'dislike' | null;
      viewer_saved: boolean;
      selected_list_ids: string[];
    };
    const exploreRepositories = await fetch(
      `${base}/api/v2/repositories?limit=25&offset=0`,
      { headers: authHeaders },
    );
    assert.equal(exploreRepositories.status, 200);
    const exploreItem = ((await exploreRepositories.json()) as {
      data: { items: ViewerAwareRepositoryListItem[] };
    }).data.items[0];
    assert.equal(exploreItem.repo_id, repoId);
    assert.equal(exploreItem.summary, 'Concise generated repository summary.');
    assert.equal('readme_md' in exploreItem, false, 'Card lists fetch full README only through detail');
    assert.ok(Buffer.byteLength(JSON.stringify(exploreItem)) < 20_000, 'Card size stays bounded by metadata despite a million-character README');
    assert.equal(exploreItem.summary_prompt_version, 'repo-card-summary-v1');
    assert.equal(exploreItem.summary_source, 'generated');
    assert.equal(exploreItem.readme_source_path, 'docs/README.md');
    assert.equal(exploreItem.readme_default_branch, 'main');
    assert.equal(exploreItem.readme_base_url, 'https://raw.githubusercontent.com/owner/http-repo/refs/heads/main/docs/');
    assert.deepEqual(exploreItem.languages, ['TypeScript', 'SQL']);
    assert.deepEqual(exploreItem.topics, ['phase-two']);
    assert.equal(exploreItem.viewer_reaction, 'like');
    assert.equal(exploreItem.viewer_saved, false);
    assert.deepEqual(exploreItem.selected_list_ids, []);

    const trendingRepositories = await fetch(
      `${base}/api/v2/repositories/trending?period=daily`,
      { headers: authHeaders },
    );
    assert.equal(trendingRepositories.status, 200);
    const trendingItem = ((await trendingRepositories.json()) as {
      data: { items: ViewerAwareRepositoryListItem[] };
    }).data.items[0];
    assert.equal(trendingItem.repo_id, repoId);
    assert.equal(trendingItem.summary, 'Concise generated repository summary.');
    assert.equal('readme_md' in trendingItem, false, 'Trending cards load full README only on detail');
    assert.equal(trendingItem.summary_prompt_version, 'repo-card-summary-v1');
    assert.equal(trendingItem.readme_source_path, 'docs/README.md');
    assert.deepEqual(trendingItem.languages, ['TypeScript', 'SQL']);
    assert.deepEqual(trendingItem.topics, ['phase-two']);
    assert.equal(trendingItem.viewer_reaction, 'like');
    assert.equal(trendingItem.viewer_saved, false);
    assert.deepEqual(trendingItem.selected_list_ids, []);
    const trendingEtag=trendingRepositories.headers.get('etag')!;
    const unchangedTrending=await fetch(`${base}/api/v2/repositories/trending?period=daily`,{
      headers:{...authHeaders,'if-none-match':trendingEtag,'cache-control':'max-age=0'},
    });
    assert.equal(unchangedTrending.status,304);
    const anotherTrendingViewer=await fetch(`${base}/api/v2/repositories/trending?period=daily`,{
      headers:{authorization:`Bearer ${jwt.sign({userId:ownerUserId},process.env.JWT_SECRET!)}`,'if-none-match':trendingEtag},
    });
    assert.equal(anotherTrendingViewer.status,200,'Viewer state must participate in conditional response validation');
    const anotherTrendingItem=((await anotherTrendingViewer.json()) as {data:{items:ViewerAwareRepositoryListItem[]}}).data.items[0];
    assert.equal(anotherTrendingItem.viewer_reaction,null,'The shared public cache must never leak another viewer reaction');
    assert.equal('readme_md' in anotherTrendingItem,false);

    const feedVersionBeforeFollow = BigInt((await sqlClient`
      SELECT feed_version FROM app.user_feed_state WHERE user_id=${userId}::uuid
    `)[0].feed_version);
    const follow = await fetch(`${base}/api/v2/users/${ownerUserId}/follow`, {
      method: 'PUT', headers: authHeaders,
    });
    assert.equal(follow.status, 204);
    const duplicateFollow = await fetch(`${base}/api/v2/users/${ownerUserId}/follow`, {
      method: 'PUT', headers: authHeaders,
    });
    assert.equal(duplicateFollow.status, 204);
    const feedVersionAfterFollow = BigInt((await sqlClient`
      SELECT feed_version FROM app.user_feed_state WHERE user_id=${userId}::uuid
    `)[0].feed_version);
    assert.equal(feedVersionAfterFollow, feedVersionBeforeFollow + 1n);
    await sqlClient`
      UPDATE app.users SET github_handle='renamed-owner' WHERE user_id=${ownerUserId}::uuid
    `;
    await sqlClient`
      UPDATE app.repos
      SET owner='renamed-owner'
      WHERE repo_id=${repoId}::uuid
    `;
    await sqlClient`
      UPDATE app.users SET github_id='9002',github_handle='owner',github_identity_verified_at=now()
      WHERE user_id=${spoofOwnerUserId}::uuid
    `;

    const renamedSocialProfile = await fetch(`${base}/api/v2/profiles/${ownerProfileId}`, {
      headers: authHeaders,
    });
    assert.equal(renamedSocialProfile.status, 200);
    const renamedSocialProfileData = (await renamedSocialProfile.json()) as {
      data: { repositories: Array<{ repo_id: string }> };
    };
    assert.deepEqual(
      renamedSocialProfileData.data.repositories.map((repository) => repository.repo_id),
      [repoId],
      'GitHub owner IDs keep profile repositories connected after a handle rename',
    );

    const ownerProfile = await fetch(`${base}/api/v2/users/${ownerUserId}`, {
      headers: authHeaders,
    });
    assert.equal(ownerProfile.status, 200);
    const ownerProfileData = (await ownerProfile.json()) as {
      data: {
        user_id: string;
        is_self: boolean;
        viewer_follows_user: boolean;
        followers_count: number;
      };
    };
    assert.equal(ownerProfileData.data.user_id, ownerUserId);
    assert.equal(ownerProfileData.data.is_self, false);
    assert.equal(ownerProfileData.data.viewer_follows_user, true);
    assert.equal(Number(ownerProfileData.data.followers_count), 1);

    const followingList = await fetch(
      `${base}/api/v2/users/${userId}/following?limit=25&offset=0`,
      { headers: authHeaders },
    );
    assert.equal(followingList.status, 200);
    const followingListData = (await followingList.json()) as {
      data: { items: Array<{ user_id: string; viewer_follows_user: boolean }> };
    };
    assert.equal(followingListData.data.items.length, 1);
    assert.equal(followingListData.data.items[0].user_id, ownerUserId);
    assert.equal(followingListData.data.items[0].viewer_follows_user, true);

    const selfFollow = await fetch(`${base}/api/v2/users/${userId}/follow`, {
      method: 'PUT', headers: authHeaders,
    });
    assert.equal(selfFollow.status, 400);
    const unknownFollow = await fetch(
      `${base}/api/v2/users/00000000-0000-4000-8000-000000000299/follow`,
      { method: 'PUT', headers: authHeaders },
    );
    assert.equal(unknownFollow.status, 404);

    await seedRecommendation();
    const recentExposure = await fetch(`${base}/api/v2/feed`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        feed_request_id: crypto.randomUUID(), session_id: sessionId, limit: 10, cursor: null,
      }),
    });
    assert.equal(recentExposure.status, 409, 'a fresh request cannot serve the same recently exposed repository');
    const followedFeed = await fetch(`${base}/api/v2/feed`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ feed_request_id: feedRequestId, session_id: sessionId,
        limit: 10, cursor: null, readme_mode: 'deferred' }),
    });
    assert.equal(followedFeed.status, 200);
    const followedItems = (await followedFeed.json()) as {
      serve_id: string;
      items: Array<{
        repo_id: string;
        repository: {
          owner_user_id: string | null;
          viewer_follows_owner: boolean;
          readme_md: string | null;
        };
      }>;
    };
    assert.equal(followedItems.serve_id, served.serve_id, 'same-request replay preserves the original durable serve');
    // Replay preserves attribution while hydrating the viewer's current follow state.
    assert.equal(followedItems.items[0].repository.owner_user_id, ownerUserId);
    assert.equal(followedItems.items[0].repository.viewer_follows_owner, true);
    assert.equal(followedItems.items[0].repository.readme_md, fixtureReadme,
      'same-request replay retains the original inline representation despite a deferred retry');
    assert.deepEqual(await feedPersistence.listFollowedRepositoryIds(userId, 10), [repoId]);

    const unfollow = await fetch(`${base}/api/v2/users/${ownerUserId}/follow`, {
      method: 'DELETE', headers: authHeaders,
    });
    assert.equal(unfollow.status, 204);
    const duplicateUnfollow = await fetch(`${base}/api/v2/users/${ownerUserId}/follow`, {
      method: 'DELETE', headers: authHeaders,
    });
    assert.equal(duplicateUnfollow.status, 204);
    const feedVersionAfterUnfollow = BigInt((await sqlClient`
      SELECT feed_version FROM app.user_feed_state WHERE user_id=${userId}::uuid
    `)[0].feed_version);
    assert.equal(feedVersionAfterUnfollow, feedVersionAfterFollow + 1n);
    const countersAfterUnfollow = await sqlClient`
      SELECT user_id,followers_count,following_count
      FROM app.user_stats
      WHERE user_id IN (${userId}::uuid,${ownerUserId}::uuid)
      ORDER BY user_id
    `;
    assert.equal(
      countersAfterUnfollow.find((row) => String(row.user_id) === userId)?.following_count,
      0,
    );
    assert.equal(
      countersAfterUnfollow.find((row) => String(row.user_id) === ownerUserId)?.followers_count,
      0,
    );

    const externalFollow = await fetch(`${base}/api/v2/profiles/${externalProfileId}/follow`, {
      method: 'PUT', headers: authHeaders,
    });
    assert.equal(externalFollow.status, 204);
    const duplicateExternalFollow = await fetch(
      `${base}/api/v2/profiles/${externalProfileId}/follow`,
      { method: 'PUT', headers: authHeaders },
    );
    assert.equal(duplicateExternalFollow.status, 204);
    const externalProfile = await fetch(`${base}/api/v2/profiles/${externalProfileId}`, {
      headers: authHeaders,
    });
    assert.equal(externalProfile.status, 200);
    const externalProfileData = (await externalProfile.json()) as {
      data: {
        profile_id: string;
        followers_count: number;
        viewer_follows_profile: boolean;
      };
    };
    assert.equal(externalProfileData.data.profile_id, externalProfileId);
    assert.equal(Number(externalProfileData.data.followers_count), 1);
    assert.equal(externalProfileData.data.viewer_follows_profile, true);
    assert.equal(Number((await sqlClient`
      SELECT following_count FROM app.user_stats WHERE user_id=${userId}::uuid
    `)[0].following_count), 1);
    const followingWithExternal = await fetch(
      `${base}/api/v2/users/${userId}/following?limit=25&offset=0`,
      { headers: authHeaders },
    );
    assert.equal(followingWithExternal.status, 200);
    const followingWithExternalData = (await followingWithExternal.json()) as {
      data: {
        items: Array<{
          user_id: string | null;
          profile_id: string | null;
          viewer_follows_profile: boolean;
        }>;
      };
    };
    assert.deepEqual(
      followingWithExternalData.data.items.map((item) => item.profile_id),
      [externalProfileId],
    );
    assert.equal(followingWithExternalData.data.items[0].user_id, null);
    assert.equal(followingWithExternalData.data.items[0].viewer_follows_profile, true);

    const externalUnfollow = await fetch(`${base}/api/v2/profiles/${externalProfileId}/follow`, {
      method: 'DELETE', headers: authHeaders,
    });
    assert.equal(externalUnfollow.status, 204);
    const duplicateExternalUnfollow = await fetch(
      `${base}/api/v2/profiles/${externalProfileId}/follow`,
      { method: 'DELETE', headers: authHeaders },
    );
    assert.equal(duplicateExternalUnfollow.status, 204);
    assert.equal(Number((await sqlClient`
      SELECT following_count FROM app.user_stats WHERE user_id=${userId}::uuid
    `)[0].following_count), 0);

    const claimedProfileFollow = await fetch(`${base}/api/v2/profiles/${ownerProfileId}/follow`, {
      method: 'PUT', headers: authHeaders,
    });
    assert.equal(claimedProfileFollow.status, 204);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.follows
      WHERE follower_id=${userId}::uuid AND following_id=${ownerUserId}::uuid
    `)[0].count), 1);
    const claimedProfileUnfollow = await fetch(
      `${base}/api/v2/profiles/${ownerProfileId}/follow`,
      { method: 'DELETE', headers: authHeaders },
    );
    assert.equal(claimedProfileUnfollow.status, 204);

    const likesGiven = await fetch(`${base}/api/v2/users/${userId}/likes-given?limit=100&offset=0`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(likesGiven.status, 200);
    const likedItems = (await likesGiven.json()) as {
      data: { items: Array<ViewerAwareRepositoryListItem & { repo_name: string }> };
    };
    assert.deepEqual(likedItems.data.items.map((item) => item.repo_id), [repoId]);
    assert.equal(likedItems.data.items[0].repo_name, 'http-repo');
    assert.equal(likedItems.data.items[0].viewer_reaction, 'like');
    assert.equal(likedItems.data.items[0].viewer_saved, false);
    assert.deepEqual(likedItems.data.items[0].selected_list_ids, []);
    assert.equal(likedItems.data.items[0].summary, 'Concise generated repository summary.');
    assert.equal('readme_md' in likedItems.data.items[0], false, 'Card lists fetch full README only through detail');
    assert.ok(Buffer.byteLength(JSON.stringify(likedItems.data.items[0])) < 20_000, 'Card size stays bounded by metadata despite a million-character README');

    const me = await fetch(`${base}/api/v2/users/me`, { headers: authHeaders });
    assert.equal(me.status, 200);
    assert.equal(((await me.json()) as { data: { user_id: string } }).data.user_id, userId);

    const completedProfile = await fetch(`${base}/api/v2/users/me`, {
      method:'PATCH',headers:authHeaders,body:JSON.stringify({full_name:'HTTP Test User',date_of_birth:'2000-01-01'}),
    });
    assert.equal(completedProfile.status,200);
    const onboard = await fetch(`${base}/api/v2/onboarding`, {
      method: 'PUT', headers: authHeaders,
      body: JSON.stringify({
        bio: 'Integration profile', interests: ['machine-learning'], skills: ['typescript'], tech_stack: ['postgresql'],
      }),
    });
    assert.equal(onboard.status, 200);
    assert.equal(Number((await sqlClient`SELECT count(*) count FROM app.user_topics WHERE user_id=${userId}::uuid`)[0].count), 3);
    const onboardJob = (await sqlClient`SELECT payload FROM telemetry.ml_outbox WHERE job_type='onboard' ORDER BY created_at DESC LIMIT 1`)[0].payload as Record<string, unknown>;
    assert.match(String(onboardJob.job_id), /^[0-9a-f-]{36}$/);
    assert.equal(onboardJob.user_id, userId);
    assert.deepEqual((onboardJob.profile as Record<string, unknown>).interests, ['machine-learning']);
    assert.deepEqual((onboardJob.profile as Record<string, unknown>).skills, ['typescript']);
    assert.deepEqual((onboardJob.profile as Record<string, unknown>).tech_stack, ['postgresql']);

    const invalidUsername = await fetch(`${base}/api/v2/users/me`, {
      method: 'PATCH', headers: authHeaders, body: JSON.stringify({ username: 'invalid username!' }),
    });
    assert.equal(invalidUsername.status, 400);

    const profilePatch = await fetch(`${base}/api/v2/users/me`, {
      method: 'PATCH', headers: authHeaders, body: JSON.stringify({ bio: 'Updated integration profile' }),
    });
    assert.equal(profilePatch.status, 200);
    const patchedJob = (await sqlClient`
      SELECT payload FROM telemetry.ml_outbox WHERE job_type='onboard' ORDER BY created_at DESC LIMIT 1
    `)[0].payload as Record<string, unknown>;
    assert.deepEqual((patchedJob.profile as Record<string, unknown>).interests, ['machine-learning']);
    assert.deepEqual((patchedJob.profile as Record<string, unknown>).skills, ['typescript']);
    assert.deepEqual((patchedJob.profile as Record<string, unknown>).tech_stack, ['postgresql']);

    const comment = await fetch(`${base}/api/v2/repositories/${repoId}/comments`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ body: 'Useful repository' }),
    });
    assert.equal(comment.status, 201);
    const commentId = ((await comment.json()) as { data: { comment_id: string } }).data.comment_id;
    assert.match(commentId, /^[0-9a-f-]{36}$/);
    const comments = await fetch(`${base}/api/v2/repositories/${repoId}/comments`, { headers: authHeaders });
    assert.equal(comments.status, 200);
    const commentItems = (await comments.json()) as { data: { items: Array<{ comment_id: string; repo_id: string; body: string }> } };
    assert.equal(commentItems.data.items[0].comment_id, commentId);
    assert.equal(commentItems.data.items[0].repo_id, repoId);
    assert.equal(commentItems.data.items[0].body, 'Useful repository');

    const collection = await fetch(`${base}/api/v2/collections`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ name: 'Research', icon: '🔬', color: '#5E5CE6' }),
    });
    assert.equal(collection.status, 201);
    const collectionData = ((await collection.json()) as { data: { collection_id: string; icon: string; color: string } }).data;
    const collectionId = collectionData.collection_id;
    assert.equal(collectionData.icon, '🔬');
    assert.equal(collectionData.color, '#5E5CE6');
    const collectionSaveEvent = {
      event_id: crypto.randomUUID(), schema_version: 2, session_id: sessionId, serve_id: served.serve_id,
      repo_id: repoId, position: 0, event_type: 'save', dwell_ms: null,
      client_occurred_at: new Date().toISOString(), context: { client: 'http-integration' },
    };
    const collectionSave = await fetch(`${base}/api/v2/collections/save`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        repositoryId: repoId,
        collectionIds: [collectionId],
        boardIds: [],
        event: collectionSaveEvent,
      }),
    });
    assert.equal(collectionSave.status, 200);
    const collectionSaveData = (await collectionSave.json()) as { data: { saved: boolean; collection_ids: string[] } };
    assert.equal(collectionSaveData.data.saved, true);
    assert.deepEqual(collectionSaveData.data.collection_ids, [collectionId]);
    const duplicateCollectionSave = await fetch(`${base}/api/v2/collections/save`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        repositoryId: repoId,
        collectionIds: [collectionId],
        boardIds: [],
        event: collectionSaveEvent,
      }),
    });
    assert.equal(duplicateCollectionSave.status, 200);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM telemetry.interaction_events
      WHERE event_id=${collectionSaveEvent.event_id}::uuid
    `)[0].count), 1, 'a retried List save records feedback exactly once');
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM telemetry.ml_outbox
      WHERE idempotency_key=${`feedback:${collectionSaveEvent.event_id}`}
    `)[0].count), 1);
    const collectionsForRepo = await fetch(`${base}/api/v2/collections?repository_id=${repoId}`, { headers: authHeaders });
    assert.equal(collectionsForRepo.status, 200);
    const collectionItems = (await collectionsForRepo.json()) as { data: { items: Array<{ collection_id: string; repo_count: number; selected: boolean }> } };
    assert.equal(collectionItems.data.items[0].collection_id, collectionId);
    assert.equal(collectionItems.data.items[0].repo_count, 1);
    assert.equal(collectionItems.data.items[0].selected, true);
    const collectionRepos = await fetch(
      `${base}/api/v2/collections/${collectionId}/repositories`,
      { headers: authHeaders },
    );
    assert.equal(collectionRepos.status, 200);
    const collectionRepoItems = (await collectionRepos.json()) as {
      data: { items: Array<ViewerAwareRepositoryListItem & { full_name: string }>; list: { name: string; visibility: string } };
    };
    assert.equal(collectionRepoItems.data.list.name, 'Research');
    assert.equal(collectionRepoItems.data.list.visibility, 'private');
    assert.equal(collectionRepoItems.data.items[0].repo_id, repoId);
    assert.equal(collectionRepoItems.data.items[0].full_name, 'owner/http-repo');
    assert.equal(collectionRepoItems.data.items[0].viewer_reaction, 'like');
    assert.equal(collectionRepoItems.data.items[0].viewer_saved, true);
    assert.deepEqual(collectionRepoItems.data.items[0].selected_list_ids, [`collection:${collectionId}`]);
    assert.equal(collectionRepoItems.data.items[0].summary, 'Concise generated repository summary.');
    assert.equal('readme_md' in collectionRepoItems.data.items[0], false, 'Card lists fetch full README only through detail');
    assert.ok(Buffer.byteLength(JSON.stringify(collectionRepoItems.data.items[0])) < 20_000, 'Card size stays bounded by metadata despite a million-character README');
    const secondCollection = await fetch(`${base}/api/v2/collections`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ name: 'Read next' }),
    });
    assert.equal(secondCollection.status, 201);
    const secondCollectionId = ((await secondCollection.json()) as {
      data: { collection_id: string };
    }).data.collection_id;
    const multiListSave = await fetch(`${base}/api/v2/collections/save`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        repositoryId: repoId,
        collectionIds: [collectionId, secondCollectionId],
        boardIds: [],
        event: { ...collectionSaveEvent, event_id: crypto.randomUUID() },
      }),
    });
    assert.equal(multiListSave.status, 200);
    const multiListData = (await multiListSave.json()) as {
      data: { selected_list_ids: string[]; saved: boolean; save_state_changed: boolean };
    };
    assert.deepEqual(multiListData.data.selected_list_ids, [
      `collection:${collectionId}`,
      `collection:${secondCollectionId}`,
    ]);
    assert.equal(multiListData.data.saved, true);
    assert.equal(multiListData.data.save_state_changed, false);

    // Keyset pages must not truncate legacy complete-selection reads or lose timestamp ties.
    type CollectionPage = {
      items: Array<{ collection_id: string; selected: boolean; repo_count: number }>;
      next_cursor: string | null; has_more: boolean;
    };
    const collectionPageUrl = `${base}/api/v2/collections?pagination=keyset&limit=1&repository_id=${repoId}`;
    let firstCollectionCursor = '';
    for (const distinctMicroseconds of [false, true]) {
      await sqlClient`
        UPDATE app.board_collections SET created_at='2026-01-01T00:00:00.123456Z'::timestamptz,
          updated_at=CASE WHEN collection_id=${collectionId}::uuid AND ${distinctMicroseconds}
            THEN '2026-01-01T00:00:00.123457Z'::timestamptz
            ELSE '2026-01-01T00:00:00.123456Z'::timestamptz END
        WHERE collection_id IN (${collectionId}::uuid,${secondCollectionId}::uuid)
      `;
      const first = await fetch(collectionPageUrl, { headers: authHeaders });
      assert.equal(first.status, 200);
      const firstPage = ((await first.json()) as { data: CollectionPage }).data;
      assert.equal(firstPage.items.length, 1);
      assert.equal(firstPage.has_more, true);
      assert.ok(firstPage.next_cursor);
      firstCollectionCursor = firstPage.next_cursor;
      const second = await fetch(`${collectionPageUrl}&cursor=${encodeURIComponent(firstCollectionCursor)}`, { headers: authHeaders });
      assert.equal(second.status, 200);
      const secondPage = ((await second.json()) as { data: CollectionPage }).data;
      assert.equal(secondPage.has_more, false);
      assert.equal(secondPage.next_cursor, null);
      assert.deepEqual([...firstPage.items, ...secondPage.items].map(item => item.collection_id).sort(),
        [collectionId, secondCollectionId].sort());
      for (const item of [...firstPage.items, ...secondPage.items]) {
        assert.equal(item.selected, true);
        assert.equal(item.repo_count, 1);
        assert.equal('__page_timestamp' in item, false);
      }
    }
    const completeLists = await fetch(`${base}/api/v2/collections?repository_id=${repoId}`, { headers: authHeaders });
    const completeData = ((await completeLists.json()) as { data: CollectionPage }).data;
    assert.equal(completeData.items.length, 2);
    assert.equal('next_cursor' in completeData, false);
    const encodedCursor = encodeURIComponent(firstCollectionCursor);
    for (const invalidUrl of [
      `${collectionPageUrl}&cursor=${encodeURIComponent(`x${firstCollectionCursor.slice(1)}`)}`,
      `${base}/api/v2/collections?pagination=keyset&cursor=${encodedCursor}`,
      `${base}/api/v2/boards?pagination=keyset&repository_id=${repoId}&cursor=${encodedCursor}`,
      `${collectionPageUrl}&offset=0`, `${collectionPageUrl}&cursor=${'x'.repeat(2049)}`,
      `${base}/api/v2/collections?cursor=${encodedCursor}`,
    ]) {
      assert.equal((await fetch(invalidUrl, { headers: authHeaders })).status, 400);
    }
    const otherViewerHeaders = { authorization: `Bearer ${jwt.sign({ userId: ownerUserId, email: 'owner@example.com' }, process.env.JWT_SECRET!)}` };
    assert.equal((await fetch(`${collectionPageUrl}&cursor=${encodedCursor}`, { headers: otherViewerHeaders })).status, 400);
    assert.equal((await fetch(`${base}/api/v2/collections/${collectionId}/repositories?pagination=keyset`,
      { headers: otherViewerHeaders })).status, 404);

    const selectedDetail = await fetch(`${base}/api/v2/repositories/${repoId}`, { headers: authHeaders });
    assert.equal(selectedDetail.status, 200);
    const selectedDetailData = ((await selectedDetail.json()) as {
      data: { selected_list_ids: string[]; viewer_saved: boolean };
    }).data;
    assert.deepEqual(
      [...selectedDetailData.selected_list_ids].sort(),
      [`collection:${collectionId}`, `collection:${secondCollectionId}`].sort(),
    );
    assert.equal(selectedDetailData.viewer_saved, true);

    const deleteFirstList = await fetch(`${base}/api/v2/collections/${collectionId}`, {
      method: 'DELETE', headers: authHeaders,
    });
    assert.equal(deleteFirstList.status, 204);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.saves
      WHERE user_id=${userId}::uuid AND repo_id=${repoId}::uuid
    `)[0].count), 1, 'deleting one of two Lists keeps the repository saved');

    const deleteFinalList = await fetch(`${base}/api/v2/collections/${secondCollectionId}`, {
      method: 'DELETE', headers: authHeaders,
    });
    assert.equal(deleteFinalList.status, 204);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.saves
      WHERE user_id=${userId}::uuid AND repo_id=${repoId}::uuid
    `)[0].count), 0, 'deleting the final List clears the saved union');
    assert.equal(Number((await sqlClient`
      SELECT saves_count FROM app.repo_engagement WHERE repo_id=${repoId}::uuid
    `)[0].saves_count), 0);
    assert.equal(Number((await sqlClient`
      SELECT saved_repos_count FROM app.user_stats WHERE user_id=${userId}::uuid
    `)[0].saved_repos_count), 0);

    const board = await fetch(`${base}/api/v2/boards`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({ name: 'Read later', visibility: 'private' }),
    });
    assert.equal(board.status, 201);
    const boardId = ((await board.json()) as { data: { board_id: string } }).data.board_id;
    const saveEvent = {
      event_id: crypto.randomUUID(), schema_version: 2, session_id: sessionId, serve_id: served.serve_id,
      repo_id: repoId, position: 0, event_type: 'save', dwell_ms: null,
      client_occurred_at: new Date().toISOString(), context: { client: 'http-integration' },
    };
    const addRepo = await fetch(`${base}/api/v2/boards/${boardId}/repositories/${repoId}`, {
      method: 'PUT', headers: authHeaders, body: JSON.stringify({ event: saveEvent }),
    });
    assert.equal(addRepo.status, 204);
    const duplicateAdd = await fetch(`${base}/api/v2/boards/${boardId}/repositories/${repoId}`, {
      method: 'PUT', headers: authHeaders, body: JSON.stringify({ event: saveEvent }),
    });
    assert.equal(duplicateAdd.status, 204);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.saves WHERE user_id=${userId}::uuid AND repo_id=${repoId}::uuid
    `)[0].count), 1);
    assert.equal(Number((await sqlClient`
      SELECT saves_count FROM app.repo_engagement WHERE repo_id=${repoId}::uuid
    `)[0].saves_count), 1);
    assert.equal(Number((await sqlClient`
      SELECT saved_repos_count FROM app.user_stats WHERE user_id=${userId}::uuid
    `)[0].saved_repos_count), 1);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM telemetry.interaction_events WHERE event_id=${saveEvent.event_id}::uuid
    `)[0].count), 1);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM telemetry.ml_outbox WHERE idempotency_key=${`feedback:${saveEvent.event_id}`}
    `)[0].count), 1);
    const boardsForRepo = await fetch(`${base}/api/v2/boards?repository_id=${repoId}`, {
      headers: authHeaders,
    });
    assert.equal(boardsForRepo.status, 200);
    const boardListItems = ((await boardsForRepo.json()) as {
      data: { items: Array<{ board_id: string; selected: boolean }> };
    }).data.items;
    assert.equal(boardListItems[0].board_id, boardId);
    assert.equal(boardListItems[0].selected, true);
    const boardRepos = await fetch(`${base}/api/v2/boards/${boardId}/repositories`, { headers: authHeaders });
    assert.equal(boardRepos.status, 200);
    const { data: { items: boardRepoItems, list: boardDetails } } = await boardRepos.json() as {
      data: { items: ViewerAwareRepositoryListItem[]; list: { name: string; user_id: string; visibility: string } };
    };
    assert.equal(boardDetails.name, 'Read later');
    assert.equal(boardDetails.user_id, userId);
    assert.equal(boardDetails.visibility, 'private');
    const denied = await fetch(`${base}/api/v2/boards/${boardId}/repositories`, { headers: otherViewerHeaders });
    assert.equal(denied.status, 404);
    assert.ok(!(await denied.text()).includes('Read later'));
    assert.equal(boardRepoItems.length, 1);
    assert.equal(boardRepoItems[0].viewer_reaction, 'like');
    assert.equal(boardRepoItems[0].viewer_saved, true);
    assert.deepEqual(boardRepoItems[0].selected_list_ids, [`legacy-board:${boardId}`]);
    assert.equal(boardRepoItems[0].summary, 'Concise generated repository summary.');
    assert.equal('readme_md' in boardRepoItems[0], false, 'Card lists fetch full README only through detail');
    assert.ok(Buffer.byteLength(JSON.stringify(boardRepoItems[0])) < 20_000, 'Card size stays bounded by metadata despite a million-character README');
    const savedRepos = await fetch(`${base}/api/v2/repositories/saved`, { headers: authHeaders });
    assert.equal(savedRepos.status, 200);
    const savedRepoItems = ((await savedRepos.json()) as {
      data: { items: ViewerAwareRepositoryListItem[] };
    }).data.items;
    assert.deepEqual(savedRepoItems.map((item) => item.repo_id), [repoId]);
    assert.equal(savedRepoItems[0].viewer_reaction, 'like');
    assert.equal(savedRepoItems[0].viewer_saved, true);
    assert.deepEqual(savedRepoItems[0].selected_list_ids, [`legacy-board:${boardId}`]);
    assert.equal(savedRepoItems[0].summary, 'Concise generated repository summary.');
    assert.equal('readme_md' in savedRepoItems[0], false, 'Card lists fetch full README only through detail');
    assert.ok(Buffer.byteLength(JSON.stringify(savedRepoItems[0])) < 20_000, 'Card size stays bounded by metadata despite a million-character README');

    // Backfills commonly assign identical timestamps. Every offset page must
    // use the same unique secondary order, for both saved and liked repositories.
    const tiedIds = Array.from({ length: 137 }, (_, index) =>
      `00000000-0000-4000-8001-${String(index).padStart(12, '0')}`);
    try {
      // Insert in reverse order so heap order cannot accidentally satisfy the assertion.
      for (const id of [...tiedIds].reverse()) {
        await sqlClient`INSERT INTO app.repos(repo_id,github_id,full_name,owner,name,url,status)
          VALUES(${id}::uuid,${900000 + tiedIds.indexOf(id)},${`paging/${id}`},'paging',${id},${`https://github.com/paging/${id}`},'active')`;
        await sqlClient`INSERT INTO app.repo_content(repo_id,content_hash,description)
          VALUES(${id}::uuid,'paging','Tied timestamp fixture')`;
        await sqlClient`INSERT INTO app.repo_engagement(repo_id) VALUES(${id}::uuid)`;
        await sqlClient`INSERT INTO app.saves(user_id,repo_id,created_at)
          VALUES(${userId}::uuid,${id}::uuid,'2099-01-01T00:00:00Z')`;
        await sqlClient`INSERT INTO app.reactions(user_id,repo_id,reaction,updated_at)
          VALUES(${userId}::uuid,${id}::uuid,'like','2099-01-01T00:00:00Z')`;
      }
      for (const endpoint of ['repositories/saved', `users/${userId}/likes-given`]) {
        const seen: string[] = [];
        for (let offset = 0; offset < 160; offset += 40) {
          const response = await fetch(`${base}/api/v2/${endpoint}?limit=40&offset=${offset}`, { headers: authHeaders });
          assert.equal(response.status, 200);
          const payload = await response.json() as { data: { items: { repo_id: string }[] } };
          seen.push(...payload.data.items.map(item => item.repo_id));
        }
        assert.deepEqual(seen, [...tiedIds, repoId], `${endpoint}: tied timestamps retain complete, deterministic page coverage`);
        assert.equal(new Set(seen).size, seen.length);
      }
    } finally {
      await sqlClient`DELETE FROM app.repos WHERE repo_id IN ${sqlClient(tiedIds)}`;
    }

    const mixedCollection = await fetch(`${base}/api/v2/collections`, {
      method: 'POST', headers: authHeaders, body: JSON.stringify({ name: 'Mixed membership' }),
    });
    assert.equal(mixedCollection.status, 201);
    const mixedCollectionId = ((await mixedCollection.json()) as {
      data: { collection_id: string };
    }).data.collection_id;
    const mixedSaveEvent = { ...saveEvent, event_id: crypto.randomUUID() };
    const mixedSave = await fetch(`${base}/api/v2/collections/save`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        repositoryId: repoId,
        collectionIds: [mixedCollectionId],
        boardIds: [boardId],
        event: mixedSaveEvent,
      }),
    });
    assert.equal(mixedSave.status, 200);
    const mixedSaveData = ((await mixedSave.json()) as {
      data: { selected_list_ids: string[]; saved: boolean; save_state_changed: boolean };
    }).data;
    assert.deepEqual(mixedSaveData.selected_list_ids, [
      `collection:${mixedCollectionId}`,
      `legacy-board:${boardId}`,
    ]);
    assert.equal(mixedSaveData.saved, true);
    assert.equal(mixedSaveData.save_state_changed, false);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM telemetry.interaction_events
      WHERE event_id=${mixedSaveEvent.event_id}::uuid
    `)[0].count), 0, 'moving an already-saved repository does not duplicate save feedback');

    const versionBeforeLegacySave=await feedPersistence.getFeedVersion(userId);
    const legacySave=await fetch(`${base}/api/v2/collections/save`,{
      method:'POST',headers:authHeaders,body:JSON.stringify({repositoryId:repoId,collectionIds:[]}),
    });
    assert.equal(legacySave.status,200);
    const legacySaved=(await legacySave.json() as {data:{board_ids:string[];saved:boolean;save_state_changed:boolean}}).data;
    assert.deepEqual(legacySaved.board_ids,[boardId]);assert.equal(legacySaved.saved,true);
    assert.equal(legacySaved.save_state_changed,false);
    assert.equal(await feedPersistence.getFeedVersion(userId),versionBeforeLegacySave,'No-op saved state must not invalidate pagination');
    const invalidBoardIds=await fetch(`${base}/api/v2/collections/save`,{
      method:'POST',headers:authHeaders,body:JSON.stringify({repositoryId:repoId,collectionIds:[],boardIds:null}),
    });
    assert.equal(invalidBoardIds.status,400,'Only omission preserves existing Boards; malformed values are rejected');

    const keepBoardEvent = { ...saveEvent, event_id: crypto.randomUUID() };
    const keepBoardOnly = await fetch(`${base}/api/v2/collections/save`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        repositoryId: repoId,
        collectionIds: [],
        boardIds: [boardId],
        event: keepBoardEvent,
      }),
    });
    assert.equal(keepBoardOnly.status, 200);
    const keepBoardOnlyData = ((await keepBoardOnly.json()) as {
      data: { saved: boolean; save_state_changed: boolean };
    }).data;
    assert.equal(keepBoardOnlyData.saved, true);
    assert.equal(keepBoardOnlyData.save_state_changed, false);

    const unsaveEvent = {
      ...saveEvent,
      event_id: crypto.randomUUID(),
      event_type: 'unsave',
    };
    const removeFinalMembership = await fetch(`${base}/api/v2/collections/save`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        repositoryId: repoId,
        collectionIds: [],
        boardIds: [],
        event: unsaveEvent,
      }),
    });
    assert.equal(removeFinalMembership.status, 200);
    const removeFinalMembershipData = ((await removeFinalMembership.json()) as {
      data: { saved: boolean; save_state_changed: boolean };
    }).data;
    assert.equal(removeFinalMembershipData.saved, false);
    assert.equal(removeFinalMembershipData.save_state_changed, true);
    const duplicateFinalRemoval = await fetch(`${base}/api/v2/collections/save`, {
      method: 'POST', headers: authHeaders,
      body: JSON.stringify({
        repositoryId: repoId,
        collectionIds: [],
        boardIds: [],
        event: unsaveEvent,
      }),
    });
    assert.equal(duplicateFinalRemoval.status, 200);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.saves
      WHERE user_id=${userId}::uuid AND repo_id=${repoId}::uuid
    `)[0].count), 0, 'removing the final List membership clears saved state');
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM telemetry.interaction_events
      WHERE event_id=${unsaveEvent.event_id}::uuid
    `)[0].count), 1, 'a retried final removal records unsave feedback exactly once');
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM telemetry.ml_outbox
      WHERE idempotency_key=${`feedback:${unsaveEvent.event_id}`}
    `)[0].count), 1);

    const secondSaveEvent = { ...saveEvent, event_id: crypto.randomUUID() };
    const reAddBoardRepository = await fetch(
      `${base}/api/v2/boards/${boardId}/repositories/${repoId}`,
      { method: 'PUT', headers: authHeaders, body: JSON.stringify({ event: secondSaveEvent }) },
    );
    assert.equal(reAddBoardRepository.status, 204);
    const deleteBoard = await fetch(`${base}/api/v2/boards/${boardId}`, {
      method: 'DELETE', headers: authHeaders,
    });
    assert.equal(deleteBoard.status, 204);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.saves
      WHERE user_id=${userId}::uuid AND repo_id=${repoId}::uuid
    `)[0].count), 0, 'deleting a board recomputes saved state for its repositories');

    const legacy = await fetch(`${base}/api/users/id/${userId}`, { headers: authHeaders });
    assert.equal(legacy.status, 404);

    await sqlClient`
      INSERT INTO app.social_profiles(
        profile_id,provider,provider_subject,handle,profile_kind,claimed_by_user_id
      ) VALUES
        (${ingestionCanonicalProfileId}::uuid,'github','9003','former-owner','unknown',NULL),
        (${ingestionDuplicateProfileId}::uuid,'github',NULL,'new-owner','organization',NULL),
        (${renamedIngestionProfileId}::uuid,'github','9004','former-recycled-owner','user',NULL),
        (${recycledHandleProfileId}::uuid,'github','9005','recycled-owner','user',NULL)
    `;
    await sqlClient`
      INSERT INTO app.social_profile_follows(follower_id,profile_id)
      VALUES (${userId}::uuid,${ingestionDuplicateProfileId}::uuid)
    `;
    await sqlClient`
      UPDATE app.user_stats
      SET following_count=following_count+1
      WHERE user_id=${userId}::uuid
    `;
    const feedVersionBeforeReconciliation = BigInt((await sqlClient`
      SELECT feed_version FROM app.user_feed_state WHERE user_id=${userId}::uuid
    `)[0].feed_version);

    const ingestion = await fetch(`${base}/api/internal/v2/ingestion/repositories/upsert`, {
      method: 'POST', headers: { 'x-internal-secret': process.env.INTERNAL_API_SECRET!, 'content-type': 'application/json' },
      body: JSON.stringify({ repositories: [
        {
          github_id: '303', owner_github_id: '9003', full_name: 'new-owner/ingested', owner: 'new-owner', name: 'ingested',
          url: 'https://github.com/new-owner/ingested', description: 'ingested', languages: [], topics: [],
          readme: '# Canonical README\n\n![Preview](./media/preview.png)',
          readme_source_path: 'docs/README.md', readme_default_branch: 'main',
          readme_base_url: 'https://raw.githubusercontent.com/new-owner/ingested/refs/heads/main/docs/',
          star_count: 1, fork_count: 0, observed_at: new Date().toISOString(),
        },
        {
          github_id: '304', owner_github_id: '9004', full_name: 'recycled-owner/ingested',
          owner: 'recycled-owner', name: 'ingested',
          url: 'https://github.com/recycled-owner/ingested', description: 'ingested', languages: [], topics: [],
          star_count: 1, fork_count: 0, observed_at: new Date().toISOString(),
        },
      ] }),
    });
    assert.equal(ingestion.status, 200);
    const ingested = await ingestion.json() as { mappings: Array<{ github_id: number; repo_id: string }> };
    assert.equal(ingested.mappings[0].github_id, '303');
    assert.match(ingested.mappings[0].repo_id, /^[0-9a-f-]{36}$/);
    assert.equal(ingested.mappings[1].github_id, '304');
    assert.match(ingested.mappings[1].repo_id, /^[0-9a-f-]{36}$/);
    const ingestedContent = (await sqlClient`
      SELECT readme,readme_source_path,readme_default_branch,readme_base_url
      FROM app.repo_content WHERE repo_id=${ingested.mappings[0].repo_id}::uuid
    `)[0];
    assert.equal(String(ingestedContent.readme), '# Canonical README\n\n![Preview](./media/preview.png)');
    assert.equal(String(ingestedContent.readme_source_path), 'docs/README.md');
    assert.equal(String(ingestedContent.readme_default_branch), 'main');
    assert.equal(
      String(ingestedContent.readme_base_url),
      'https://raw.githubusercontent.com/new-owner/ingested/refs/heads/main/docs/',
    );
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.social_profiles
      WHERE provider='github' AND provider_subject='9003' AND lower(handle)='new-owner'
    `)[0].count), 1);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count FROM app.social_profiles
      WHERE profile_id=${ingestionDuplicateProfileId}::uuid
    `)[0].count), 0);
    const recycledHandleProfiles = await sqlClient`
      SELECT profile_id,provider_subject,status
      FROM app.social_profiles
      WHERE profile_id IN (
        ${renamedIngestionProfileId}::uuid,
        ${recycledHandleProfileId}::uuid
      )
      ORDER BY provider_subject
    `;
    assert.deepEqual(
      recycledHandleProfiles.map((profile) => ({
        profileId: String(profile.profile_id),
        providerSubject: String(profile.provider_subject),
        status: String(profile.status),
      })),
      [
        { profileId: renamedIngestionProfileId, providerSubject: '9004', status: 'active' },
        { profileId: recycledHandleProfileId, providerSubject: '9005', status: 'deleted' },
      ],
      'a recycled handle must not merge two identified GitHub profiles or abort the batch',
    );
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count
      FROM app.social_profiles
      WHERE status='active' AND lower(handle)='recycled-owner'
        AND provider_subject='9004'
    `)[0].count), 1);
    assert.equal(Number((await sqlClient`
      SELECT count(*) AS count
      FROM app.social_profile_follows
      WHERE follower_id=${userId}::uuid
        AND profile_id=${ingestionCanonicalProfileId}::uuid
    `)[0].count), 1);
    assert.equal(
      BigInt((await sqlClient`
        SELECT feed_version FROM app.user_feed_state WHERE user_id=${userId}::uuid
      `)[0].feed_version),
      feedVersionBeforeReconciliation + 1n,
    );
    assert.deepEqual(
      await feedPersistence.listFollowedRepositoryIds(userId, 10),
      [ingested.mappings[0].repo_id],
      'reconciled handle-only follows must include repositories owned by the immutable GitHub ID',
    );
    const ingestedOwnerProfile = await fetch(
      `${base}/api/v2/profiles/${ingestionCanonicalProfileId}`,
      { headers: authHeaders },
    );
    assert.equal(ingestedOwnerProfile.status, 200);
    const ingestedOwnerProfileData = (await ingestedOwnerProfile.json()) as {
      data: {
        handle: string;
        repositories: Array<{ repo_id: string }>;
        viewer_follows_profile: boolean;
      };
    };
    assert.equal(ingestedOwnerProfileData.data.handle, 'new-owner');
    assert.equal(ingestedOwnerProfileData.data.viewer_follows_profile, true);
    assert.deepEqual(
      ingestedOwnerProfileData.data.repositories.map((repository) => repository.repo_id),
      [ingested.mappings[0].repo_id],
    );

    // Each independently implemented query must traverse a tied two-row dataset,
    // preserve its legacy complete read, and terminate without repeating the boundary.
    const pageViewer = '00000000-0000-4000-8000-000000000327';
    const pageProfile = '00000000-0000-4000-8000-000000000323';
    const pageCollection = '00000000-0000-4000-8000-000000000326';
    const pageRepoIds = [
      '00000000-0000-4000-8000-000000000322',
      '00000000-0000-4000-8000-000000000321',
    ];
    const pageBoardIds = [
      '00000000-0000-4000-8000-000000000325',
      '00000000-0000-4000-8000-000000000324',
    ];
    await sqlClient`INSERT INTO auth.users(id,raw_user_meta_data) VALUES(${pageViewer}::uuid,'{}'::jsonb) ON CONFLICT (id) DO NOTHING`;
    await sqlClient`INSERT INTO app.users(user_id,username,status) VALUES(${pageViewer}::uuid,'page_fixture','active')`;
    await sqlClient`INSERT INTO app.social_profiles(profile_id,provider,handle,profile_kind)
      VALUES(${pageProfile}::uuid,'github','page-fixture-owner','organization')`;
    for (const [index, id] of pageRepoIds.entries()) {
      await sqlClient`INSERT INTO app.repos(repo_id,github_id,full_name,owner,name,url,status,updated_at)
        VALUES(${id}::uuid,${99122001 + index},${`page-fixture-owner/repo-${index}`},'page-fixture-owner',
          ${`repo-${index}`},${`https://github.com/page-fixture-owner/repo-${index}`},'active',
          '2026-01-01T00:00:00.123456Z'::timestamptz)`;
      await sqlClient`INSERT INTO app.repo_content(repo_id,content_hash) VALUES(${id}::uuid,${`page-${index}`})`;
      await sqlClient`INSERT INTO app.repo_engagement(repo_id) VALUES(${id}::uuid)`;
    }
    await sqlClient`INSERT INTO app.board_collections(collection_id,user_id,name)
      VALUES(${pageCollection}::uuid,${pageViewer}::uuid,'Page collection')`;
    for (const [index, id] of pageBoardIds.entries()) {
      await sqlClient`INSERT INTO app.boards(board_id,user_id,name,created_at)
        VALUES(${id}::uuid,${pageViewer}::uuid,${`Page board ${index}`},'2026-01-01T00:00:00.123456Z'::timestamptz)`;
    }
    for (const id of pageRepoIds) {
      await sqlClient`INSERT INTO app.collection_repos(collection_id,repo_id,added_by,added_at)
        VALUES(${pageCollection}::uuid,${id}::uuid,${pageViewer}::uuid,'2026-01-01T00:00:00.123456Z'::timestamptz)`;
      await sqlClient`INSERT INTO app.board_repos(board_id,repo_id,added_by,added_at)
        VALUES(${pageBoardIds[0]}::uuid,${id}::uuid,${pageViewer}::uuid,'2026-01-01T00:00:00.123456Z'::timestamptz)`;
    }
    const pageHeaders = { authorization: `Bearer ${jwt.sign({ userId: pageViewer, email: 'pages@example.com' }, process.env.JWT_SECRET!)}` };
    for (const endpoint of [
      { path: `/profiles/${pageProfile}`, key: 'repositories', id: 'repo_id', expected: pageRepoIds },
      { path: '/boards', key: 'items', id: 'board_id', expected: pageBoardIds },
      { path: `/collections/${pageCollection}/repositories`, key: 'items', id: 'repo_id', expected: pageRepoIds },
      { path: `/boards/${pageBoardIds[0]}/repositories`, key: 'items', id: 'repo_id', expected: pageRepoIds },
    ]) {
      const read = async (query: string) => {
        const response = await fetch(`${base}/api/v2${endpoint.path}${query}`, { headers: pageHeaders });
        assert.equal(response.status, 200, endpoint.path);
        return ((await response.json()) as { data: Record<string, unknown> }).data;
      };
      const ids = (data: Record<string, unknown>) =>
        (data[endpoint.key] as Array<Record<string, string>>).map(row => row[endpoint.id]);
      const legacy = await read('');
      assert.deepEqual(ids(legacy), endpoint.expected, endpoint.path);
      assert.equal('next_cursor' in legacy, false);
      assert.equal('has_more' in legacy, false);
      const first = await read('?pagination=keyset&limit=1');
      assert.deepEqual(ids(first), endpoint.expected.slice(0, 1), endpoint.path);
      assert.equal(first.has_more, true);
      assert.equal(typeof first.next_cursor, 'string');
      assert.ok(first.next_cursor);
      const last = await read(`?pagination=keyset&limit=1&cursor=${encodeURIComponent(String(first.next_cursor))}`);
      assert.deepEqual(ids(last), endpoint.expected.slice(1), endpoint.path);
      assert.equal(last.has_more, false);
      assert.equal(last.next_cursor, null);
      assert.deepEqual([...ids(first), ...ids(last)], ids(legacy));
    }

    // Public profile Lists never enumerate owner-only Collections or private/unlisted Boards.
    await sqlClient`UPDATE app.boards SET visibility='public' WHERE board_id IN (${pageBoardIds[0]}::uuid,${pageBoardIds[1]}::uuid)`;
    for (const visibility of ['private', 'unlisted']) {
      await sqlClient`INSERT INTO app.boards(board_id,user_id,name,visibility)
        VALUES(${crypto.randomUUID()}::uuid,${pageViewer}::uuid,${visibility},${visibility})`;
    }
    await sqlClient`UPDATE app.repos SET status='archived' WHERE repo_id=${pageRepoIds[1]}::uuid`;
    const publicListsUrl = `${base}/api/v2/users/${pageViewer}/boards?pagination=keyset&limit=1`;
    const firstPublicResponse = await fetch(publicListsUrl, {headers:authHeaders});
    assert.equal(firstPublicResponse.status,200);
    const firstPublic = (await firstPublicResponse.json() as any).data;
    assert.deepEqual(firstPublic.items.map((row:any)=>row.board_id),pageBoardIds.slice(0,1));
    assert.equal(firstPublic.items[0].repo_count,1,'public counts exclude inactive repositories');
    assert.equal(firstPublic.has_more,true);
    const lastPublic = (await (await fetch(`${publicListsUrl}&cursor=${encodeURIComponent(firstPublic.next_cursor)}`,
      {headers:authHeaders})).json() as any).data;
    assert.deepEqual(lastPublic.items.map((row:any)=>row.board_id),pageBoardIds.slice(1));
    assert.equal(lastPublic.has_more,false);
    const ownerPublic = (await (await fetch(`${base}/api/v2/users/${pageViewer}/boards`,{headers:pageHeaders})).json() as any).data;
    assert.deepEqual(ownerPublic.items.map((row:any)=>row.board_id),pageBoardIds,'even the owner sees only public Lists here');
    assert.equal(ownerPublic.has_more,false,'the new profile endpoint is bounded by default');
    assert.equal((await fetch(`${publicListsUrl}&cursor=${encodeURIComponent(firstPublic.next_cursor)}`,{headers:pageHeaders})).status,400,
      'public List cursors remain bound to the viewer');
    assert.equal((await fetch(`${base}/api/v2/users/${userId}/boards?pagination=keyset&cursor=${encodeURIComponent(firstPublic.next_cursor)}`,{headers:authHeaders})).status,400,
      'public List cursors remain bound to the subject');
    await sqlClient`UPDATE app.users SET status='suspended' WHERE user_id=${pageViewer}::uuid`;
    assert.equal((await fetch(publicListsUrl,{headers:authHeaders})).status,404,'inactive owners do not expose public Lists');

    await t.test('only the author can change a comment and concurrent deletes count its replies once', async () => {
      const url = `${base}/api/v2/comments/${commentId}`;
      const patch = { method: 'PATCH', body: JSON.stringify({ body: 'Updated finding' }) };
      assert.equal((await fetch(url, { ...patch, headers: { ...authHeaders, ...otherViewerHeaders } })).status, 404);
      const edited = await fetch(url, { ...patch, headers: authHeaders });
      assert.equal(edited.status, 200);
      assert.equal(((await edited.json()) as {data: {body:string}}).data.body, 'Updated finding');
      const reply = await fetch(`${base}/api/v2/repositories/${repoId}/comments`, {
        method: 'POST', headers: authHeaders, body: JSON.stringify({ body: 'Reply', parent_comment_id: commentId }),
      });
      assert.equal(reply.status, 201);
      const sibling = await fetch(`${base}/api/v2/repositories/${repoId}/comments`, {
        method: 'POST', headers: authHeaders, body: JSON.stringify({ body: 'Separate discussion' }),
      });
      assert.equal(sibling.status, 201);
      const remove = (headers: Record<string,string>) => fetch(url + '?return=count', { method: 'DELETE', headers });
      assert.equal((await remove(otherViewerHeaders)).status, 404);
      const results = await Promise.all([remove(authHeaders), remove(authHeaders)]);
      assert.deepEqual(results.map(r => r.status).sort(), [200, 404]);
      const { data } = await results.find(r => r.ok)!.json() as {data: {comments_count:number}};
      const [stored] = await sqlClient`SELECT comments_count,
        (SELECT count(*)::int FROM app.comments WHERE repo_id=${repoId}::uuid) AS actual
        FROM app.repo_engagement WHERE repo_id=${repoId}::uuid`;
      assert.equal(data.comments_count, 1);
      assert.equal(stored.comments_count, stored.actual);
    });

    await t.test('block wins against a follow and removes direct, claimed and cached social access', async t => {
      const { closeSearchSql } = await import('../../db/searchSqlLane.js');
      t.after(closeSearchSql);
      const asOwner = { ...otherViewerHeaders, 'content-type': 'application/json' };
      const request = (path: string, method = 'GET', data?: object, headers = authHeaders) =>
        fetch(`${base}/api/v2${path}`, { headers, method, body: data && JSON.stringify(data) });
      const comments = `/repositories/${repoId}/comments`;
      const target = `/users/${ownerUserId}`;
      const block = `/safety/blocks/${ownerUserId}`;
      const follow = `${target}/follow`;
      const profile = `/profiles/${ownerProfileId}`;
      const { PostgresSearchPersistence } = await import('../../adapters/postgresSearchPersistence.js');
      const { parseSearchRequest } = await import('../../services/searchService.js');
      const search = new PostgresSearchPersistence();
      const query = parseSearchRequest({ schema_version: 2, search_id: crypto.randomUUID(), query: 'http_owner' });
      const refs = await search.people(userId, query);
      assert.ok(refs.some(row => row.id === `user:${ownerUserId}`));
      assert.equal((await request(comments,'POST',{ body: 'fuck you' },asOwner)).status,422);
      const posted = await request(comments,'POST',{ body: 'Try a class with a constructor.' },asOwner);
      assert.equal(posted.status,201);
      const { data: comment } = await posted.json() as { data: { comment_id: string } };
      const report = { kind: 'comment', target_id: comment.comment_id, reason: 'spam' };
      assert.equal((await request('/safety/reports','POST',report,asOwner)).status,404);
      for (let i=0; i<2; i++) assert.equal((await request('/safety/reports','POST',report)).status,202);
      const reports = await sqlClient`SELECT report_id,subject_id,evidence FROM app.safety_reports WHERE target_id=${comment.comment_id}::uuid`;
      assert.equal(reports.length,1);
      assert.equal(reports[0].subject_id,ownerUserId);
      assert.equal(reports[0].evidence.body,'Try a class with a constructor.');

      const before = await sqlClient`SELECT followers_count FROM app.user_stats WHERE user_id=${ownerUserId}::uuid`;
      const [attempt,blocked] = await Promise.all([request(follow,'PUT'),request(block,'PUT')]);
      assert.ok([204,404].includes(attempt.status));
      assert.equal(blocked.status,204);
      assert.equal((await request(block,'PUT')).status,204);
      assert.equal((await request(follow,'PUT')).status,404);
      assert.equal((await request(`${profile}/follow`,'PUT')).status,404);
      assert.equal((await request(`/users/${userId}`,'GET',undefined,asOwner)).status,404);
      for (const path of [target, profile, `${target}/followers`, `${target}/boards`]) {
        assert.equal((await request(path)).status,404,path);
      }
      assert.deepEqual(await search.hydrate(userId,refs), [], 'old result references are rechecked');
      assert.deepEqual(await search.people(userId,query), []);
      const visible = await (await request(comments)).json() as { data: {items: {user_id: string}[]} };
      assert.ok(!visible.data.items.some(row => row.user_id===ownerUserId));
      assert.equal((await request(comments,'POST',{ body:'reply',parent_comment_id:comment.comment_id })).status,400);
      assert.equal((await request(block,'DELETE')).status,204);
      assert.equal((await request(target)).status,200);
      const [after] = await sqlClient`SELECT followers_count FROM app.user_stats WHERE user_id=${ownerUserId}::uuid`;
      assert.equal(after.followers_count,before[0].followers_count,'unblocking must not recreate a follow');

      const id = reports[0].report_id;
      await sqlClient`UPDATE app.safety_reports SET status='restricted',reviewed_by=session_user,reviewed_at=now()
        WHERE report_id=${id}::uuid`;
      assert.equal((await request(comments,'POST',{ body: 'New post' },asOwner)).status,403);
      const appeal = `/safety/decisions/${id}/appeal`;
      const feedback = { explanation:'Please check the context.' };
      assert.equal((await request(appeal,'POST',feedback)).status,404,'only the subject can appeal');
      assert.equal((await request(appeal,'POST',feedback,asOwner)).status,202);
      const decisions = await (await request('/safety/decisions','GET',undefined,asOwner)).json() as {
        data: { items: { report_id:string; appeal:string }[] }
      };
      assert.equal(decisions.data.items[0].appeal,'pending');
      assert.ok(!JSON.stringify(decisions).includes(userId),'do not identify the reporter to the subject');
    });

    await t.test('deletion requires fresh sign-in, revokes every session and cannot target another account', async () => {
      const owner = crypto.randomUUID();
      const githubProfile = crypto.randomUUID();
      const { authAttemptStartedAt, issueRefreshToken } = await import('../../services/authSessionService.js');
      await sqlClient`INSERT INTO auth.users(id) VALUES (${owner}::uuid)`;
      await sqlClient`INSERT INTO app.users(user_id,username) VALUES (${owner}::uuid,${owner})`;
      await sqlClient`INSERT INTO app.social_profiles(profile_id,handle,profile_kind,claimed_by_user_id,display_name,avatar_url)
        VALUES (${githubProfile}::uuid,'project-maintainer','user',${owner}::uuid,'Account name','https://example.test/photo')`;
      const started = await authAttemptStartedAt();
      await issueRefreshToken(owner, started);
      const headersFor = (authTime?: string) => ({
        authorization: 'Bearer ' + jwt.sign({ userId: owner, auth_time: authTime }, process.env.JWT_SECRET!, { expiresIn: '15m' }),
        'content-type': 'application/json',
      });
      const remove = (headers: ReturnType<typeof headersFor>, target = owner) =>
        fetch(base + '/api/auth/delete-account', { method: 'POST', headers,
          body: JSON.stringify({ user_id: target, confirmation: 'delete' }) });
      await assert.rejects(sqlClient`INSERT INTO app.account_deletions(user_id) VALUES(${owner}::uuid)`, /retirement is incomplete/);
      const recent = headersFor(started);
      assert.equal((await remove(headersFor())).status, 403, 'refresh alone cannot authorize deletion');
      assert.equal((await remove(headersFor(new Date(Date.now() - 360_000).toISOString()))).status, 403);
      assert.equal((await remove(recent, userId)).status, 400);
      const [parent] = await sqlClient`INSERT INTO app.comments(user_id,repo_id,body)
        VALUES (${owner}::uuid,${repoId}::uuid,'Parent') RETURNING comment_id`;
      const [reply] = await sqlClient`INSERT INTO app.comments(user_id,repo_id,parent_comment_id,body)
        VALUES (${userId}::uuid,${repoId}::uuid,${parent.comment_id}::uuid,'Keep this reply') RETURNING comment_id`;
      await sqlClient`UPDATE app.repo_engagement SET comments_count=comments_count+2 WHERE repo_id=${repoId}::uuid`;
      const accepted = await remove(recent);
      assert.equal(accepted.status, 202);
      assert.match(accepted.headers.get('set-cookie') ?? '', /refresh_token=;.*Path=\/api\/auth/);
      const [row] = await sqlClient`SELECT u.status,d.request_id,EXISTS(SELECT FROM app.refresh_tokens WHERE user_id=u.user_id) AS refresh
        FROM app.users u JOIN app.account_deletions d USING(user_id) WHERE u.user_id=${owner}::uuid`;
      assert.equal(row.status, 'deleted');
      assert.equal(row.refresh, false);
      assert.equal(row.request_id, (await accepted.json() as {data:{request_id:string}}).data.request_id);
      await assert.rejects(issueRefreshToken(owner, await authAttemptStartedAt()), /session changed/);
      await assert.rejects(sqlClient`UPDATE app.users SET status='active' WHERE user_id=${owner}::uuid`, /retired/);
      for (const path of ['users/me', 'feed', 'interactions/batch']) {
        const response = await fetch(base + '/api/v2/' + path, { headers: recent, method: path === 'users/me' ? 'GET' : 'POST' });
        assert.equal(response.status, 401, path);
      }

      const { processAccountDeletion } = await import('../../workers/accountDeletionWorker.js');
      const run = () => processAccountDeletion(sqlClient, {
        async eraseProfile() {}, async removePhotos() {}, async verifyIdentityGone() {},
        async deleteIdentity(id) {
          // First delivery loses the provider response after the real cascade.
          const removed = await sqlClient`DELETE FROM auth.users WHERE id=${id}::uuid RETURNING id`;
          if (removed.length) throw new Error('Lost response');
        },
      });
      const ready = () => sqlClient`UPDATE app.account_deletions SET available_at=now() WHERE user_id=${owner}::uuid`;
      await ready();
      assert.deepEqual((await Promise.all([run(),run()])).sort(), ['auth','idle']);
      await ready();
      assert.equal(await run(), 'complete');
      const external = await fetch(base + '/api/v2/profiles/' + githubProfile, { headers: authHeaders });
      assert.equal(external.status, 200);
      const { data } = await external.json() as { data: { handle: string; display_name: string | null; avatar_url: string | null } };
      assert.equal(data.handle, 'project-maintainer');
      assert.equal(data.display_name, null);
      assert.equal(data.avatar_url, null);
      const [survivor] = await sqlClient`SELECT c.parent_comment_id,e.comments_count,
        (SELECT count(*)::int FROM app.comments WHERE repo_id=e.repo_id) AS actual
        FROM app.comments c JOIN app.repo_engagement e USING(repo_id) WHERE c.comment_id=${reply.comment_id}::uuid`;
      assert.equal(survivor.parent_comment_id, null);
      assert.equal(survivor.comments_count, survivor.actual);
    });

    const status = await fetch(`${base}/api/internal/v2/operations/status`, {
      headers: { 'x-internal-secret': process.env.INTERNAL_API_SECRET! },
    });
    assert.equal(status.status, 200);
    const body = await status.json() as { healthy: boolean; outbox: { dead: number } };
    assert.equal(body.healthy, true);
    assert.equal(body.outbox.dead, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await getApplicationRuntime().supervisor.stop();
    await Promise.allSettled([redisClient.quit(), sqlClient.end({ timeout: 1 })]);
  }
});


test('warm Trending overlaps viewer hydration with metadata validation and rehydrates replaced membership', async () => {
  const {TrendingSnapshotService}=await import('../../services/trendingSnapshotService.js');
  const {createTrendingHandler}=await import('../../controllers/trendingController.js');
  const oldId=crypto.randomUUID(),newId=crypto.randomUUID();
  let metadataCalls=0;
  let release!: (value:any)=>void;
  const metadata=new Promise<any>(resolve=>{release=resolve;});
  const service=new TrendingSnapshotService({
    available:async()=>++metadataCalls===1 ? [{period:'daily',snapshot_id:'old',captured_at:'2026-01-01T00:00:00Z'}] : metadata,
    cards:async(snapshot)=>[{repo_id:snapshot==='old'?oldId:newId}],
  });
  await service.get();
  const calls:string[][]=[];
  const handler=createTrendingHandler(service,async(_viewer,ids)=>{
    calls.push(ids);
    return ids.map(repo_id=>({repo_id,viewer_reaction:null,viewer_saved:repo_id===oldId,selected_list_ids:repo_id===oldId?['private-old-list']:[]}));
  });
  let body='';
  const response={status(){return this;},set(){return this;},vary(){return this;},type(){return this;},send(value:string){body=value;return this;},end(){return this;},json(value:unknown){body=JSON.stringify(value);return this;}};
  const pending=handler({user:{userId:'viewer'},query:{},headers:{},get(){return undefined;}} as never,response as never);
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(calls,[[oldId]],'Private hydration starts while public metadata is still pending');
  release([{period:'daily',snapshot_id:'new',captured_at:'2026-01-02T00:00:00Z'}]);
  await pending;
  assert.deepEqual(calls,[[oldId],[newId]],'Changed membership must not reuse the old private overlay');
  const payload=JSON.parse(body);
  assert.equal(payload.data.items[0].repo_id,newId);
  assert.equal(payload.data.items[0].viewer_saved,false);
  assert.deepEqual(payload.data.items[0].selected_list_ids,[]);
});
