-- Keep every observed fill until an exact order lookup accounts for the whole order.
CREATE TABLE unresolved_app_data (
  chain_id INTEGER NOT NULL,
  trade_uid BYTEA NOT NULL CHECK (octet_length(trade_uid) = 56),
  block_number BIGINT NOT NULL,
  log_index INTEGER NOT NULL,
  last_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, trade_uid, block_number, log_index)
);
