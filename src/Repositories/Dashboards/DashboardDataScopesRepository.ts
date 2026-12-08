import { AppError } from '../../Errors/AppError.js';
import type { RowDataPacket } from 'mysql2';
import type { CompanyContext } from '../../Models/Common.js';
import { KindTechDatabaseRepository } from '../KindTechDatabaseRepository.js';

type DataScopeRow = RowDataPacket & Record<string, unknown>;
const expectedCentralDatabase = 'kindmetrics';

export class DashboardDataScopesRepository {
  constructor(private readonly database = new KindTechDatabaseRepository()) {}

  getConnectionDetails() {
    return this.database.getConnectionDetails();
  }

  private assertCentralDatabase(): void {
    const database = this.getConnectionDetails().database;
    if (database.toLowerCase() !== expectedCentralDatabase) {
      throw new AppError(`La lista de resellers requiere la base central KindMetrics; MYSQL_DATABASE está configurada como "${database}".`, {
        statusCode: 503,
        code: 'DASHBOARD_CENTRAL_DATABASE_MISCONFIGURED',
      });
    }
  }

  async listResellers(company: CompanyContext, userGuid?: string) {
    this.assertCentralDatabase();
    const userAccessFilter = userGuid
      ? `AND (
           NOT EXISTS (
             SELECT 1
             FROM user_company_reseller_access AS configured
             WHERE configured.user_guid = ?
               AND configured.company_id = ds.company_id
           )
           OR EXISTS (
             SELECT 1
             FROM user_company_reseller_access AS access
             WHERE access.user_guid = ?
               AND access.company_id = ds.company_id
               AND access.data_scope_id = ds.id
               AND UPPER(TRIM(access.status)) = 'ACTIVE'
           )
         )`
      : '';
    const rows = await this.database.queryRows<DataScopeRow>(
      company,
      `SELECT id, guid, company_id, scope_type, name, status
       FROM data_scopes AS ds
       WHERE company_id = ?
         AND scope_type = 'RESELLER'
         AND UPPER(TRIM(status)) IN ('ACTIVE', 'ACTIVO')
         ${userAccessFilter}
       ORDER BY name, id`,
      userGuid ? [company.id, userGuid, userGuid] : [company.id],
    );
    return rows.map((row) => ({
      id: String(row.id),
      guid: String(row.guid),
      companyId: Number(row.company_id),
      scopeType: 'RESELLER' as const,
      name: String(row.name),
      status: 'ACTIVE' as const,
    }));
  }

  async isActiveResellerForCompany(company: CompanyContext, dataScopeId: string | number): Promise<boolean> {
    this.assertCentralDatabase();
    const rows = await this.database.queryRows<DataScopeRow>(
      company,
      `SELECT id
       FROM data_scopes
       WHERE id = ?
         AND company_id = ?
         AND scope_type = 'RESELLER'
         AND UPPER(TRIM(status)) IN ('ACTIVE', 'ACTIVO')
       LIMIT 1`,
      [dataScopeId, company.id],
    );
    return rows.length > 0;
  }

  async getUserResellerAccess(company: CompanyContext, dataScopeId: string | number, userGuid: string): Promise<{ configured: boolean; allowed: boolean }> {
    this.assertCentralDatabase();
    const rows = await this.database.queryRows<DataScopeRow>(
      company,
      `SELECT
         EXISTS (
           SELECT 1
           FROM user_company_reseller_access AS configured
           WHERE configured.user_guid = ?
             AND configured.company_id = ?
         ) AS configured,
         EXISTS (
           SELECT 1
           FROM user_company_reseller_access AS access
           INNER JOIN data_scopes AS scope
             ON scope.id = access.data_scope_id
            AND scope.company_id = access.company_id
            AND scope.scope_type = 'RESELLER'
            AND UPPER(TRIM(scope.status)) IN ('ACTIVE', 'ACTIVO')
           WHERE access.user_guid = ?
             AND access.company_id = ?
             AND access.data_scope_id = ?
             AND UPPER(TRIM(access.status)) = 'ACTIVE'
         ) AS allowed`,
      [userGuid, company.id, userGuid, company.id, dataScopeId],
    );
    const state = rows[0];
    return {
      configured: Boolean(Number(state?.configured)),
      allowed: Boolean(Number(state?.allowed)),
    };
  }
}
