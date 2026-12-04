DROP PROCEDURE IF EXISTS sp_company_management_create;

DELIMITER $$

CREATE PROCEDURE sp_company_management_create(
  IN p_guid CHAR(36),
  IN p_data JSON
)
SQL SECURITY INVOKER
BEGIN
  DECLARE v_company_id BIGINT UNSIGNED;
  DECLARE EXIT HANDLER FOR SQLEXCEPTION
  BEGIN
    ROLLBACK;
    RESIGNAL;
  END;

  START TRANSACTION;

  INSERT INTO companies (
    guid, name, code, razon_social, rfc, direccion, telefono,
    status, estado
  )
  VALUES (
    p_guid,
    JSON_UNQUOTE(JSON_EXTRACT(p_data, '$.name')),
    JSON_UNQUOTE(JSON_EXTRACT(p_data, '$.code')),
    JSON_UNQUOTE(JSON_EXTRACT(p_data, '$.razon_social')),
    NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p_data, '$.rfc')), 'null'),
    NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p_data, '$.direccion')), 'null'),
    NULLIF(JSON_UNQUOTE(JSON_EXTRACT(p_data, '$.telefono')), 'null'),
    'INACTIVE',
    'inactivo'
  );

  SET v_company_id = LAST_INSERT_ID();

  INSERT INTO data_scopes (
    guid, company_id, scope_type, name, status
  )
  VALUES (
    UUID(),
    v_company_id,
    'INTERNAL',
    JSON_UNQUOTE(JSON_EXTRACT(p_data, '$.name')),
    'INACTIVE'
  );

  COMMIT;

  SELECT id, guid, name, code, razon_social, rfc, direccion, telefono,
         created_at, estado, status
  FROM companies
  WHERE id = v_company_id
  LIMIT 1;
END$$

DELIMITER ;
