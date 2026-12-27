-- The per-viewer daily limit includes already reviewed reports.
CREATE INDEX safety_reports_reporter_created ON app.safety_reports(reporter_id, created_at);
