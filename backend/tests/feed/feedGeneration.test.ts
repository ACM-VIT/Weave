import assert from 'node:assert/strict';
import test from 'node:test';

import type { CreateServeInput, RecommendationEntry, RepositoryProjection, StoredServe } from '../../contracts/feed.v2.js';
import type { MlRecommendationRequest, MlRecommendationResponse } from '../../contracts/ml.v2.js';
import type { FeedPersistencePort } from '../../ports/feedPersistencePort.js';
import type { RecommendationPort } from '../../ports/recommendationPort.js';
import type { FeedQueuePort } from '../../redis/feedQueue.js';
import { FeedGenerationService } from '../../services/feedGenerationService.js';
import { PersonaRepairService } from '../../services/personaRepairService.js';
import { snapshotMetrics } from '../../observability/metrics.js';
import { MlRecommendationError } from '../../services/mlService.js';

function ordinaryFeedVersion(value: string | number): number {
  assert.equal(typeof value, 'number', 'This fixture implements only ordinary recommendation responses');
  assert.ok(Number.isSafeInteger(value));
  return value as number;
}

const userId = '00000000-0000-4000-8000-000000000001';
const socialRepoId = '00000000-0000-4000-8000-000000000002';
const otherRepoId = '00000000-0000-4000-8000-000000000003';

class GenerationPersistence implements FeedPersistencePort {
  async listPreferenceEligibleRepositoryIds(_userId: string, repoIds: string[]) { return repoIds; }
  profileVersion = 1n;
  feedbackVersion = 0n;
  delivered = true;
  served = false;
  async getGenerationContext() {
    return { feedVersion: await this.getFeedVersion(), profileVersion: this.profileVersion, delivered: this.delivered,
      feedbackVersion: this.feedbackVersion };
  }
  async hasServedFeed() { return this.served; }
  inactive = new Set<string>();
  published = false;
  failPublicationRecord = false;
  async hasPublishedGeneration() { return this.published; }
  async markGenerationPublished() {
    if (this.failPublicationRecord) throw new Error('publication SQL unavailable');
    this.published = true;
  }
  identities: Array<Pick<RepositoryProjection, 'repo_id' | 'summary_id'>> = [
    { repo_id: otherRepoId, summary_id: null },
    { repo_id: socialRepoId, summary_id: '00000000-0000-4000-8000-000000000004' },
  ];
  validatedRepoIds: string[] = [];
  async getFeedVersion() { return 1n; }
  async listExcludedRepositoryIds(_user: string, _session: string | undefined, _limit: number): Promise<string[]> { return []; }
  async listFollowedRepositoryIds() { return [socialRepoId]; }
  async listActiveRepositoryIdentities(repoIds: string[]) {
    this.validatedRepoIds = repoIds;
    return this.identities.filter(row => repoIds.includes(row.repo_id) && !this.inactive.has(row.repo_id));
  }
  async listActiveRepositories(): Promise<RepositoryProjection[]> {
    throw new Error('Generation must not hydrate repository cards.');
  }
  async getServeByRequest(): Promise<StoredServe | null> { return null; }
  async createServe(_input: CreateServeInput): Promise<StoredServe> { throw new Error('unused'); }
  async getTrendingFallback(): Promise<RepositoryProjection[]> { return []; }
}

class GenerationQueue implements FeedQueuePort {
  replaced = false;
  entries: RecommendationEntry[] = [];
  owned = true;
  locked = false;
  published = false;
  async renewGenerationLock() { return this.owned; }
  async hasPublishedGeneration() { return this.published; }
  async publishGeneration(user: string, version: bigint, _token: string, entries: RecommendationEntry[], _ttl: number, onlyIfUnpublished = false) {
    if (!this.owned || (onlyIfUnpublished && this.published)) return false;
    await this.replace(user,version,entries); this.published = true; return true;
  }
  async acquireGenerationLock() { return !this.locked; }
  released = false;
  async releaseGenerationLock() { this.released = true; }
  async replace(_userId: string, _version: bigint, entries: RecommendationEntry[]) {
    this.replaced = true;
    this.entries = entries;
  }
  async reserve(): Promise<never> { throw new Error('unused'); }
  async refill(): Promise<never> { throw new Error('unused'); }
  async commit() { return true; }
  async release() { return true; }
  async depth() { return 0; }
  async scanReservations() { return []; }
  async deleteStaleVersions() { return 0; }
}

class CapturingRecommendations implements RecommendationPort {
  request: MlRecommendationRequest | null = null;
  async generate(input: MlRecommendationRequest): Promise<Extract<MlRecommendationResponse, {feed_version: number}>> {
    this.request = input;
    return {
      schema_version: 2,
      generation_id: input.generation_id,
      user_id: input.user_id,
      feed_version: ordinaryFeedVersion(input.feed_version),
      model_version: 'test-model',
      context_status: { cold_start_applied: false, locale: 'not_provided' },
      embedding_versions: [], served_ranker: 'heavy', heavy_ranker_selected: true,
      ranker_applied: true, fallback_code: null, fallback_reason: null, retrieval_mode: 'personalized',
      embedding_version: 'test-embedding',
      items: [
        { repo_id: socialRepoId, score: 0.8, source: 'semantic' },
        { repo_id: otherRepoId, score: 0.9, source: 'semantic' },
      ],
    };
  }
}

