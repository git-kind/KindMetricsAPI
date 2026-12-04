CREATE TABLE IF NOT EXISTS `data_scopes` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `guid` CHAR(36) NOT NULL DEFAULT (UUID()),
  `code` VARCHAR(100) NOT NULL,
  `name` VARCHAR(150) NOT NULL,
  `type` ENUM('INTERNAL', 'RESELLER') NOT NULL,
  `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `internal_guard` TINYINT GENERATED ALWAYS AS (
    CASE WHEN `type` = 'INTERNAL' THEN 1 ELSE NULL END
  ) STORED,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_data_scopes_guid` (`guid`),
  UNIQUE KEY `uq_data_scopes_code` (`code`),
  UNIQUE KEY `uq_data_scopes_single_internal` (`internal_guard`)
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS `user_data_scope_access` (
  `user_guid` CHAR(36) NOT NULL,
  `data_scope_id` BIGINT UNSIGNED NOT NULL,
  `status` ENUM('ACTIVE', 'INACTIVE') NOT NULL DEFAULT 'ACTIVE',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_guid`, `data_scope_id`),
  KEY `idx_user_data_scope_access_scope` (`data_scope_id`),
  CONSTRAINT `fk_user_data_scope_access_scope`
    FOREIGN KEY (`data_scope_id`) REFERENCES `data_scopes` (`id`)
    ON DELETE RESTRICT
    ON UPDATE RESTRICT
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;

DELIMITER $$

CREATE TRIGGER IF NOT EXISTS `trg_data_scopes_prevent_internal_delete`
BEFORE DELETE ON `data_scopes`
FOR EACH ROW
BEGIN
  IF OLD.`type` = 'INTERNAL' THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'INTERNAL_DATA_SCOPE_CANNOT_BE_DELETED';
  END IF;
END$$

CREATE TRIGGER IF NOT EXISTS `trg_data_scopes_protect_internal`
BEFORE UPDATE ON `data_scopes`
FOR EACH ROW
BEGIN
  IF OLD.`type` = 'INTERNAL'
     AND (NEW.`type` <> 'INTERNAL' OR NEW.`status` <> 'ACTIVE') THEN
    SIGNAL SQLSTATE '45000'
      SET MESSAGE_TEXT = 'INTERNAL_DATA_SCOPE_MUST_REMAIN_ACTIVE';
  END IF;
END$$

DELIMITER ;
