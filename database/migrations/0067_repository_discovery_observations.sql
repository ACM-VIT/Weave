-- Activity imports observe counts but have not read the repository source.
-- Keep legacy snapshots authoritative when their provenance is unknown.
ALTER TABLE app.repo_stat_snapshots ADD COLUMN is_discovery boolean NOT NULL DEFAULT false;
