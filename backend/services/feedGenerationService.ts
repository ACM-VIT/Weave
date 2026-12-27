import type { FeedIntentScope } from '../contracts/feedIntent.js';
import type { MlAppliedModelContext } from '../contracts/ml.v2.js';
import { parseAppliedModelContext } from './modelOperationValidation.js';
import type { MlRecommendationRequest } from '../contracts/ml.v2.js';
import type { ScoringCaptureConfig } from '../config/scoringCapture.js';
import type { ScoringPersistencePort } from '../ports/scoringPersistencePort.js';
import { validateCapturedRecommendation } from './capturedRecommendation.js';
import crypto from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { FEED_REPAIR_ACK_MARGIN_MS, feedGenerationBudget } from '../config/ml.js';

import type { FeedPersistencePort } from '../ports/feedPersistencePort.js';
import type { RecommendationPort } from '../ports/recommendationPort.js';
import type { FeedQueuePort } from '../redis/feedQueue.js';
import { incrementMetric } from '../observability/metrics.js';
import { canonicalEntries } from './feedV2Service.js';
import { isMissingPersonaRecommendationError } from './mlService.js';
import type { PersonaRepairService } from './personaRepairService.js';

export interface IndexedFeedRefillPolicy { maxQueueDepth: number }
export interface FeedRefillRequest { expectedVersion: bigint; lowWatermark: number }

export type FeedGenerationOutcome =
  | { status: 'generated'; feedVersion: bigint; count: number }
  | { status: 'coalesced' | 'stale' | 'satisfied' | 'capacity'; feedVersion: bigint };

export interface FeedGenerationFence {
  feedVersion: bigint;
  isCurrent: () => Promise<boolean>;
}

export class FeedGenerationDeadlineError extends Error {
  constructor() { super('Feed generation operation budget exhausted.'); }
}

export class FeedGenerationService {
  private readonly coldStartEnabled = process.env.FEED_COLD_START_ENABLED?.trim() === 'true';

  constructor(
    private readonly persistence: FeedPersistencePort,
    private readonly queue: FeedQueuePort,
    private readonly recommendations: RecommendationPort,
    private readonly queueTtlSeconds = 600,
    private readonly lockTtlMs = 15_000,
    private readonly personaRepair?: Pick<PersonaRepairService, 'repair'>,
    private readonly indexedRefill?: IndexedFeedRefillPolicy,
    private readonly socialCandidatesEnabled = false,
    private readonly budget = feedGenerationBudget(),
    private readonly scoringCapture?: { config: Extract<ScoringCaptureConfig, {enabled:true}>; persistence: ScoringPersistencePort },
    private readonly intent?:{scope:FeedIntentScope;isCurrent:()=>Promise<boolean>;persist:(generationId:string,applied:MlAppliedModelContext)=>Promise<void>},
  ) {
    if (!Number.isSafeInteger(budget.timeoutMs) || budget.timeoutMs < 1
      || !Number.isSafeInteger(budget.repairTimeoutMs) || budget.repairTimeoutMs < 1) {
      throw new Error('Feed generation budgets must be positive integer milliseconds.');
    }
    if (indexedRefill && (!Number.isInteger(indexedRefill.maxQueueDepth)
      || indexedRefill.maxQueueDepth < 2 || indexedRefill.maxQueueDepth > 100)) {
      throw new Error('Indexed feed queue target must be an integer between 2 and 100.');
    }
  }