test('cold onboarding stops when feedback begins, including during ranking', async () => {
  const previous = process.env.FEED_COLD_START_ENABLED;
  const persistence = new GenerationPersistence();
  const queue = new GenerationQueue();
  const ml = new CapturingRecommendations();
  const ordinary = ml.generate.bind(ml);
  try {
    process.env.FEED_COLD_START_ENABLED = 'true';
    const service = new FeedGenerationService(persistence, queue, ml);
    ml.generate = async request => {
      const result = await ordinary(request);
      persistence.feedbackVersion = 1n;
      return result;
    };
    assert.equal((await service.generate(userId)).status, 'stale');
    assert.equal(ml.request?.context.cold_start, true);
    assert.equal(queue.published, false);
    assert.equal((await service.generate(userId)).status, 'generated');
    assert.equal(ml.request?.context.cold_start, false);
  } finally {
    if (previous === undefined) delete process.env.FEED_COLD_START_ENABLED;
    else process.env.FEED_COLD_START_ENABLED = previous;
  }
});

for (const remaining of [[otherRepoId], []]) {
  test(`generation filters exact recent exposure before publication (${remaining.length} unseen)`, async () => {
    const persistence = new GenerationPersistence();
    Object.assign(persistence, { listExposureEligibleRepositoryIds: async () => remaining });
    const queue = new GenerationQueue();
    const result = await new FeedGenerationService(persistence, queue, new CapturingRecommendations()).generate(userId);
    if (remaining.length) {
      assert.deepEqual(result, { status: 'generated', feedVersion: 1n, count: 1 });
      assert.deepEqual(queue.entries.map(item => item.repo_id), remaining);
    } else {
      assert.equal(result.status, 'capacity');
      assert.equal(queue.published, false, 'filtering a nonempty provider batch must not publish false exhaustion');
    }
  });
}

test('feed generation sends followed-owner repositories as bounded ML context', async () => {
  const persistence = new GenerationPersistence();
  const queue = new GenerationQueue();
  const recommendations = new CapturingRecommendations();
  const result = await new FeedGenerationService(
    persistence,
    queue,
    recommendations,
  ).generate(userId, 45);

  assert.equal(recommendations.request?.limit, 45, 'ordinary requests retain their existing ranking budget');
  assert.deepEqual(result, { status: 'generated', feedVersion: 1n, count: 2 });
  assert.deepEqual(recommendations.request?.social_repo_ids, [socialRepoId]);
  assert.equal(queue.replaced, true);
  assert.deepEqual(persistence.validatedRepoIds, [socialRepoId, otherRepoId]);
  assert.deepEqual(queue.entries.map(({ repo_id, summary_id, score, source, model_version }) => ({
    repo_id, summary_id, score, source, model_version,
  })), [
    { repo_id: socialRepoId, summary_id: persistence.identities[1].summary_id,
      score: 0.8, source: 'semantic', model_version: 'test-model' },
    { repo_id: otherRepoId, summary_id: null,
      score: 0.9, source: 'semantic', model_version: 'test-model' },
  ]);
});

test('deep generation passes the bounded SQL remainder to ranking until confirmed exhaustion', async () => {
  const catalog = Array.from({ length: 1205 }, () => crypto.randomUUID().toString());
  const session = crypto.randomUUID();
  const persistence = new GenerationPersistence();
  persistence.identities = catalog.map(repo_id => ({ repo_id, summary_id: null }));
  const served = new Set<string>();
  Object.assign(persistence, {
    listExcludedRepositoryIds: async () => [...served].slice(-500),
    listUnseenRepositoryIds: async (viewer: string, current: string, reserved: string[]) => {
      assert.equal(viewer, userId);
      assert.equal(current, session);
      return catalog.filter(id => !served.has(id) && !reserved.includes(id)).slice(0, 501);
    },
    listExposureEligibleRepositoryIds: async (_: string, ids: string[]) => ids.filter(id => !served.has(id)),
  });
  const provider = new CapturingRecommendations();
  const generate = provider.generate.bind(provider);
  provider.generate = async request => {
    if (served.size < 600) assert.equal(request.candidate_repo_ids, undefined, 'preserve full catalogue ranking');
    assert.ok((request.candidate_repo_ids?.length ?? 0) <= 500);
    const ranked = (request.candidate_repo_ids ?? catalog).filter(id => !request.exclude_repo_ids.includes(id));
    return { ...await generate(request), items: ranked.slice(0, request.limit)
      .map(repo_id => ({ repo_id, score: 1, source: 'semantic' as const })) };
  };
  const queue = new GenerationQueue();
  const generation = new FeedGenerationService(persistence, queue, provider);
  for (let offset = 0; offset < catalog.length; offset += 50) {
    const outcome = await generation.generate(userId, 50, [], 'live', session);
    assert.deepEqual(outcome, { status: 'generated', feedVersion: 1n, count: Math.min(50, catalog.length - offset) });
    for (const entry of queue.entries) served.add(entry.repo_id);
  }
  assert.deepEqual(served, new Set(catalog));
  assert.deepEqual(await generation.generate(userId, 50, [], 'live', session),
    { status: 'generated', feedVersion: 1n, count: 0 });
  assert.deepEqual(provider.request?.candidate_repo_ids, []);
});

