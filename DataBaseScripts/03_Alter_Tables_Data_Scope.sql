DROP TEMPORARY TABLE IF EXISTS `_km_data_scope_targets`;
DROP TEMPORARY TABLE IF EXISTS `_km_data_scope_report`;

CREATE TEMPORARY TABLE `_km_data_scope_targets` (
  `table_name` VARCHAR(64) NOT NULL PRIMARY KEY,
  `tenant_column` VARCHAR(64) DEFAULT NULL,
  `date_column` VARCHAR(64) DEFAULT NULL
);

INSERT INTO `_km_data_scope_targets` (`table_name`, `tenant_column`, `date_column`) VALUES
  ('direct_routing_calls', 'tenant_code', 'start_date_time'),
  ('pstn_calls', 'tenant_code', 'start_date_time'),
  ('teams_call_journey_legs', 'tenant_code', 'start_date_time'),
  ('teams_call_journeys', 'tenant_code', 'start_date_time'),
  ('teams_call_participants', 'tenant_code', 'start_date_time'),
  ('teams_call_records', 'tenant_code', 'start_date_time'),
  ('teams_call_trace', 'tenant_code', 'event_time'),
  ('vaac_agent_timeline', NULL, 'src_date'),
  ('vaac_auto_attendant', NULL, 'src_date'),
  ('vaac_call_flow_details', NULL, 'src_date'),
  ('vaac_call_queue', NULL, 'src_date'),
  ('vaac_call_segments', NULL, 'call_date'),
  ('vaac_report_rows', NULL, 'call_date'),
  ('vaac_service_account_exclusions', NULL, 'created_at_utc'),
  ('vaac_sync_state', NULL, 'window_start');

CREATE TEMPORARY TABLE `_km_data_scope_report` (
  `table_name` VARCHAR(64) NOT NULL,
  `status` VARCHAR(80) NOT NULL,
  `details` VARCHAR(1000) NOT NULL DEFAULT '',
  PRIMARY KEY (`table_name`)
);

DROP PROCEDURE IF EXISTS `km_migration_alter_data_scope_tables`;

DELIMITER $$

