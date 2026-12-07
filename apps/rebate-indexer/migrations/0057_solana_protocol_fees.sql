-- Full executed protocol fee, including improvement. Existing rows are repriced by the repair scan.
ALTER TABLE solana_settled_fills
  ADD COLUMN protocol_fee_atoms numeric(20,0) CHECK (protocol_fee_atoms >= 0),
  ADD COLUMN protocol_fee_usd numeric CHECK (protocol_fee_usd >= 0),
  ADD COLUMN protocol_fee_mint bytea CHECK (length(protocol_fee_mint) = 32);
CREATE INDEX solana_settled_fills_time ON solana_settled_fills (block_timestamp);
