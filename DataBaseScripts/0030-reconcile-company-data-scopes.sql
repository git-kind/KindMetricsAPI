-- Run against the central database configured as MYSQL_DATABASE.
-- Preserves an incompatible legacy data_scopes table before activating company scopes.
DROP PROCEDURE IF EXISTS `km_migration_reconcile_company_data_scopes`;

DELIMITER $$

CREATE PROCEDURE `km_migration_reconcile_company_data_scopes`()
SQL SECURITY INVOKER
BEGIN
  DECLARE v_data_scopes_exists TINYINT DEFAULT 0;
  DECLARE v_company_resellers_exists TINYINT DEFAULT 0;
  DECLARE v_legacy_table_exists TINYINT DEFAULT 0;
  DECLARE v_company_id_exists TINYINT DEFAULT 0;
  DECLARE v_scope_type_exists TINYINT DEFAULT 0;
  DECLARE v_status_exists TINYINT DEFAULT 0;
  DECLARE v_access_table_exists TINYINT DEFAULT 0;
  DECLARE v_access_rows BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_constraint_name VARCHAR(64) DEFAULT NULL;

  SELECT COUNT(*) INTO v_data_scopes_exists
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes';

  SELECT COUNT(*) INTO v_company_resellers_exists
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'company_resellers';

  SELECT COUNT(*) INTO v_legacy_table_exists
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'legacy_global_data_scopes';

  SELECT COUNT(*) INTO v_access_table_exists
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'user_company_reseller_access';

  IF v_data_scopes_exists = 1 THEN
    SELECT COUNT(*) INTO v_company_id_exists
    FROM information_schema.columns
    WHERE table_schema = DATABASE()
      AND table_name = 'data_scopes'
      AND column_name = 'company_id';

    IF v_company_id_exists = 0 THEN
      IF v_legacy_table_exists = 1 THEN
        SIGNAL SQLSTATE '45000'
          SET MESSAGE_TEXT = 'LEGACY_GLOBAL_DATA_SCOPES_BACKUP_ALREADY_EXISTS';
      END IF;

      IF v_access_table_exists = 1 THEN
        SET @km_company_scope_access_count = 0;
        SET @km_company_scope_sql =
          'SELECT COUNT(*) INTO @km_company_scope_access_count FROM `user_company_reseller_access`';
        PREPARE km_company_scope_stmt FROM @km_company_scope_sql;
        EXECUTE km_company_scope_stmt;
        DEALLOCATE PREPARE km_company_scope_stmt;
        SET v_access_rows = @km_company_scope_access_count;

        IF v_access_rows > 0 AND v_company_resellers_exists = 0 THEN
          SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'COMPANY_RESELLER_ACCESS_ROWS_REQUIRE_MANUAL_SCOPE_MAPPING';
        END IF;

        IF v_access_rows > 0 AND v_company_resellers_exists = 1 THEN
          SET @km_company_scope_orphans = 0;
          SET @km_company_scope_sql =
            'SELECT COUNT(*) INTO @km_company_scope_orphans
             FROM `user_company_reseller_access` AS access
             LEFT JOIN `company_resellers` AS reseller
               ON reseller.id = access.data_scope_id
              AND reseller.company_id = access.company_id
             WHERE reseller.id IS NULL';
          PREPARE km_company_scope_stmt FROM @km_company_scope_sql;
          EXECUTE km_company_scope_stmt;
          DEALLOCATE PREPARE km_company_scope_stmt;

          IF @km_company_scope_orphans > 0 THEN
            SIGNAL SQLSTATE '45000'
              SET MESSAGE_TEXT = 'COMPANY_RESELLER_ACCESS_ROWS_REQUIRE_MANUAL_SCOPE_MAPPING';
          END IF;
        END IF;
      END IF;

      IF v_company_resellers_exists = 1 THEN
        RENAME TABLE
          `data_scopes` TO `legacy_global_data_scopes`,
          `company_resellers` TO `data_scopes`;
      ELSE
        RENAME TABLE `data_scopes` TO `legacy_global_data_scopes`;
      END IF;
      SET v_data_scopes_exists = 0;
    END IF;
  END IF;

  SELECT COUNT(*) INTO v_data_scopes_exists
  FROM information_schema.tables
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes';

  IF v_data_scopes_exists = 0 AND v_company_resellers_exists = 1 THEN
    RENAME TABLE `company_resellers` TO `data_scopes`;
    SET v_data_scopes_exists = 1;
  END IF;

  IF v_data_scopes_exists = 0 THEN
    CREATE TABLE `data_scopes` (
      `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
      `guid` CHAR(36) NOT NULL,
      `company_id` BIGINT UNSIGNED NOT NULL,
      `scope_type` ENUM('INTERNAL', 'RESELLER') NOT NULL DEFAULT 'RESELLER',
      `name` VARCHAR(160) NOT NULL,
      `status` VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
      `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (`id`),
      UNIQUE KEY `uq_company_resellers_guid` (`guid`),
      KEY `idx_company_resellers_company` (`company_id`),
      KEY `idx_data_scopes_company_type` (`company_id`, `scope_type`),
      CONSTRAINT `fk_company_data_scopes_company`
        FOREIGN KEY (`company_id`) REFERENCES `companies` (`id`)
        ON DELETE CASCADE
        ON UPDATE CASCADE
    ) ENGINE=InnoDB
      DEFAULT CHARSET=utf8mb4
      COLLATE=utf8mb4_0900_ai_ci;
  END IF;

  SELECT COUNT(*) INTO v_scope_type_exists
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes'
    AND column_name = 'scope_type';

  IF v_scope_type_exists = 0 THEN
    ALTER TABLE `data_scopes`
      ADD COLUMN `scope_type` ENUM('INTERNAL', 'RESELLER') NOT NULL DEFAULT 'RESELLER'
      AFTER `company_id`;
  END IF;

  SELECT COUNT(*) INTO v_status_exists
  FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'data_scopes'
    AND column_name = 'status';

  IF v_status_exists = 0 THEN
    ALTER TABLE `data_scopes`
      ADD COLUMN `status` VARCHAR(20) NOT NULL DEFAULT 'ACTIVE';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.statistics
    WHERE table_schema = DATABASE()
      AND table_name = 'data_scopes'
      AND index_name = 'idx_data_scopes_company_type'
  ) THEN
    ALTER TABLE `data_scopes`
      ADD KEY `idx_data_scopes_company_type` (`company_id`, `scope_type`);
  END IF;

  IF v_access_table_exists = 1 THEN
    SELECT constraint_name INTO v_constraint_name
    FROM information_schema.key_column_usage
    WHERE table_schema = DATABASE()
      AND table_name = 'user_company_reseller_access'
      AND column_name = 'data_scope_id'
      AND referenced_table_name IS NOT NULL
      AND referenced_table_name <> 'data_scopes'
    LIMIT 1;

    IF v_constraint_name IS NOT NULL THEN
      SET @km_company_scope_sql = CONCAT(
        'ALTER TABLE `user_company_reseller_access` DROP FOREIGN KEY `',
        REPLACE(v_constraint_name, '`', '``'),
        '`'
      );
      PREPARE km_company_scope_stmt FROM @km_company_scope_sql;
      EXECUTE km_company_scope_stmt;
      DEALLOCATE PREPARE km_company_scope_stmt;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.key_column_usage
      WHERE table_schema = DATABASE()
        AND table_name = 'user_company_reseller_access'
        AND column_name = 'data_scope_id'
        AND referenced_table_name = 'data_scopes'
        AND referenced_column_name = 'id'
    ) THEN
      SET @km_company_scope_orphans = 0;
      SET @km_company_scope_sql =
        'SELECT COUNT(*) INTO @km_company_scope_orphans
         FROM `user_company_reseller_access` AS access
         LEFT JOIN `data_scopes` AS scope
           ON scope.id = access.data_scope_id
          AND scope.company_id = access.company_id
         WHERE scope.id IS NULL';
      PREPARE km_company_scope_stmt FROM @km_company_scope_sql;
      EXECUTE km_company_scope_stmt;
      DEALLOCATE PREPARE km_company_scope_stmt;

      IF @km_company_scope_orphans > 0 THEN
        SIGNAL SQLSTATE '45000'
          SET MESSAGE_TEXT = 'COMPANY_RESELLER_ACCESS_ROWS_REQUIRE_MANUAL_SCOPE_MAPPING';
      END IF;

      ALTER TABLE `user_company_reseller_access`
        ADD CONSTRAINT `fk_user_company_reseller_access_scope`
        FOREIGN KEY (`data_scope_id`) REFERENCES `data_scopes` (`id`)
        ON DELETE CASCADE
        ON UPDATE CASCADE;
    END IF;
  END IF;
END$$

DELIMITER ;

CALL `km_migration_reconcile_company_data_scopes`();
DROP PROCEDURE `km_migration_reconcile_company_data_scopes`;
