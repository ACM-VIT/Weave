-- A receipt authorizes external provider calls, so reject a stray INSERT
-- before any worker can act on an active, unprovisioned or renewable account.
CREATE FUNCTION app.check_account_retirement() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  PERFORM 1 FROM app.users u JOIN app.auth_session_fences f USING (user_id)
    WHERE u.user_id=NEW.user_id AND u.status='deleted'
      AND u.sessions_revoked_at IS NOT NULL AND f.revoked_at IS NOT NULL
      AND NOT EXISTS (SELECT FROM app.refresh_tokens t WHERE t.user_id=u.user_id)
      AND NOT EXISTS (SELECT FROM app.oauth_codes c WHERE c.user_id=u.user_id)
    FOR UPDATE OF u;
  IF NOT FOUND THEN RAISE EXCEPTION 'Account retirement is incomplete'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.check_account_retirement() FROM PUBLIC, ghsocial_backend;
CREATE TRIGGER check_account_retirement BEFORE INSERT ON app.account_deletions
  FOR EACH ROW EXECUTE FUNCTION app.check_account_retirement();