function finalWindowPersistence() {
  return Object.assign(new GenerationPersistence(), {
    listExcludedRepositoryIds: async () => Array.from({length: 500}, () => crypto.randomUUID()),
    listUnseenRepositoryIds: async () => [otherRepoId],
  });
}

test('an empty ranking cannot confirm exhaustion for a nonempty SQL remainder', async () => {
  const persistence = finalWindowPersistence();
  const provider = new CapturingRecommendations();
  const generate = provider.generate.bind(provider);
  provider.generate = async request => ({ ...await generate(request), items: [] });
  const queue = new GenerationQueue();
  await assert.rejects(new FeedGenerationService(persistence, queue, provider).generate(userId),
    /ML response does not match the unseen repository window/);
  assert.deepEqual(provider.request?.candidate_repo_ids, [otherRepoId]);
  assert.equal(queue.published, false);
  assert.equal(queue.released, true);
});

test('a saturated exclusion hint window can reach unseen ranked candidates beyond a rejected prefix', async () => {
  const id = (value: number) => `00000000-0000-4000-8000-${String(value).padStart(12, '0')}`;
  const ranked = Array.from({ length: 100 }, (_, index) => ({ repo_id: id(index + 1000), score: 1 - index / 1000, source: 'semantic' as const }));
  const hints = Array.from({ length: 500 }, (_, index) => id(index + 2000));
  const unseen = ranked.slice(45).map(item => item.repo_id);
  const persistence = new GenerationPersistence();
  persistence.identities = ranked.map(item => ({repo_id:item.repo_id,summary_id:null}));
  Object.assign(persistence, {
    listExcludedRepositoryIds: async () => hints,
    listExposureEligibleRepositoryIds: async () => unseen,
  });
  const provider = new CapturingRecommendations();
  const generate = provider.generate.bind(provider);
  provider.generate = async request => {
    const response = await generate(request);
    return {...response,items:ranked.slice(0,request.limit)};
  };
  const queue = new GenerationQueue();
  const result = await new FeedGenerationService(persistence,queue,provider).generate(userId,45);
  assert.deepEqual(result,{status:'generated',feedVersion:1n,count:45});
  assert.equal(provider.request?.limit,100,'overfetch stays inside the existing ML response contract');
  assert.deepEqual(provider.request?.exclude_repo_ids,hints);
  assert.deepEqual(queue.entries.map(item=>item.repo_id),unseen.slice(0,45),'seen candidates remain excluded and queue size stays bounded');
});

test('feed generation rejects an entirely missing or inactive set without replacing the queue', async () => {
  const persistence = new GenerationPersistence();
  persistence.identities = [];
  const queue = new GenerationQueue();

  await assert.rejects(
    new FeedGenerationService(persistence, queue, new CapturingRecommendations()).generate(userId),
    /ML returned no active canonical repositories/,
  );
  assert.equal(queue.replaced, false);
  assert.equal(queue.released, true);
});

test('feed generation takes the current summary identity on each generation', async () => {
  const persistence = new GenerationPersistence();
  const queue = new GenerationQueue();
  const service = new FeedGenerationService(persistence, queue, new CapturingRecommendations());
  await service.generate(userId);
  assert.equal(queue.entries[0].summary_id, persistence.identities[1].summary_id);
  const currentSummary = '00000000-0000-4000-8000-000000000005';
  persistence.identities[1].summary_id = currentSummary;

  await service.generate(userId);
  assert.equal(queue.entries[0].summary_id, currentSummary);
});

test('feed generation repairs a missing ML persona and retries exactly once', async () => {
  const persistence = new GenerationPersistence();
  const queue = new GenerationQueue();
  const recommendations = new CapturingRecommendations();
  let calls = 0;
  const originalGenerate = recommendations.generate.bind(recommendations);
  recommendations.generate = async (input) => {
    calls++;
    if (calls === 1) {
      throw new MlRecommendationError(
        'User vector unavailable', 503, 'persona_unavailable', 'User vector unavailable',
      );
    }
    return originalGenerate(input);
  };
  let repairs = 0;
  const records: Parameters<NonNullable<FeedPersistencePort['recordGenerationAttempt']>>[0][] = [];
  const auditedPersistence: FeedPersistencePort = Object.assign(persistence, {
    recordGenerationAttempt: async (record: typeof records[number]) => { records.push(record); },
  });

  const result = await new FeedGenerationService(
    auditedPersistence,
    queue,
    recommendations,
    600,
    15_000,
    { repair: async () => { repairs++; return 1n; } },
  ).generate(userId, 45);

  assert.equal(result.status, 'generated');
  assert.equal(calls, 2);
  assert.equal(repairs, 1);
  assert.equal(records[0].generation_id, recommendations.request?.generation_id);
  assert.ok(queue.entries.every(entry => entry.generation_id === records[0].generation_id));
});

