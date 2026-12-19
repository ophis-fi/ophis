-- Assigned only on admission. Later app-data uploads must never reschedule an order.
ALTER TABLE orders ADD COLUMN ophis_valid_from BIGINT
    CHECK (ophis_valid_from BETWEEN 1 AND 4294967295 AND ophis_valid_from < valid_to);
