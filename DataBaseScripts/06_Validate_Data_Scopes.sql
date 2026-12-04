SELECT
  DATABASE() AS database_name,
  COUNT(*) AS internal_scope_count,
  SUM(`status` = 'ACTIVE') AS active_internal_scope_count
FROM `data_scopes`
WHERE `type` = 'INTERNAL';

SELECT `id`, `guid`, `code`, `name`, `type`, `status`, `created_at`, `updated_at`
FROM `data_scopes`
ORDER BY `id`;

WITH `expected_tables` AS (
  SELECT 'direct_routing_calls' AS `table_name`
  UNION ALL SELECT 'pstn_calls'
  UNION ALL SELECT 'teams_call_journey_legs'
  UNION ALL SELECT 'teams_call_journeys'
  UNION ALL SELECT 'teams_call_participants'
  UNION ALL SELECT 'teams_call_records'
  UNION ALL SELECT 'teams_call_trace'
  UNION ALL SELECT 'vaac_agent_timeline'
  UNION ALL SELECT 'vaac_auto_attendant'
  UNION ALL SELECT 'vaac_call_flow_details'
  UNION ALL SELECT 'vaac_call_queue'
  UNION ALL SELECT 'vaac_call_segments'
  UNION ALL SELECT 'vaac_report_rows'
  UNION ALL SELECT 'vaac_service_account_exclusions'
  UNION ALL SELECT 'vaac_sync_state'
)
SELECT
  expected.`table_name`,
  CASE
    WHEN tables.`TABLE_NAME` IS NULL THEN 'MISSING_TABLE'
    WHEN columns.`COLUMN_NAME` IS NULL THEN 'MISSING_DATA_SCOPE_COLUMN'
    WHEN columns.`COLUMN_TYPE` <> 'bigint unsigned'
      OR columns.`IS_NULLABLE` <> 'YES'
      OR columns.`COLUMN_DEFAULT` IS NOT NULL THEN 'INCOMPATIBLE_DATA_SCOPE_COLUMN'
    WHEN indexes.`INDEX_NAME` IS NULL THEN 'MISSING_SCOPE_INDEX'
    WHEN foreign_keys.`REFERENCED_TABLE_NAME` IS NULL THEN 'MISSING_SCOPE_FOREIGN_KEY'
    WHEN foreign_keys.`REFERENCED_TABLE_NAME` <> 'data_scopes'
      OR foreign_keys.`REFERENCED_COLUMN_NAME` <> 'id' THEN 'INCOMPATIBLE_SCOPE_FOREIGN_KEY'
    ELSE 'READY'
  END AS `status`
FROM `expected_tables` AS expected
LEFT JOIN `information_schema`.`TABLES` AS tables
  ON tables.`TABLE_SCHEMA` = DATABASE()
 AND tables.`TABLE_NAME` = expected.`table_name`
 AND tables.`TABLE_TYPE` = 'BASE TABLE'
LEFT JOIN `information_schema`.`COLUMNS` AS columns
  ON columns.`TABLE_SCHEMA` = DATABASE()
 AND columns.`TABLE_NAME` = expected.`table_name`
 AND columns.`COLUMN_NAME` = 'data_scope_id'
LEFT JOIN (
  SELECT `TABLE_SCHEMA`, `TABLE_NAME`, MIN(`INDEX_NAME`) AS `INDEX_NAME`
  FROM `information_schema`.`STATISTICS`
  WHERE `SEQ_IN_INDEX` = 1
    AND `COLUMN_NAME` = 'data_scope_id'
  GROUP BY `TABLE_SCHEMA`, `TABLE_NAME`
) AS indexes
  ON indexes.`TABLE_SCHEMA` = DATABASE()
 AND indexes.`TABLE_NAME` = expected.`table_name`
LEFT JOIN `information_schema`.`KEY_COLUMN_USAGE` AS foreign_keys
  ON foreign_keys.`TABLE_SCHEMA` = DATABASE()
 AND foreign_keys.`TABLE_NAME` = expected.`table_name`
 AND foreign_keys.`COLUMN_NAME` = 'data_scope_id'
 AND foreign_keys.`REFERENCED_TABLE_NAME` IS NOT NULL
ORDER BY expected.`table_name`;

SELECT `TABLE_NAME` AS `view_name`
FROM `information_schema`.`VIEWS`
WHERE `TABLE_SCHEMA` = DATABASE()
  AND LOWER(COALESCE(`VIEW_DEFINITION`, '')) LIKE '%grafanav2%'
ORDER BY `TABLE_NAME`;

SELECT `ROUTINE_NAME` AS `procedure_name`
FROM `information_schema`.`ROUTINES`
WHERE `ROUTINE_SCHEMA` = DATABASE()
  AND `ROUTINE_TYPE` = 'PROCEDURE'
  AND (
    LOWER(COALESCE(`ROUTINE_DEFINITION`, '')) LIKE '%grafanav2%'
    OR LOWER(COALESCE(`ROUTINE_DEFINITION`, '')) REGEXP '[a-z0-9_]+_old([^a-z0-9_]|$)'
  )
ORDER BY `ROUTINE_NAME`;
