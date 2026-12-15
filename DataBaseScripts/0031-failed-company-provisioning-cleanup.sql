-- Run against the central KindMetrics database as an administrator.
-- The DEFINER must be the same application account used for database provisioning.
DROP PROCEDURE IF EXISTS sp_company_management_discard_failed_provisioning;

DELIMITER $$

CREATE DEFINER = 'kindmetrics'@'%' PROCEDURE sp_company_management_discard_failed_provisioning(
  IN p_company_id BIGINT UNSIGNED,
  IN p_application_user VARCHAR(32)
)
SQL SECURITY DEFINER
BEGIN
  DECLARE v_company_status VARCHAR(20) DEFAULT NULL;
  DECLARE v_database_name VARCHAR(64) DEFAULT NULL;
  DECLARE v_database_user VARCHAR(32) DEFAULT NULL;
  DECLARE v_database_exists TINYINT DEFAULT 0;
  DECLARE v_discarded TINYINT DEFAULT 0;
  DECLARE v_statement TEXT;

  SELECT status, db_name, db_username
  INTO v_company_status, v_database_name, v_database_user
  FROM companies
  WHERE id = p_company_id
  LIMIT 1;

  IF v_company_status IS NULL THEN
    SET v_discarded = 1;
  ELSEIF UPPER(TRIM(v_company_status)) = 'INACTIVE' THEN
    IF v_database_name IS NOT NULL
       AND v_database_name REGEXP '^[A-Za-z0-9_$-]{1,64}$' THEN
      SELECT COUNT(*)
      INTO v_database_exists
      FROM information_schema.schemata
      WHERE schema_name = v_database_name;

      IF v_database_exists > 0 THEN
        IF p_application_user IS NOT NULL
           AND p_application_user <> ''
           AND CHAR_LENGTH(p_application_user) <= 32 THEN
          SET v_statement = CONCAT(
            'REVOKE ALL PRIVILEGES, GRANT OPTION ON `',
            REPLACE(v_database_name, '`', '``'),
            '`.* FROM ',
            QUOTE(p_application_user),
            '@''%'''
          );
          SET @company_management_dynamic_sql = v_statement;
          PREPARE company_cleanup_revoke_stmt FROM @company_management_dynamic_sql;
          SET @company_management_dynamic_sql = NULL;
          EXECUTE company_cleanup_revoke_stmt;
          DEALLOCATE PREPARE company_cleanup_revoke_stmt;
        END IF;

        SET v_statement = CONCAT(
          'DROP DATABASE IF EXISTS `',
          REPLACE(v_database_name, '`', '``'),
          '`'
        );
        SET @company_management_dynamic_sql = v_statement;
        PREPARE company_cleanup_database_stmt FROM @company_management_dynamic_sql;
        SET @company_management_dynamic_sql = NULL;
        EXECUTE company_cleanup_database_stmt;
        DEALLOCATE PREPARE company_cleanup_database_stmt;
      END IF;
    END IF;

    IF v_database_user IS NOT NULL
       AND v_database_user <> ''
       AND CHAR_LENGTH(v_database_user) <= 32 THEN
      SET v_statement = CONCAT(
        'DROP USER IF EXISTS ',
        QUOTE(v_database_user),
        '@''%'''
      );
      SET @company_management_dynamic_sql = v_statement;
      PREPARE company_cleanup_user_stmt FROM @company_management_dynamic_sql;
      SET @company_management_dynamic_sql = NULL;
      EXECUTE company_cleanup_user_stmt;
      DEALLOCATE PREPARE company_cleanup_user_stmt;
    END IF;

    DELETE FROM user_company_access
    WHERE company_id = p_company_id;

    DELETE FROM companies
    WHERE id = p_company_id
      AND UPPER(TRIM(status)) = 'INACTIVE';
    SET v_discarded = IF(ROW_COUNT() = 1, 1, 0);
  END IF;

  SELECT v_discarded AS discarded;
END$$

DELIMITER ;
