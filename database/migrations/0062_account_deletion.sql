-- The receipt must outlive both the product profile and its Auth identity.
CREATE TABLE app.account_deletions (
  user_id uuid PRIMARY KEY,
  request_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  requested_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','review','complete')),
  available_at timestamptz NOT NULL DEFAULT now() + interval '2 minutes',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claim_token uuid,
  last_error text CHECK (last_error IN ('retention','profile','storage','auth','verification')),
  completed_at timestamptz,
  CONSTRAINT deletion_receipt_state CHECK (
    (completed_at IS NOT NULL) = (status='complete') AND (status='pending' OR claim_token IS NULL)
  )
);
CREATE INDEX account_deletions_ready ON app.account_deletions(available_at, user_id) WHERE status='pending';
CREATE INDEX ml_outbox_account_jobs ON telemetry.ml_outbox(aggregate_id) WHERE job_type IN ('feedback','onboard');
--> statement-breakpoint
-- A reporter leaving cannot silently overturn an active moderation decision.
ALTER TABLE app.safety_reports
  DROP CONSTRAINT safety_reports_reporter_id_fkey,
  ALTER COLUMN reporter_id DROP NOT NULL,
  ADD CONSTRAINT safety_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES app.users(user_id) ON DELETE SET NULL;
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ghsocial_account_erasure') THEN
    CREATE ROLE ghsocial_account_erasure NOLOGIN;
  END IF;
END $$;
REVOKE ALL ON app.account_deletions FROM PUBLIC, ghsocial_backend;
GRANT INSERT(user_id), SELECT(user_id,request_id,requested_at) ON app.account_deletions TO ghsocial_backend;
GRANT USAGE ON SCHEMA app TO ghsocial_account_erasure;
GRANT SELECT, UPDATE(status,available_at,attempts,claim_token,last_error,completed_at)
  ON app.account_deletions TO ghsocial_account_erasure;
GRANT SELECT(user_id) ON app.users TO ghsocial_account_erasure;
--> statement-breakpoint
CREATE FUNCTION app.prevent_account_revival() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.status <> 'deleted' AND EXISTS (SELECT 1 FROM app.account_deletions d WHERE d.user_id=NEW.user_id) THEN
    RAISE EXCEPTION 'Account is retired' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER prevent_account_revival BEFORE INSERT OR UPDATE OF status,user_id ON app.users
  FOR EACH ROW EXECUTE FUNCTION app.prevent_account_revival();
--> statement-breakpoint
-- Neither the API nor the worker receives access to private scoring inputs.
CREATE FUNCTION app.requires_retention_review(owner_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM app.user_feed_state WHERE user_id=owner_id AND model_policy_sha256 IS NOT NULL)
      OR EXISTS (SELECT 1 FROM telemetry.ml_outbox WHERE job_type='model_operation' AND aggregate_id=owner_id)
      OR EXISTS (SELECT 1 FROM private_scoring.scoring_generations WHERE user_id=owner_id)
      OR EXISTS (SELECT 1 FROM private_scoring.export_snapshots WHERE subject_user_id=owner_id OR principal_id=owner_id)
$$;
REVOKE ALL ON FUNCTION app.requires_retention_review(uuid) FROM PUBLIC, ghsocial_backend;
GRANT EXECUTE ON FUNCTION app.requires_retention_review(uuid) TO ghsocial_account_erasure;
--> statement-breakpoint
-- Auth admin deletion cascades here. Adjust surviving rows in the same
-- transaction. A failed cascade leaves the ticket retryable.
CREATE FUNCTION app.retire_account_data() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.account_deletions WHERE user_id=OLD.user_id) THEN RETURN OLD; END IF;
  IF OLD.status <> 'deleted' OR app.requires_retention_review(OLD.user_id)
     OR NOT EXISTS (SELECT 1 FROM app.account_deletions WHERE user_id=OLD.user_id
                    AND status='pending' AND claim_token IS NOT NULL AND available_at>clock_timestamp()) THEN
    RAISE EXCEPTION 'Account deletion requires a live claim and retention clearance';
  END IF;
  UPDATE app.comments c SET parent_comment_id=NULL
    FROM app.comments p WHERE p.user_id=OLD.user_id AND p.comment_id=c.parent_comment_id AND c.user_id<>OLD.user_id;
  WITH contributions AS (
    SELECT repo_id, reaction AS kind, 1::bigint AS amount FROM app.reactions WHERE user_id=OLD.user_id
    UNION ALL SELECT repo_id,'save',1 FROM app.saves WHERE user_id=OLD.user_id
    UNION ALL SELECT repo_id,'comment',1 FROM app.comments WHERE user_id=OLD.user_id
    UNION ALL SELECT repo_id,'view',impressions FROM telemetry.user_repo_engagement WHERE user_id=OLD.user_id
  ), totals AS (
    SELECT repo_id, count(*) FILTER (WHERE kind='like') AS likes, count(*) FILTER (WHERE kind='dislike') AS dislikes,
      count(*) FILTER (WHERE kind='save') AS saves, count(*) FILTER (WHERE kind='comment') AS comments,
      coalesce(sum(amount) FILTER (WHERE kind='view'),0) AS views FROM contributions GROUP BY repo_id
  )
  UPDATE app.repo_engagement e SET likes_count=greatest(0,e.likes_count-t.likes),
    dislikes_count=greatest(0,e.dislikes_count-t.dislikes), saves_count=greatest(0,e.saves_count-t.saves),
    comments_count=greatest(0,e.comments_count-t.comments), views_count=greatest(0,e.views_count-t.views), updated_at=now()
    FROM totals t WHERE t.repo_id=e.repo_id;
  UPDATE app.user_stats s SET followers_count=greatest(0,s.followers_count-1), updated_at=now()
    FROM app.follows f WHERE f.follower_id=OLD.user_id AND s.user_id=f.following_id;
  UPDATE app.user_stats s SET following_count=greatest(0,s.following_count-1), updated_at=now()
    FROM app.follows f WHERE f.following_id=OLD.user_id AND s.user_id=f.follower_id;
  DELETE FROM telemetry.ml_outbox WHERE aggregate_id=OLD.user_id AND job_type IN ('feedback','onboard');
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION app.retire_account_data(), app.prevent_account_revival() FROM PUBLIC, ghsocial_backend;
CREATE TRIGGER retire_account_data BEFORE DELETE ON app.users
  FOR EACH ROW EXECUTE FUNCTION app.retire_account_data();