  async generate(
    userId: string,
    limit = 45,
    excludeRepoIds: string[] = [],
    mode: 'live' | 'prewarm' = 'live',
    sessionId?: string,
    fence?: FeedGenerationFence,
    refill?: FeedRefillRequest,
  ): Promise<FeedGenerationOutcome> {
    // One budget starts before persistence/lock work, and is never reset by a
    // persona repair retry. This is the job lifetime, not the feed observer.
    const deadline = performance.now() + this.budget.timeoutMs;
    const requireBudget = (minimumMs = 0) => {
      if (deadline - performance.now() <= minimumMs) throw new FeedGenerationDeadlineError();
    };
    const context = await this.persistence.getGenerationContext?.(userId);
    if(context?.modelPolicySha256&&!this.intent)return {status:'stale',feedVersion:context.feedVersion};
    const feedVersion = context?.feedVersion ?? await this.persistence.getFeedVersion(userId);
    const coldStart = this.coldStartEnabled && !this.intent && context?.feedbackVersion === 0n
      && !context.modelPolicySha256;
    if (this.persistence.getGenerationContext && !context) return { status: 'stale', feedVersion };
    if (refill && (!this.indexedRefill || refill.expectedVersion !== feedVersion)) {
      return { status: 'stale', feedVersion };
    }
    requireBudget();
    const token = crypto.randomUUID();
    let generationId = crypto.randomUUID();
    const started = Date.now();
    const current = async (forMissingVector = false) => {
      if(this.intent&&!await this.intent.isCurrent())return false;
      const latest = await this.persistence.getGenerationContext?.(userId);
      // Recreating a missing point starts at feedback version zero. A prior
      // event, even one accepted during ranking, needs ordered recovery.
      if ((forMissingVector || coldStart) && (latest?.feedbackVersion !== 0n || latest.modelPolicySha256)) return false;
      const unchanged = context
        ? latest?.feedVersion === feedVersion && latest.profileVersion === context.profileVersion && latest.delivered
        : await this.persistence.getFeedVersion(userId) === feedVersion;
      return unchanged && (!fence || (fence.feedVersion === feedVersion && await fence.isCurrent()));
    };
    if (fence && (fence.feedVersion !== feedVersion || !await fence.isCurrent())) return { status: 'stale', feedVersion };
    if (!await this.queue.acquireGenerationLock(userId, feedVersion, token, this.lockTtlMs)) {
      await this.persistence.recordGenerationAttempt?.({
        generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
        status: 'coalesced', latency_ms: Date.now() - started, result_count: 0,
      });
      return { status: 'coalesced', feedVersion };
    }
    let leaseLost = false;
    let renewal: Promise<void> | undefined;
    const heartbeat = setInterval(() => {
      if (renewal || leaseLost) return;
      renewal = this.queue.renewGenerationLock(userId, feedVersion, token, this.lockTtlMs)
        .then(owned => { if (!owned) leaseLost = true; })
        .catch(() => { leaseLost = true; })
        .finally(() => { renewal = undefined; });
    }, Math.max(1, Math.floor(this.lockTtlMs / 3)));
    heartbeat.unref();
    try {
      requireBudget();
      // Repair runs under the existing per-user/version generation lock and
      // heartbeat, so legacy first requests coalesce rather than fan out.
      if (context && !context.delivered) {
        if (!this.personaRepair) return { status: 'stale', feedVersion };
        // Durable onboarding cannot be cancelled halfway through writes. Admit
        // it only with its full transport budget plus acknowledgement margin.
        requireBudget(this.budget.repairTimeoutMs + FEED_REPAIR_ACK_MARGIN_MS);
        const delivered = await this.personaRepair.repair(userId, {
          deadline,
          minimumRemainingMs: this.budget.repairTimeoutMs + FEED_REPAIR_ACK_MARGIN_MS,
        });
        if (delivered !== context.profileVersion) return { status: 'stale', feedVersion };
      }
      if (!await current()) return { status: 'stale', feedVersion };
      requireBudget();
      if (mode === 'prewarm') {
        // A lock collision is not success. Once we own the lock, either a
        // durable witness or the atomic Redis witness proves publication.
        const published = await this.persistence.hasPublishedGeneration?.(userId, feedVersion)
          || await this.queue.hasPublishedGeneration(userId, feedVersion);
        if (published) {
          if (!await current()) return { status: 'stale', feedVersion };
          await this.persistence.markGenerationPublished?.(userId, feedVersion);
          return { status: 'satisfied', feedVersion };
        }
        // A serve alone may be fallback or an ambiguous lost publication, not
        // proof of current-profile ML success. Preserve it without completing.
        if (await this.persistence.hasServedFeed?.(userId, feedVersion)) return { status: 'stale', feedVersion };
      }
      if (this.indexedRefill && (!this.queue.generationState || !this.queue.append)) {
        throw new Error('Indexed feed refill requires reservation-aware queue support.');
      }
      const state = this.indexedRefill ? await this.queue.generationState!(userId, feedVersion, token) : undefined;
      if (state === null) return { status: 'coalesced', feedVersion };
      const generationLimit = this.indexedRefill
        ? Math.max(0, Math.min(limit, this.indexedRefill.maxQueueDepth - state!.remainingDepth,
          500 - state!.occupiedCount)) : limit;
      if (generationLimit === 0) {
        await this.persistence.recordGenerationAttempt?.({
          generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
          status: 'coalesced', latency_ms: Date.now() - started, result_count: 0,
          error_code: 'FEED_RESERVATION_CAPACITY',
        });
        return { status: 'capacity', feedVersion };
      }
      if (refill && state!.remainingDepth >= refill.lowWatermark) return { status: 'coalesced', feedVersion };
      requireBudget();
      const [historyResult, followedResult] = await Promise.allSettled([
        this.persistence.listExcludedRepositoryIds(userId, sessionId, 500),
        this.persistence.listFollowedRepositoryIds(userId, 500).catch(error => {
          console.error('[FeedGenerationService] Failed to load followed-owner repositories:', error);
          return [] as string[];
        }),
      ]);
      if (historyResult.status === 'rejected') throw historyResult.reason;
      if (followedResult.status === 'rejected') throw followedResult.reason;
      const history = historyResult.value;
      const socialRepoIds = followedResult.value;
      // Preserve every bounded snapshot/history exclusion locally even when
      // ML's 500-ID request limit cannot hold the complete union.
      const indexedExclusions = [
        ...(state?.excludedRepoIds ?? []), ...excludeRepoIds.slice(0, 500), ...history.slice(0, 500),
      ];
      const excludedIds = new Set(this.indexedRefill
        ? indexedExclusions : [...new Set([...excludeRepoIds, ...history])].slice(0, 500));
      const excluded = [...excludedIds].slice(0, 500);
      requireBudget();
      const socialCandidates = this.socialCandidatesEnabled && this.persistence.listSocialRepositoryCandidates
        ? await this.persistence.listSocialRepositoryCandidates(userId, 100, [...excludedIds]) : undefined;
      if (leaseLost || !await current()) return { status: 'stale', feedVersion };
      requireBudget();
      const capture = this.scoringCapture?.config.userIds.has(userId) ? this.scoringCapture : undefined;
      const rank = async (candidates?: string[], retry = false) => {
        const requestBase = {
          schema_version: 2,
          generation_id: generationId,
          user_id: userId,
          limit: candidates === undefined && excluded.length === 500 ? 100 : generationLimit,
          ...(candidates === undefined ? {} : { candidate_repo_ids: candidates }),
          exclude_repo_ids: excluded,
          social_repo_ids: socialRepoIds,
          ...(socialCandidates === undefined ? {} : { social_candidates: socialCandidates }),
          context: { cold_start: coldStart },

        } as const;
        const request: MlRecommendationRequest = capture
          ? { ...requestBase, feed_version: feedVersion.toString(), scoring_capture: {schema_version:1,encoding:'float32-le-v1'},...(this.intent?{model_context:this.intent.scope.context}:{}) }
          : this.intent?{ ...requestBase,feed_version:feedVersion.toString(),model_context:this.intent.scope.context }
          : { ...requestBase,feed_version:Number(feedVersion) };
        let response: Awaited<ReturnType<RecommendationPort['generate']>>;
        try {
          response = await this.recommendations.generate(request, { deadline, ...(capture ? { scoringCaptureCapability: capture.config.capability } : {}) });
        } catch (error) {
          if (retry || !this.personaRepair || !isMissingPersonaRecommendationError(error)
            || !await current(true) || leaseLost) throw error;
          requireBudget(this.budget.repairTimeoutMs + FEED_REPAIR_ACK_MARGIN_MS);
          incrementMetric('feed_v2_persona_repairs_total');
          const repaired = await this.personaRepair.repair(userId, {
            deadline,
            minimumRemainingMs: this.budget.repairTimeoutMs + FEED_REPAIR_ACK_MARGIN_MS,
          });
          if ((context && repaired !== context.profileVersion) || !await current()) return { status: 'stale', feedVersion } as const;
          generationId = crypto.randomUUID();
          requireBudget();
          response = await this.recommendations.generate({
            ...request,
            generation_id: generationId,
          }, { deadline, ...(capture ? { scoringCaptureCapability: capture.config.capability } : {}) });
        }
        requireBudget();
        if(this.intent)await this.intent.persist(generationId,parseAppliedModelContext('model_context' in response?response.model_context:undefined));
        if (leaseLost || !await current()) {
          await this.persistence.recordGenerationAttempt?.({
            generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
            status: 'stale', latency_ms: Date.now() - started, result_count: response.items.length,
          });
          return { status: 'stale', feedVersion } as const;
        }
        // Store the complete validated provider candidate set before filtering or
        // publishing references. No private material is ever handed to Redis.
        let capturedReferences: Awaited<ReturnType<ScoringPersistencePort['persist']>>['references'] = [];
        if (capture) {
          const validated = validateCapturedRecommendation(response, { ...request, generation_id: generationId });
          if (validated) {
            if (!('scoring_context' in response) || (context && response.scoring_context.profile_version !== context.profileVersion.toString())) {
              return { status: 'stale', feedVersion } as const;
            }
            capturedReferences = (await capture.persistence.persist(validated, capture.config.policy)).references;
            requireBudget();
            if (leaseLost || !await current()) {
              await capture.persistence.recordWitness(userId,generationId,'stale');
              return { status: 'stale', feedVersion } as const;
            }
          }
        }
        const allowed = candidates && new Set(candidates);
        if (allowed && (response.items.some(item => !allowed.has(item.repo_id))
          || (allowed.size > 0 && !response.items.length))) {
          throw new Error('ML response does not match the unseen repository window.');
        }
        const seen = new Set<string>();
        const items = response.items.filter(item => {
          if (excludedIds.has(item.repo_id) || seen.has(item.repo_id)) return false;
          seen.add(item.repo_id); return true;
        });
        requireBudget();
        // Canonical failures are provider diagnostics, distinct from current
        // user preferences: the eligibility query intentionally rejects both.
        const eligibility = await this.persistence.listCandidateEligibility?.(userId, items.map(item => item.repo_id));
        const projections = eligibility?.identities ?? await this.persistence.listActiveRepositoryIdentities(items.map(item => item.repo_id));
        const summaries = new Map(projections.map(repo => [repo.repo_id, repo.summary_id]));
        const activeRepoIds = new Set(projections.map(repo => repo.repo_id));
        const canonicalItems = items.filter(item => activeRepoIds.has(item.repo_id));
        const invalidCount = items.length - canonicalItems.length;
        for (let index = 0; index < invalidCount; index++) {
          incrementMetric('feed_v2_invalid_repository_recommendations_total');
        }
        if (items.length > 0 && canonicalItems.length === 0) throw new Error('ML returned no active canonical repositories.');
        const exposureEligible = eligibility ? new Set(eligibility.exposureIds) : this.persistence.listExposureEligibleRepositoryIds
          ? new Set(await this.persistence.listExposureEligibleRepositoryIds(userId, canonicalItems.map(item => item.repo_id)))
          : activeRepoIds;
        const eligible = new Set(eligibility?.preferenceIds ?? await this.persistence.listPreferenceEligibleRepositoryIds(userId, canonicalItems.map(item => item.repo_id)));
        const served = sessionId && excluded.length === 500 && this.persistence.listServedRepositoryIds
          ? new Set(await this.persistence.listServedRepositoryIds(userId, sessionId, canonicalItems.map(item => item.repo_id)))
          : undefined;
        const usableItems = canonicalItems.filter(item => eligible.has(item.repo_id)
          && exposureEligible.has(item.repo_id) && !served?.has(item.repo_id));
        return { response, capturedReferences, canonicalItems, eligible, usableItems, summaries };
      };
      // A complete remainder can be ranked directly. If more than 500 remain,
      // keep global ranking unless its entire first page was already served.
      const unseen = excluded.length === 500
        ? await this.persistence.listUnseenRepositoryIds?.(userId, sessionId,
          [...(state?.excludedRepoIds ?? []), ...excludeRepoIds.slice(0, 500)])
        : undefined;
      if (unseen?.length === 0 && (state?.occupiedCount || excludeRepoIds.length)) {
        return { status: 'capacity', feedVersion };
      }
      requireBudget();
      const overflow = unseen && unseen.length > 500;
      let ranked = await rank(overflow ? undefined : unseen);
      if (ranked.status === 'stale') return ranked;
      if (unseen && overflow && ranked.response.items.length && !ranked.usableItems.length) {
        if (capture && ranked.capturedReferences.length) {
          await capture.persistence.recordWitness(userId, generationId, 'stale');
        }
        if (leaseLost || !await current()) return { status: 'stale', feedVersion };
        requireBudget();
        generationId = crypto.randomUUID();
        ranked = await rank(unseen.slice(0, 500), true);
        if (ranked.status === 'stale') return ranked;
      }
      const { response, capturedReferences, canonicalItems, eligible, usableItems, summaries } = ranked;
      if (canonicalItems.length > 0 && usableItems.length === 0) {
        await this.persistence.recordGenerationAttempt?.({
          generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
          status: 'coalesced', latency_ms: Date.now() - started, result_count: 0,
          error_code: canonicalItems.some(item => eligible.has(item.repo_id))
            ? 'FEED_RECENT_EXPOSURE_FILTERED' : 'FEED_PREFERENCE_FILTERED',
        });
        return { status: 'capacity', feedVersion };
      }
      // Profile updates advance the feed namespace in their source transaction;
      // a racing old builder can publish only under the obsolete namespace.
      if (leaseLost || !await current()) return { status: 'stale', feedVersion };
      // A durable serve/success may have appeared while ML was running (for
      // example a Redis-outage fallback). Preserve it rather than resetting it.
      if (mode === 'prewarm' && await this.persistence.hasPublishedGeneration?.(userId, feedVersion)) {
        await this.persistence.markGenerationPublished?.(userId, feedVersion);
        return { status: 'satisfied', feedVersion };
      }
      if (mode === 'prewarm' && await this.persistence.hasServedFeed?.(userId, feedVersion)) return { status: 'stale', feedVersion };
      const canonical = canonicalEntries(this.indexedRefill || excluded.length === 500
        ? usableItems.slice(0, generationLimit) : usableItems,
        response.model_version, summaries, response.generation_id).map(entry => {
          if (!capture) return entry;
          const reference = capturedReferences.find(reference => reference.repo_id === entry.repo_id);
          if (!reference) throw new Error('SCORING_CAPTURE_REFERENCE_UNAVAILABLE');
          return { ...entry, scoring_reference: reference };
        });
      // A nonempty ML batch filtered entirely by existing exclusions is not
      // proof of exhaustion either. Never publish it as a terminal empty page.
      if (response.items.length > 0 && canonical.length === 0) {
        await this.persistence.recordGenerationAttempt?.({
          generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
          status: 'coalesced', latency_ms: Date.now() - started, result_count: 0,
          error_code: 'FEED_CANDIDATES_EXCLUDED',
        });
        return { status: 'capacity', feedVersion };
      }
      if (leaseLost || !await current()) return { status: 'stale', feedVersion };
      requireBudget();
      const queueTtl=this.intent?Math.min(this.queueTtlSeconds,Math.floor((Number(this.intent.scope.applied.valid_until_ms)-Date.now())/1000)):this.queueTtlSeconds;
      if(queueTtl<1)return {status:'stale',feedVersion};
      let published: boolean;
      let count = canonical.length;
      if (this.indexedRefill) {
        const appended = await this.queue.append!(userId, feedVersion, token, canonical,
          queueTtl, this.indexedRefill.maxQueueDepth, mode === 'prewarm');
        if (!appended || appended.status === 'capacity') {
          await this.persistence.recordGenerationAttempt?.({
            generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
            status: 'coalesced', latency_ms: Date.now() - started, result_count: 0,
          });
          return { status: appended ? 'capacity' : 'coalesced', feedVersion };
        }
        if (appended.status === 'satisfied') {
          await this.persistence.markGenerationPublished?.(userId, feedVersion);
          return { status: 'satisfied', feedVersion };
        }
        count = appended.count;
        published = true;
      } else {
        published = await this.queue.publishGeneration(userId, feedVersion, token, canonical,
          queueTtl, mode === 'prewarm');
      }
      // Publication has begun: finish durable acknowledgement even if the
      // budget expires now. Redis retains an eight-day crash recovery witness.
      if (capture) {
        // Each acknowledgement is independent once Redis has answered. In
        // particular, private witness failure cannot suppress product completion
        // or turn a known publication into a failed/zero attempt. The feed worker
        // repairs missing private witnesses from durable completion/serve proof.
        const acknowledgements = await Promise.allSettled([
          this.persistence.recordGenerationAttempt?.({
            generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
            status: published ? 'completed' : 'stale', latency_ms: Date.now() - started, result_count: count,
          }),
          published ? this.persistence.markGenerationPublished?.(userId, feedVersion) : undefined,
          capturedReferences.length
            ? capture.persistence.recordWitness(userId,generationId,published ? 'published' : 'stale') : undefined,
        ]);
        for (const result of acknowledgements) if (result.status === 'rejected') {
          incrementMetric('feed_v2_publication_acknowledgement_deferred_total');
        }
      } else {
        if (published) await this.persistence.markGenerationPublished?.(userId, feedVersion);
        await this.persistence.recordGenerationAttempt?.({
          generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
          status: published ? 'completed' : 'stale', latency_ms: Date.now() - started, result_count: count,
        });
      }
      return published ? { status: 'generated', feedVersion, count } : { status: 'stale', feedVersion };
    } catch (error) {
      await this.persistence.recordGenerationAttempt?.({
        generation_id: generationId, user_id: userId, feed_version: feedVersion, mode,
        status: 'failed', latency_ms: Date.now() - started, result_count: 0,
        error_code: (error instanceof Error ? error.message : String(error)).slice(0, 120),
      });
      throw error;
    } finally {
      clearInterval(heartbeat);
      await renewal;
      await this.queue.releaseGenerationLock(userId, feedVersion, token);
    }
  }
}
