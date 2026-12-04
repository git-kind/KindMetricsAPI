CREATE TABLE IF NOT EXISTS `data_scopes` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `guid` CHAR(36) NOT NULL,
  `company_id` BIGINT UNSIGNED NOT NULL,
  `scope_type` ENUM('INTERNAL', 'RESELLER') NOT NULL DEFAULT 'RESELLER',
  `name` VARCHAR(160) NOT NULL,
  `contact` VARCHAR(160) DEFAULT NULL,
  `email` VARCHAR(254) DEFAULT NULL,
  `phone` VARCHAR(50) DEFAULT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_company_resellers_guid` (`guid`),
  KEY `idx_company_resellers_company` (`company_id`),
  KEY `idx_data_scopes_company_type` (`company_id`, `scope_type`),
  CONSTRAINT `fk_company_resellers_company`
    FOREIGN KEY (`company_id`) REFERENCES `companies` (`id`)
    ON DELETE CASCADE
    ON UPDATE CASCADE
) ENGINE=InnoDB
  AUTO_INCREMENT=3
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;
