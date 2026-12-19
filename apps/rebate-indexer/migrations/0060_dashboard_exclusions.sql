-- The dashboard can omit a reviewed fill from alerts while attribution keeps retrying.
ALTER TABLE unresolved_app_data ADD COLUMN dashboard_excluded_at TIMESTAMPTZ;