test('a missing vector in the final candidate window retries without widening the window', async () => {
  const persistence = finalWindowPersistence();
  const provider = new CapturingRecommendations();
  const generate = provider.generate.bind(provider);
  const attempts: string[] = [];
  provider.generate = async request => {
    assert.deepEqual(request.candidate_repo_ids, [otherRepoId]);
    attempts.push(request.generation_id);
    if (attempts.length === 1) throw new MlRecommendationError('Missing profile', 503, 'persona_unavailable');
    const response = await generate(request);
    return { ...response, items: response.items.filter(item => item.repo_id === otherRepoId) };
  };
  const queue = new GenerationQueue();
  const service = new FeedGenerationService(persistence, queue, provider, 600, 15000, { repair: async () => 1n });
  assert.equal((await service.generate(userId)).status, 'generated');
  assert.equal(new Set(attempts).size, 2);
  assert.deepEqual(queue.entries.map(item => item.repo_id), [otherRepoId]);
});

test('a missing vector cannot reset feedback committed while ranking was in flight', async () => {
  const persistence = new GenerationPersistence();
  const provider = new CapturingRecommendations();
  provider.generate = async () => {
    persistence.feedbackVersion++;
    throw new MlRecommendationError('Missing profile', 503, 'persona_unavailable');
  };
  let repairs = 0;
  const queue = new GenerationQueue();
  const service = new FeedGenerationService(persistence, queue, provider, 600, 15000,
    { repair: async () => { repairs++; return 1n; } });
  await assert.rejects(service.generate(userId), /Missing profile/);
  assert.equal(repairs, 0);
  assert.equal(queue.replaced, false);
  assert.equal(queue.released, true);
});

test('feed generation drops stale ML repository IDs while preserving valid personalized ranking', async () => {
  const persistence = new GenerationPersistence();
  persistence.inactive.add(socialRepoId);
  const queue = new GenerationQueue();

  const result = await new FeedGenerationService(
    persistence,
    queue,
    new CapturingRecommendations(),
  ).generate(userId, 45);

  assert.equal(result.status, 'generated');
  assert.deepEqual(queue.entries.map((entry) => entry.repo_id), [otherRepoId]);
});

test('an expired generation cannot overwrite recommendations published by a newer owner',async()=>{
  const queue=new GenerationQueue();const recommendations=new CapturingRecommendations();
  const original=recommendations.generate.bind(recommendations);
  recommendations.generate=async input=>{queue.owned=false;queue.entries=[{...queue.entries[0],repo_id:'newer-owner-result'} as RecommendationEntry];return original(input);};
  const result=await new FeedGenerationService(new GenerationPersistence(),queue,recommendations).generate(userId);
  assert.equal(result.status,'stale');assert.equal(queue.replaced,false);
  assert.equal(queue.entries[0].repo_id,'newer-owner-result');
});

test('long persona repair renews its lease before publishing',async()=>{
  const queue=new GenerationQueue();let renewed!:()=>void;
  const renewal=new Promise<void>(resolve=>{renewed=resolve;});let renewals=0;
  queue.renewGenerationLock=async()=>{renewals++;renewed();return true;};
  const recommendations=new CapturingRecommendations();const original=recommendations.generate.bind(recommendations);let calls=0;
  recommendations.generate=async input=>{if(calls++===0)throw new MlRecommendationError('No persona',503,'persona_unavailable','User vector unavailable');return original(input);};
  // Keep this deterministic without depending on a 30-second provider request.
  const alive=setTimeout(()=>{},1000);
  try {
    const result=await new FeedGenerationService(new GenerationPersistence(),queue,recommendations,600,9,
      {repair:async()=>{await renewal;return 1n;}}).generate(userId);
    assert.equal(result.status,'generated');assert.ok(renewals>=1);assert.equal(queue.replaced,true);
    const atCompletion=renewals;await new Promise(resolve=>setTimeout(resolve,15));
    assert.equal(renewals,atCompletion,'Heartbeat stops when generation finishes');
  }finally{clearTimeout(alive);}
});

