-- Operator-verified canonical receipt for one fulfilled, non-partial order. See RUNBOOK.md.
ALTER TABLE unresolved_app_data ADD COLUMN single_fill_at TIMESTAMPTZ;
