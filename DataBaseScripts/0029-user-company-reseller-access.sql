CREATE TABLE IF NOT EXISTS `user_company_reseller_access` (
  `user_guid` char(36) NOT NULL,
  `company_id` bigint unsigned NOT NULL,
  `data_scope_id` bigint unsigned NOT NULL,
  `status` varchar(20) NOT NULL DEFAULT 'ACTIVE',
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_guid`, `company_id`, `data_scope_id`),
  KEY `idx_user_company_reseller_access_company` (`company_id`),
  KEY `idx_user_company_reseller_access_scope` (`data_scope_id`),
  CONSTRAINT `fk_user_company_reseller_access_user`
    FOREIGN KEY (`user_guid`) REFERENCES `users` (`guid`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_user_company_reseller_access_company`
    FOREIGN KEY (`company_id`) REFERENCES `companies` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_user_company_reseller_access_scope`
    FOREIGN KEY (`data_scope_id`) REFERENCES `data_scopes` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_0900_ai_ci;