test('generation excludes actual exposure and current-session deliveries before enqueueing recommendations', async () => {
  const persistence = new GenerationPersistence();
  let historyArgs: unknown[] = [];
  Object.assign(persistence, {listExcludedRepositoryIds:async (...args:unknown[])=>{historyArgs=args;return [socialRepoId];}});
  const queue = new GenerationQueue(); let queued: string[] = [];
  let completedCount: number | undefined;
  Object.assign(persistence, { recordGenerationAttempt: async (attempt: {status: string; result_count: number}) => {
    if (attempt.status === 'completed') completedCount = attempt.result_count;
  } });
  queue.replace = async (...args: unknown[])=>{queued=(args[2] as {repo_id:string}[]).map(item=>item.repo_id);};
  const recommendations = new CapturingRecommendations();
  await new FeedGenerationService(persistence,queue,recommendations).generate(userId,45,[],'live','browsing-session');
  assert.deepEqual(historyArgs,[userId,'browsing-session',500]);
  assert.deepEqual(recommendations.request?.exclude_repo_ids,[socialRepoId]);
  assert.deepEqual(persistence.validatedRepoIds,[otherRepoId], 'validate only unexcluded identities without card hydration');
  assert.deepEqual(queued,[otherRepoId]);
  assert.equal(completedCount, 1, 'record the canonical items actually enqueued');
});

test('generation combines unique exclusions within the existing 500-ID ML contract',async()=>{
  const persistence = new GenerationPersistence();
  const history=Array.from({length:500},(_,i)=>`00000000-0000-4000-8000-${String(i+10).padStart(12,'0')}`);
  Object.assign(persistence,{listExcludedRepositoryIds:async()=>history});
  const recommendations = new CapturingRecommendations();
  await new FeedGenerationService(persistence,new GenerationQueue(),recommendations).generate(userId,45,[socialRepoId,socialRepoId]);
  assert.equal(recommendations.request?.exclude_repo_ids.length,500);
  assert.equal(new Set(recommendations.request?.exclude_repo_ids).size,500);
  assert.equal(recommendations.request?.exclude_repo_ids[0],socialRepoId);
});


test('prewarm preserves a successful same-version feed after every card was consumed', async () => {
  const persistence = new GenerationPersistence();
  const queue = new GenerationQueue();
  const recommendations = new CapturingRecommendations();
  const service = new FeedGenerationService(persistence, queue, recommendations);
  await service.generate(userId);
  const firstRequest = recommendations.request;
  queue.entries = []; // Page one consumed the generated list; depth is not success evidence.
  queue.replaced = false;
  assert.deepEqual(await service.generate(userId,45,[],'prewarm'), { status: 'satisfied', feedVersion: 1n });
  assert.equal(recommendations.request, firstRequest);
  assert.equal(queue.replaced, false);
  queue.published = false; // Lost Redis witness: durable success remains fail-closed.
  assert.equal((await service.generate(userId,45,[],'prewarm')).status, 'satisfied');
  assert.equal(queue.replaced, false);
});

test('prewarm recovers publication-before-SQL crash without replacing an empty successful feed', async () => {
  const persistence = new GenerationPersistence();
  persistence.failPublicationRecord = true;
  const queue = new GenerationQueue();
  const recommendations = new CapturingRecommendations();
  recommendations.generate = async input => ({ schema_version: 2, generation_id: input.generation_id,
    user_id: input.user_id, feed_version: ordinaryFeedVersion(input.feed_version), model_version: 'test', embedding_version: 'test', items: [],
    context_status: { cold_start_applied: false, locale: 'not_provided' },
    embedding_versions: [], served_ranker: 'heavy', heavy_ranker_selected: true,
    ranker_applied: true, fallback_code: null, fallback_reason: null, retrieval_mode: 'personalized' });
  const service = new FeedGenerationService(persistence, queue, recommendations);
  await assert.rejects(service.generate(userId,45,[],'prewarm'), /publication SQL unavailable/);
  assert.equal(queue.published, true);
  assert.deepEqual(queue.entries, []);
  queue.replaced = false;
  persistence.failPublicationRecord = false;
  assert.equal((await service.generate(userId,45,[],'prewarm')).status, 'satisfied');
  assert.equal(queue.replaced, false);
  assert.equal(persistence.published, true);
});

test('prewarm retries an unsuccessful lock holder but fences an obsolete claim before publication', async () => {
  const persistence = new GenerationPersistence();
  const queue = new GenerationQueue();
  const recommendations = new CapturingRecommendations();
  const service = new FeedGenerationService(persistence, queue, recommendations);
  queue.locked = true;
  assert.equal((await service.generate(userId,45,[],'prewarm')).status, 'coalesced');
  queue.locked = false;
  let current = true;
  const read = persistence.listActiveRepositoryIdentities.bind(persistence);
  persistence.listActiveRepositoryIdentities = async ids => { current = false; return read(ids); };
  assert.equal((await service.generate(userId,45,[],'prewarm',undefined, {
    feedVersion: 1n,isCurrent: async () => current,
  })).status, 'stale');
  assert.equal(queue.published, false);
  persistence.listActiveRepositoryIdentities = read;
  assert.equal((await service.generate(userId,45,[],'prewarm')).status, 'generated');
});


