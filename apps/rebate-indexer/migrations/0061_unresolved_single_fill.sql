-- Only a finalized, non-partial order with one verified settlement has a known reporting day.
ALTER TABLE unresolved_app_data ADD COLUMN single_fill_at TIMESTAMPTZ;