CREATE PROCEDURE `km_migration_alter_data_scope_tables`()
SQL SECURITY INVOKER
BEGIN
  DECLARE v_done TINYINT DEFAULT 0;
  DECLARE v_table VARCHAR(64);
  DECLARE v_tenant_column VARCHAR(64);
  DECLARE v_date_column VARCHAR(64);
  DECLARE v_engine VARCHAR(64);
  DECLARE v_column_count INT DEFAULT 0;
  DECLARE v_column_type VARCHAR(255);
  DECLARE v_nullable VARCHAR(3);
  DECLARE v_default_value TEXT;
  DECLARE v_index_count INT DEFAULT 0;
  DECLARE v_index_name_count INT DEFAULT 0;
  DECLARE v_foreign_key_count INT DEFAULT 0;
  DECLARE v_foreign_key_table VARCHAR(64);
  DECLARE v_foreign_key_column VARCHAR(64);
  DECLARE v_tenant_exists INT DEFAULT 0;
  DECLARE v_date_exists INT DEFAULT 0;
  DECLARE v_blocked TINYINT DEFAULT 0;
  DECLARE v_status VARCHAR(80);
  DECLARE v_details VARCHAR(1000);
  DECLARE v_index_columns VARCHAR(256);
  DECLARE v_sql TEXT;
  DECLARE target_cursor CURSOR FOR
    SELECT `table_name`, `tenant_column`, `date_column`
    FROM `_km_data_scope_targets`
    ORDER BY `table_name`;
  DECLARE CONTINUE HANDLER FOR NOT FOUND SET v_done = 1;

  IF DATABASE() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM `data_scopes`
    WHERE `type` = 'INTERNAL'
      AND `status` = 'ACTIVE'
  ) THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'ACTIVE_INTERNAL_DATA_SCOPE_REQUIRED';
  END IF;

  OPEN target_cursor;

  target_loop: LOOP
    FETCH target_cursor INTO v_table, v_tenant_column, v_date_column;
    IF v_done = 1 THEN
      LEAVE target_loop;
    END IF;

    SET v_status = 'READY';
    SET v_details = '';
    SET v_blocked = 0;

    SELECT COUNT(*), MAX(`ENGINE`)
    INTO v_column_count, v_engine
    FROM `information_schema`.`TABLES`
    WHERE `TABLE_SCHEMA` = DATABASE()
      AND `TABLE_NAME` = v_table
      AND `TABLE_TYPE` = 'BASE TABLE';

    IF v_column_count = 0 THEN
      SET v_status = 'MISSING_TABLE';
      SET v_details = 'Table is not present in this company database; it was not created.';
      SET v_blocked = 1;
    ELSEIF v_engine <> 'InnoDB' THEN
      SET v_status = 'INCOMPATIBLE_ENGINE';
      SET v_details = CONCAT('Expected InnoDB; found ', COALESCE(v_engine, '(unknown)'), '.');
      SET v_blocked = 1;
    END IF;

    IF v_blocked = 0 THEN
      SELECT COUNT(*), MAX(`COLUMN_TYPE`), MAX(`IS_NULLABLE`), MAX(`COLUMN_DEFAULT`)
      INTO v_column_count, v_column_type, v_nullable, v_default_value
      FROM `information_schema`.`COLUMNS`
      WHERE `TABLE_SCHEMA` = DATABASE()
        AND `TABLE_NAME` = v_table
        AND `COLUMN_NAME` = 'data_scope_id';

      IF v_column_count = 0 THEN
        SET v_sql = CONCAT(
          'ALTER TABLE `', REPLACE(v_table, '`', '``'),
          '` ADD COLUMN `data_scope_id` BIGINT UNSIGNED NULL DEFAULT NULL'
        );
        SET @data_scope_sql = v_sql;
        PREPARE data_scope_statement FROM @data_scope_sql;
        EXECUTE data_scope_statement;
        DEALLOCATE PREPARE data_scope_statement;
        SET v_status = 'COLUMN_ADDED';
      ELSEIF v_column_type <> 'bigint unsigned'
         OR v_nullable <> 'YES'
         OR v_default_value IS NOT NULL THEN
        SET v_status = 'INCOMPATIBLE_COLUMN';
        SET v_details = CONCAT(
          'Expected nullable BIGINT UNSIGNED DEFAULT NULL; found ',
          COALESCE(v_column_type, '(unknown)'), ', nullable=',
          COALESCE(v_nullable, '(unknown)'), '.'
        );
        SET v_blocked = 1;
      END IF;
    END IF;

    IF v_blocked = 0 THEN
      SELECT COUNT(*)
      INTO v_index_count
      FROM `information_schema`.`STATISTICS`
      WHERE `TABLE_SCHEMA` = DATABASE()
        AND `TABLE_NAME` = v_table
        AND `SEQ_IN_INDEX` = 1
        AND `COLUMN_NAME` = 'data_scope_id';

      IF v_index_count = 0 THEN
        SELECT COUNT(*)
        INTO v_index_name_count
        FROM `information_schema`.`STATISTICS`
        WHERE `TABLE_SCHEMA` = DATABASE()
          AND `TABLE_NAME` = v_table
          AND `INDEX_NAME` = 'idx_data_scope_filter';

        IF v_index_name_count > 0 THEN
          SET v_status = 'INDEX_NAME_CONFLICT';
          SET v_details = 'idx_data_scope_filter exists without data_scope_id as its first column.';
          SET v_blocked = 1;
        ELSE
          SET v_index_columns = '`data_scope_id`';

          IF v_tenant_column IS NOT NULL THEN
            SELECT COUNT(*) INTO v_tenant_exists
            FROM `information_schema`.`COLUMNS`
            WHERE `TABLE_SCHEMA` = DATABASE()
              AND `TABLE_NAME` = v_table
              AND `COLUMN_NAME` = v_tenant_column;
            IF v_tenant_exists > 0 THEN
              SET v_index_columns = CONCAT(
                v_index_columns, ', `', REPLACE(v_tenant_column, '`', '``'), '`'
              );
            END IF;
          END IF;

          IF v_date_column IS NOT NULL THEN
            SELECT COUNT(*) INTO v_date_exists
            FROM `information_schema`.`COLUMNS`
            WHERE `TABLE_SCHEMA` = DATABASE()
              AND `TABLE_NAME` = v_table
              AND `COLUMN_NAME` = v_date_column;
            IF v_date_exists > 0 THEN
              SET v_index_columns = CONCAT(
                v_index_columns, ', `', REPLACE(v_date_column, '`', '``'), '`'
              );
            END IF;
          END IF;

          SET v_sql = CONCAT(
            'ALTER TABLE `', REPLACE(v_table, '`', '``'),
            '` ADD INDEX `idx_data_scope_filter` (', v_index_columns, ')'
          );
          SET @data_scope_sql = v_sql;
          PREPARE data_scope_statement FROM @data_scope_sql;
          EXECUTE data_scope_statement;
          DEALLOCATE PREPARE data_scope_statement;
          SET v_status = CONCAT(v_status, '+INDEX_ADDED');
        END IF;
      END IF;
    END IF;

    IF v_blocked = 0 THEN
      SELECT COUNT(*), MAX(`REFERENCED_TABLE_NAME`), MAX(`REFERENCED_COLUMN_NAME`)
      INTO v_foreign_key_count, v_foreign_key_table, v_foreign_key_column
      FROM `information_schema`.`KEY_COLUMN_USAGE`
      WHERE `TABLE_SCHEMA` = DATABASE()
        AND `TABLE_NAME` = v_table
        AND `COLUMN_NAME` = 'data_scope_id'
        AND `REFERENCED_TABLE_NAME` IS NOT NULL;

      IF v_foreign_key_count = 0 THEN
        SET v_sql = CONCAT(
          'ALTER TABLE `', REPLACE(v_table, '`', '``'),
          '` ADD CONSTRAINT `fk_dscope_', REPLACE(v_table, '`', '``'),
          '` FOREIGN KEY (`data_scope_id`) REFERENCES `data_scopes` (`id`)',
          ' ON DELETE RESTRICT ON UPDATE RESTRICT'
        );
        SET @data_scope_sql = v_sql;
        PREPARE data_scope_statement FROM @data_scope_sql;
        EXECUTE data_scope_statement;
        DEALLOCATE PREPARE data_scope_statement;
        SET v_status = CONCAT(v_status, '+FK_ADDED');
      ELSEIF v_foreign_key_table <> 'data_scopes'
         OR v_foreign_key_column <> 'id' THEN
        SET v_status = 'INCOMPATIBLE_FOREIGN_KEY';
        SET v_details = CONCAT(
          'data_scope_id references ',
          COALESCE(v_foreign_key_table, '(unknown)'), '.',
          COALESCE(v_foreign_key_column, '(unknown)'), '.'
        );
      END IF;
    END IF;

    INSERT INTO `_km_data_scope_report` (`table_name`, `status`, `details`)
    VALUES (v_table, v_status, v_details);
  END LOOP;

  CLOSE target_cursor;
END$$

DELIMITER ;

CALL `km_migration_alter_data_scope_tables`();
DROP PROCEDURE `km_migration_alter_data_scope_tables`;

SELECT `table_name`, `status`, `details`
FROM `_km_data_scope_report`
ORDER BY `table_name`;

DROP TEMPORARY TABLE `_km_data_scope_targets`;
DROP TEMPORARY TABLE `_km_data_scope_report`;