test('undelivered current profile cannot issue ML generation or publish', async () => {
  const persistence = new GenerationPersistence(); persistence.delivered = false;
  const queue = new GenerationQueue(); const recommendations = new CapturingRecommendations();
  const outcome = await new FeedGenerationService(persistence, queue, recommendations).generate(userId);
  assert.equal(outcome.status, 'stale');
  assert.equal(recommendations.request, null);
  assert.equal(queue.replaced, false);
});

test('legacy repair proves the exact profile before requesting recommendations', async () => {
  const persistence = new GenerationPersistence(); persistence.delivered = false;
  const queue = new GenerationQueue(); const recommendations = new CapturingRecommendations();
  const generation = new FeedGenerationService(persistence, queue, recommendations, 600, 15_000, {
    repair: async () => { persistence.delivered = true; return persistence.profileVersion; },
  });
  assert.equal((await generation.generate(userId)).status, 'generated');
  assert.notEqual(recommendations.request, null);
});

test('profile change during ML blocks publication even when a broken writer kept the feed version', async () => {
  const persistence = new GenerationPersistence(); const queue = new GenerationQueue();
  const recommendations = new CapturingRecommendations();
  const generate = recommendations.generate.bind(recommendations);
  recommendations.generate = async input => {
    const response = await generate(input); persistence.profileVersion = 2n; return response;
  };
  assert.equal((await new FeedGenerationService(persistence, queue, recommendations).generate(userId)).status, 'stale');
  assert.equal(queue.replaced, false);
});

test('serve-only ambiguity does not falsely complete prewarm as ML success', async () => {
  const persistence = new GenerationPersistence(); persistence.served = true;
  const queue = new GenerationQueue(); const recommendations = new CapturingRecommendations();
  const outcome = await new FeedGenerationService(persistence, queue, recommendations).generate(userId, 45, [], 'prewarm');
  assert.equal(outcome.status, 'stale');
  assert.equal(persistence.published, false);
  assert.equal(recommendations.request, null);
});

test('persona repair retry retains one operation deadline and remains limited to one retry', async () => {
  const queue = new GenerationQueue();
  const deadlines: number[] = [];
  let repairs = 0;
  const recommendations: RecommendationPort = {
    async generate(_input, work) {
      deadlines.push(work!.deadline);
      throw new MlRecommendationError('No persona', 503, 'persona_unavailable');
    },
  };
  const service = new FeedGenerationService(new GenerationPersistence(), queue, recommendations, 600, 15000,
    { repair: async () => { repairs++; return 1n; } }, undefined, false, { timeoutMs: 2000, repairTimeoutMs: 1 });
  await assert.rejects(service.generate(userId), /No persona/);
  assert.equal(repairs, 1);
  assert.equal(deadlines.length, 2);
  assert.equal(deadlines[0], deadlines[1], 'repair and retry must not reset the job budget');
  assert.equal(queue.released, true);
});

test('exhausted generation budget prevents publication and new durable persona work', async () => {
  const queue = new GenerationQueue();
  let repairs = 0;
  const recommendations: RecommendationPort = {
    async generate() { throw new MlRecommendationError('No persona', 503, 'persona_unavailable'); },
  };
  const service = new FeedGenerationService(new GenerationPersistence(), queue, recommendations, 600, 15000,
    { repair: async () => { repairs++; return 1n; } }, undefined, false, { timeoutMs: 20, repairTimeoutMs: 30 });
  await assert.rejects(service.generate(userId), /operation budget exhausted/);
  assert.equal(repairs, 0, 'do not start a durable repair that cannot fit its full transport budget');
  assert.equal(queue.replaced, false);
  assert.equal(queue.released, true);
});

test('a slow persona lookup cannot start delivery after the generation budget expires', async () => {
  const persistence = new GenerationPersistence(); persistence.delivered = false;
  let delivered = false;
  const repair = new PersonaRepairService(Object.assign(persistence, {
    getMlOnboardingJob: async () => {
      await new Promise(resolve => setTimeout(resolve, 60));
      return { profile_version: '1' } as never;
    },
    recordMlProfileDelivered: async () => true,
  }), {
    deliverOnboarding: async () => {
      delivered = true;
      return { accepted: true, retryable: false, status_code: 200 };
    },
  });
  const service = new FeedGenerationService(
    persistence, new GenerationQueue(), new CapturingRecommendations(), 600, 15_000,
    repair, undefined, false, { timeoutMs: 1_050, repairTimeoutMs: 1 },
  );
  await assert.rejects(service.generate(userId), /operation budget exhausted/);
  assert.equal(delivered, false, 'lookup latency must be charged before starting durable ML delivery');
});

test('a slow recommendation port keeps ownership until real completion but cannot publish after deadline', async () => {
  const queue = new GenerationQueue();
  const original = new CapturingRecommendations();
  const recommendations: RecommendationPort = { async generate(input) {
    await new Promise(resolve => setTimeout(resolve, 20)); return original.generate(input);
  } };
  const service = new FeedGenerationService(new GenerationPersistence(), queue, recommendations, 600, 15000,
    undefined, undefined, false, { timeoutMs: 5, repairTimeoutMs: 1 });
  await assert.rejects(service.generate(userId), /operation budget exhausted/);
  assert.equal(queue.replaced, false);
  assert.equal(queue.released, true);
});

