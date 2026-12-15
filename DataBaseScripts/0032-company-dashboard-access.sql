-- Apply to the central KindMetrics database.
-- Dashboard/resource rows remain shared templates; this table stores only
-- whether a company may use a dashboard.
CREATE TABLE IF NOT EXISTS company_dashboard_access (
  company_id BIGINT UNSIGNED NOT NULL,
  dashboard_id BIGINT UNSIGNED NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  created_by BIGINT UNSIGNED NULL,
  updated_at DATETIME(3) NULL,
  updated_by BIGINT UNSIGNED NULL,
  PRIMARY KEY (company_id, dashboard_id),
  KEY idx_company_dashboard_access_dashboard_status (dashboard_id, status),
  CONSTRAINT chk_company_dashboard_access_status CHECK (status IN ('ACTIVE', 'INACTIVE')),
  CONSTRAINT fk_company_dashboard_access_company FOREIGN KEY (company_id)
    REFERENCES companies (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
