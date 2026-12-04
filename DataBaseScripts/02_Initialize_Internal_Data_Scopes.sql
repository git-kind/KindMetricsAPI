DROP PROCEDURE IF EXISTS `km_migration_seed_internal_data_scope`;

DELIMITER $$

CREATE PROCEDURE `km_migration_seed_internal_data_scope`()
SQL SECURITY INVOKER
BEGIN
  DECLARE v_internal_count BIGINT UNSIGNED DEFAULT 0;
  DECLARE v_existing_code VARCHAR(100);
  DECLARE v_existing_name VARCHAR(150);
  DECLARE v_existing_status VARCHAR(20);

  IF @data_scope_company_code IS NULL
     OR CHAR_LENGTH(TRIM(@data_scope_company_code)) = 0
     OR CHAR_LENGTH(@data_scope_company_code) > 100
     OR @data_scope_company_name IS NULL
     OR CHAR_LENGTH(TRIM(@data_scope_company_name)) = 0
     OR CHAR_LENGTH(@data_scope_company_name) > 150 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'INTERNAL_DATA_SCOPE_COMPANY_IDENTITY_REQUIRED';
  END IF;

  SELECT COUNT(*)
  INTO v_internal_count
  FROM `data_scopes`
  WHERE `type` = 'INTERNAL';

  IF v_internal_count > 1 THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'MULTIPLE_INTERNAL_DATA_SCOPES_FOUND';
  END IF;

  IF v_internal_count = 0 THEN
    INSERT INTO `data_scopes` (`code`, `name`, `type`, `status`)
    VALUES (
      TRIM(@data_scope_company_code),
      TRIM(@data_scope_company_name),
      'INTERNAL',
      'ACTIVE'
    );
  ELSE
    SELECT `code`, `name`, `status`
    INTO v_existing_code, v_existing_name, v_existing_status
    FROM `data_scopes`
    WHERE `type` = 'INTERNAL'
    LIMIT 1;

    IF BINARY v_existing_code <> BINARY TRIM(@data_scope_company_code)
       OR BINARY v_existing_name <> BINARY TRIM(@data_scope_company_name)
       OR BINARY v_existing_status <> BINARY 'ACTIVE' THEN
      SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'INTERNAL_DATA_SCOPE_IDENTITY_MISMATCH';
    END IF;
  END IF;
END$$

DELIMITER ;

CALL `km_migration_seed_internal_data_scope`();
DROP PROCEDURE `km_migration_seed_internal_data_scope`;