test('publication already started finishes durable acknowledgement after budget expiry', async () => {
  const persistence = new GenerationPersistence();
  const queue = new GenerationQueue();
  const publish = queue.publishGeneration.bind(queue);
  queue.publishGeneration = async (...args) => {
    await new Promise(resolve => setTimeout(resolve, 80));
    return publish(...args);
  };
  const result = await new FeedGenerationService(persistence, queue, new CapturingRecommendations(), 600, 15000,
    undefined, undefined, false, { timeoutMs: 50, repairTimeoutMs: 1 }).generate(userId);
  assert.equal(result.status, 'generated');
  assert.equal(persistence.published, true, 'late acknowledgement preserves the durable publication witness');
  assert.equal(queue.released, true);
});
test('social projection is disabled by default and enabled evidence reaches only the authenticated ML request', async () => {
  const persistence = new GenerationPersistence();
  let lookups = 0;
  const evidence = [{ repo_id: socialRepoId, owner_github_id: '123', source: 'followed_owner' as const,
    support: 1, source_score: 0.25 }];
  const projected = Object.assign(persistence, { listSocialRepositoryCandidates: async (user: string, limit: number) => {
    assert.equal(user, userId); assert.equal(limit, 100); lookups++; return evidence;
  } });
  const disabled = new CapturingRecommendations();
  await new FeedGenerationService(projected, new GenerationQueue(), disabled).generate(userId);
  assert.equal(lookups, 0);
  assert.equal(disabled.request?.social_candidates, undefined);
  const enabled = new CapturingRecommendations();
  await new FeedGenerationService(projected, new GenerationQueue(), enabled, 600, 15000, undefined, undefined, true).generate(userId);
  assert.equal(lookups, 1);
  assert.deepEqual(enabled.request?.social_candidates, evidence);
  assert.deepEqual(enabled.request?.social_repo_ids, [socialRepoId], 'Legacy boost remains compatible.');
});

test('social projection failure releases generation without publishing an invented candidate set', async () => {
  const persistence = Object.assign(new GenerationPersistence(), {
    listSocialRepositoryCandidates: async () => { throw new Error('social projection unavailable'); },
  });
  const queue = new GenerationQueue(); const ml = new CapturingRecommendations();
  await assert.rejects(new FeedGenerationService(persistence, queue, ml, 600, 15000, undefined, undefined, true)
    .generate(userId), /social projection unavailable/);
  assert.equal(queue.released, true); assert.equal(queue.published, false); assert.equal(ml.request, null);
});

test('current explicit negatives filter every ML source independently of bounded exposure history', async () => {
  const persistence=new GenerationPersistence();
  let viewer: string | undefined;
  persistence.listPreferenceEligibleRepositoryIds=async (user, ids) => {viewer=user;return ids.filter(id=>id!==socialRepoId);};
  const queue=new GenerationQueue();
  const result=await new FeedGenerationService(persistence,queue,new CapturingRecommendations()).generate(userId);
  assert.equal(viewer,userId);
  assert.deepEqual(queue.entries.map(item=>item.repo_id),[otherRepoId]);
  assert.deepEqual(result,{status:'generated',feedVersion:1n,count:1});
});

test('an entirely preference-filtered ML batch remains retryable rather than publishing exhaustion', async () => {
  const persistence=new GenerationPersistence();
  persistence.listPreferenceEligibleRepositoryIds=async ()=>[];
  const records: Parameters<NonNullable<FeedPersistencePort['recordGenerationAttempt']>>[0][] = [];
  const audited = Object.assign(persistence,{recordGenerationAttempt:async (record:typeof records[number])=>{records.push(record);}});
  const queue=new GenerationQueue();
  const result=await new FeedGenerationService(audited,queue,new CapturingRecommendations()).generate(userId);
  assert.deepEqual(result,{status:'capacity',feedVersion:1n});
  assert.equal(queue.published,false); assert.equal(queue.released,true);
  assert.equal(records.length,1,'filtered generation must have a durable attempt outcome');
  assert.equal(records[0].status,'coalesced'); assert.equal(records[0].error_code,'FEED_PREFERENCE_FILTERED');
  assert.equal(records[0].user_id,userId); assert.equal(records[0].feed_version,1n); assert.equal(records[0].result_count,0);
});


