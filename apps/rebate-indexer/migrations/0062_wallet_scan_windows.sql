-- A scheduler poll may finish one page without finishing its original cohort.
CREATE TABLE wallet_scan_windows (
  kind TEXT PRIMARY KEY CHECK (kind IN ('intraday', 'nightly')),
  serviced_boundary TIMESTAMPTZ NOT NULL,
  started_at TIMESTAMPTZ NOT NULL
);
