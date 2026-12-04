SET @company_resellers_table_exists = (
  SELECT COUNT(*)
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'company_resellers'
);

SET @data_scopes_table_exists = (
  SELECT COUNT(*)
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes'
);

SET @rename_company_resellers_sql = IF(
  @company_resellers_table_exists = 1 AND @data_scopes_table_exists = 0,
  'RENAME TABLE `company_resellers` TO `data_scopes`',
  'SELECT 1'
);
PREPARE rename_company_resellers_stmt FROM @rename_company_resellers_sql;
EXECUTE rename_company_resellers_stmt;
DEALLOCATE PREPARE rename_company_resellers_stmt;

SET @scope_type_column_exists = (
  SELECT COUNT(*)
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes'
    AND column_name = 'scope_type'
);

SET @add_scope_type_column_sql = IF(
  @scope_type_column_exists = 0,
  'ALTER TABLE `data_scopes`
   ADD COLUMN `scope_type` enum(''INTERNAL'', ''RESELLER'') NOT NULL DEFAULT ''RESELLER'' AFTER `company_id`',
  'SELECT 1'
);
PREPARE add_scope_type_column_stmt FROM @add_scope_type_column_sql;
EXECUTE add_scope_type_column_stmt;
DEALLOCATE PREPARE add_scope_type_column_stmt;

SET @scope_type_index_exists = (
  SELECT COUNT(*)
  FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes'
    AND index_name = 'idx_data_scopes_company_type'
);

SET @add_scope_type_index_sql = IF(
  @scope_type_index_exists = 0,
  'ALTER TABLE `data_scopes`
   ADD KEY `idx_data_scopes_company_type` (`company_id`, `scope_type`)',
  'SELECT 1'
);
PREPARE add_scope_type_index_stmt FROM @add_scope_type_index_sql;
EXECUTE add_scope_type_index_stmt;
DEALLOCATE PREPARE add_scope_type_index_stmt;
