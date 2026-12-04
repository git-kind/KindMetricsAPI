-- Dashboard resource definitions are centrally managed in kindmetrics.
-- Apply to the central KindMetrics database.

CREATE TABLE IF NOT EXISTS dashboard_resources (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  guid CHAR(36) NOT NULL,
  dashboard_id BIGINT UNSIGNED NOT NULL,
  resource_type VARCHAR(20) NOT NULL,
  resource_name VARCHAR(128) NOT NULL,
  description TEXT NULL,
  definition JSON NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by BIGINT UNSIGNED NOT NULL,
  updated_at DATETIME(3) NULL,
  updated_by BIGINT UNSIGNED NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_dashboard_resources_guid (guid),
  UNIQUE KEY uq_dashboard_resources_name (dashboard_id, resource_type, resource_name),
  KEY idx_dashboard_resources_dashboard_status (dashboard_id, status, resource_type),
  CONSTRAINT chk_dashboard_resources_type CHECK (resource_type IN ('TABLE', 'VIEW', 'PROCEDURE')),
  CONSTRAINT chk_dashboard_resources_status CHECK (status IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT chk_dashboard_resources_version CHECK (version >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS dashboard_tab_resources (
  tab_id BIGINT UNSIGNED NOT NULL,
  resource_id BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by BIGINT UNSIGNED NOT NULL,
  PRIMARY KEY (tab_id, resource_id),
  KEY idx_dashboard_tab_resources_resource (resource_id),
  CONSTRAINT fk_dashboard_tab_resources_tab FOREIGN KEY (tab_id)
    REFERENCES dashboard_tabs (id) ON DELETE RESTRICT,
  CONSTRAINT fk_dashboard_tab_resources_resource FOREIGN KEY (resource_id)
    REFERENCES dashboard_resources (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
