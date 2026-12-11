-- Fingerprint the inputs to both daily accounting queries, including cross-chain wallet deduplication.
CREATE VIEW defillama_day_revisions AS
SELECT chain_id, (settlement_timestamp AT TIME ZONE 'UTC')::date AS day,
  encode(sha256(convert_to(jsonb_agg(jsonb_build_array(
    block_number, log_index, trade_uid, transaction_hash, user_address,
    value_usd, fee_verified, assessed_fee_bps, volume_fee_bps
  ) ORDER BY block_number, log_index, trade_uid)::text, 'UTF8')), 'hex') AS revision
FROM defillama_fills
GROUP BY chain_id, (settlement_timestamp AT TIME ZONE 'UTC')::date;

-- A full replay truncates chain_scan_coverage CASCADE, invalidating all prior proofs.
CREATE TABLE defillama_verified_days (
  chain_id integer PRIMARY KEY REFERENCES chain_scan_coverage(chain_id) ON DELETE CASCADE,
  covered_through timestamptz NOT NULL,
  enrolled_through timestamptz NOT NULL,
  revisions jsonb NOT NULL
);
