-- Apply to the central KindMetrics database after verifying dashboards.id is indexed.
-- Reconcile existing dashboards tables whose generated id predates the current schema.
ALTER TABLE dashboards
  MODIFY COLUMN id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT;
