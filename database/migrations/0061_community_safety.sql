CREATE TABLE app.user_blocks (
  blocker_id uuid NOT NULL REFERENCES app.users(user_id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES app.users(user_id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id),
  CONSTRAINT no_self_block CHECK (blocker_id <> blocked_id)
);
CREATE INDEX user_blocks_incoming ON app.user_blocks(blocked_id, blocker_id);
--> statement-breakpoint
CREATE TABLE app.safety_reports (
  report_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES app.users(user_id) ON DELETE CASCADE,
  subject_id uuid NOT NULL REFERENCES app.users(user_id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('profile','comment','board')),
  target_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('harassment','hate','spam','sexual','violence','other')),
  evidence jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','dismissed','restricted','restored')),
  reviewed_at timestamptz,
  reviewed_by text,
  CONSTRAINT no_self_report CHECK (reporter_id <> subject_id),
  CONSTRAINT safety_review_complete CHECK (
    (status='open' AND reviewed_at IS NULL AND reviewed_by IS NULL)
    OR (status<>'open' AND reviewed_at IS NOT NULL AND reviewed_by IS NOT NULL)
  )
);
CREATE UNIQUE INDEX safety_reports_pending ON app.safety_reports(reporter_id, kind, target_id) WHERE status='open';
CREATE INDEX safety_reports_queue ON app.safety_reports(created_at, report_id) WHERE status='open';
CREATE INDEX safety_reports_restricted ON app.safety_reports(subject_id) WHERE status='restricted';
--> statement-breakpoint
CREATE TABLE app.safety_appeals (
  report_id uuid PRIMARY KEY REFERENCES app.safety_reports(report_id) ON DELETE CASCADE,
  explanation text NOT NULL CHECK (length(btrim(explanation)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  reviewed_at timestamptz,
  reviewed_by text,
  CONSTRAINT safety_appeal_complete CHECK ((reviewed_at IS NULL) = (reviewed_by IS NULL))
);
--> statement-breakpoint
-- Combine exclusions once per statement, including on cached search continuation.
-- Use a separate read for the viewer's own moderation notices and block list.
CREATE FUNCTION app.social_exclusions(viewer uuid) RETURNS SETOF uuid
LANGUAGE sql STABLE PARALLEL SAFE AS $$
  SELECT blocked_id FROM app.user_blocks WHERE blocker_id=viewer
  UNION ALL SELECT blocker_id FROM app.user_blocks WHERE blocked_id=viewer
  UNION ALL SELECT subject_id FROM app.safety_reports WHERE status='restricted'
$$;
--> statement-breakpoint
REVOKE ALL ON app.user_blocks, app.safety_reports, app.safety_appeals FROM PUBLIC, ghsocial_backend;
REVOKE ALL ON FUNCTION app.social_exclusions(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.social_exclusions(uuid) TO ghsocial_backend;
GRANT SELECT, DELETE, INSERT(blocker_id,blocked_id) ON app.user_blocks TO ghsocial_backend;
-- Decisions and evidence inspection belong to a separate, trusted operator.
GRANT SELECT(report_id,reporter_id,subject_id,kind,target_id,reason,created_at,status,reviewed_at),
  INSERT(reporter_id,subject_id,kind,target_id,reason,evidence) ON app.safety_reports TO ghsocial_backend;
GRANT SELECT(report_id,created_at,reviewed_at), INSERT(report_id,explanation) ON app.safety_appeals TO ghsocial_backend;
