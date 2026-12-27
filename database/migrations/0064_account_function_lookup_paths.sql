-- Match the owner-executed lookup policy used by migration 0055.
ALTER FUNCTION app.requires_retention_review(uuid) SET search_path=pg_catalog,pg_temp;
ALTER FUNCTION app.retire_account_data() SET search_path=pg_catalog,pg_temp;
ALTER FUNCTION app.check_account_retirement() SET search_path=pg_catalog,pg_temp;
ALTER FUNCTION app.prevent_account_revival() SET search_path=pg_catalog,pg_temp;