test('social lookup receives current history and request exclusions before candidate caps', async () => {
  const persistence = new GenerationPersistence();
  const history = '00000000-0000-4000-8000-000000000010';
  const explicit = '00000000-0000-4000-8000-000000000011';
  persistence.listExcludedRepositoryIds = async () => [history];
  let lookedUp = false;
  const projected = Object.assign(persistence, {
    listSocialRepositoryCandidates: async (user: string, limit: number, excluded?: string[]) => {
      assert.equal(user, userId); assert.equal(limit, 100);
      assert.deepEqual(excluded, [explicit, history]); lookedUp = true; return [];
    },
  });
  const ml = new CapturingRecommendations();
  await new FeedGenerationService(projected, new GenerationQueue(), ml, 600, 15000, undefined, undefined, true)
    .generate(userId,45,[explicit]);
  assert.equal(lookedUp, true);
  assert.deepEqual(ml.request?.exclude_repo_ids, [explicit,history]);
});


function invalidRecommendations() {
  return Number((snapshotMetrics().counters as Record<string,number>)['feed_v2_invalid_repository_recommendations_total:[]'] ?? 0);
}

test('canonical invalid recommendations are counted and rejected before current preference filtering', async () => {
  const persistence = new GenerationPersistence();
  persistence.inactive = new Set([socialRepoId,otherRepoId]);
  persistence.listPreferenceEligibleRepositoryIds=async (_user,ids)=>ids.filter(id=>!persistence.inactive.has(id));
  const queue = new GenerationQueue(), before=invalidRecommendations();
  await assert.rejects(new FeedGenerationService(persistence,queue,new CapturingRecommendations()).generate(userId),/no active canonical repositories/);
  assert.equal(invalidRecommendations()-before,2);
  assert.equal(queue.published,false); assert.equal(queue.released,true);
});

test('mixed inactive and disliked candidates retain invalid diagnostics and a filtered outcome', async () => {
  const persistence = new GenerationPersistence(); persistence.inactive.add(socialRepoId);
  const records: Parameters<NonNullable<FeedPersistencePort['recordGenerationAttempt']>>[0][]=[];
  const audited=Object.assign(persistence,{recordGenerationAttempt:async (record:typeof records[number])=>{records.push(record);}});
  persistence.listPreferenceEligibleRepositoryIds=async (_user,ids)=>{assert.deepEqual(ids,[otherRepoId]);return [];};
  const queue=new GenerationQueue(),before=invalidRecommendations();
  const result=await new FeedGenerationService(audited,queue,new CapturingRecommendations()).generate(userId);
  assert.equal(result.status,'capacity'); assert.equal(queue.published,false);
  assert.equal(invalidRecommendations()-before,1);
  assert.equal(records.length,1); assert.equal(records[0].status,'coalesced');
  assert.equal(records[0].error_code,'FEED_PREFERENCE_FILTERED');
});

test('a batch entirely excluded by cross-session hints remains retryable in default queue mode', async () => {
  const persistence = new GenerationPersistence();
  persistence.listExcludedRepositoryIds = async () => [socialRepoId, otherRepoId];
  const queue = new GenerationQueue();
  const result = await new FeedGenerationService(persistence, queue, new CapturingRecommendations()).generate(userId);
  assert.deepEqual(result, { status: 'capacity', feedVersion: 1n });
  assert.equal(queue.published, false);
  assert.equal(queue.released, true);
});

test('generation overlaps independent history and followed reads while retaining exclusions', async () => {
  const persistence = new GenerationPersistence();
  let release!: () => void; let historyStarted=false; let followedStarted=false;
  const held=new Promise<void>(resolve=>{release=resolve;});
  persistence.listExcludedRepositoryIds=async()=>{historyStarted=true;await held;return [socialRepoId];};
  persistence.listFollowedRepositoryIds=async()=>{followedStarted=true;return [socialRepoId];};
  const ml=new CapturingRecommendations();
  const operation=new FeedGenerationService(persistence,new GenerationQueue(),ml).generate(userId,45);
  try {
    for(let i=0;i<10&&!historyStarted;i++)await new Promise(resolve=>setImmediate(resolve));
    assert.equal(historyStarted,true);
    assert.equal(followedStarted,true,'followed lookup must start while history remains pending');
  }finally{release();await operation;}
  assert.deepEqual(ml.request?.exclude_repo_ids,[socialRepoId]);
  assert.deepEqual(ml.request?.social_repo_ids,[socialRepoId]);
});

test('a failed history read retains generation admission until the parallel read exits', async () => {
  const persistence=new GenerationPersistence();const queue=new GenerationQueue();
  const failure=new Error('history unavailable');let release!:()=>void;let followedStarted=false;let ended=false;
  const held=new Promise<void>(resolve=>{release=resolve;});
  persistence.listExcludedRepositoryIds=async()=>{throw failure;};
  persistence.listFollowedRepositoryIds=async()=>{followedStarted=true;await held;return [];};
  const operation=new FeedGenerationService(persistence,queue,new CapturingRecommendations()).generate(userId);
  const observed=operation.then(()=>{ended=true;},error=>{ended=true;assert.equal(error,failure);});
  try {
    for(let i=0;i<10&&!followedStarted;i++)await new Promise(resolve=>setImmediate(resolve));
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(ended,false);assert.equal(queue.released,false);
  }finally{release();await observed;}
  assert.equal(queue.released,true);
});
