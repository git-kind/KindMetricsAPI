SET @data_scopes_table_exists = (
  SELECT COUNT(*)
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes'
);

SET @drop_data_scope_contact_sql = IF(
  @data_scopes_table_exists = 1
    AND (
      SELECT COUNT(*)
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'data_scopes'
        AND column_name = 'contact'
    ) > 0,
  'ALTER TABLE `data_scopes` DROP COLUMN `contact`',
  'SELECT 1'
);
PREPARE drop_data_scope_contact_stmt FROM @drop_data_scope_contact_sql;
EXECUTE drop_data_scope_contact_stmt;
DEALLOCATE PREPARE drop_data_scope_contact_stmt;

SET @drop_data_scope_email_sql = IF(
  @data_scopes_table_exists = 1
    AND (
      SELECT COUNT(*)
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'data_scopes'
        AND column_name = 'email'
    ) > 0,
  'ALTER TABLE `data_scopes` DROP COLUMN `email`',
  'SELECT 1'
);
PREPARE drop_data_scope_email_stmt FROM @drop_data_scope_email_sql;
EXECUTE drop_data_scope_email_stmt;
DEALLOCATE PREPARE drop_data_scope_email_stmt;

SET @drop_data_scope_phone_sql = IF(
  @data_scopes_table_exists = 1
    AND (
      SELECT COUNT(*)
      FROM information_schema.columns
      WHERE table_schema = DATABASE()
        AND table_name = 'data_scopes'
        AND column_name = 'phone'
    ) > 0,
  'ALTER TABLE `data_scopes` DROP COLUMN `phone`',
  'SELECT 1'
);
PREPARE drop_data_scope_phone_stmt FROM @drop_data_scope_phone_sql;
EXECUTE drop_data_scope_phone_stmt;
DEALLOCATE PREPARE drop_data_scope_phone_stmt;
