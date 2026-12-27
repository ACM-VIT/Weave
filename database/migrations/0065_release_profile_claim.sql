-- Explicit unlink and the account deletion FK both release the GitHub claim.
-- Keep the external identity, but never publish the former account's details.
CREATE FUNCTION app.clear_released_profile() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  NEW.display_name := NULL;
  NEW.avatar_url := NULL;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION app.clear_released_profile() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER clear_released_profile BEFORE UPDATE OF claimed_by_user_id ON app.social_profiles
  FOR EACH ROW WHEN (OLD.claimed_by_user_id IS NOT NULL AND NEW.claimed_by_user_id IS NULL)
  EXECUTE FUNCTION app.clear_released_profile();
