import type { RowDataPacket } from 'mysql2';
import type { CompanyContext } from '../../Models/Common.js';
import { KindTechDatabaseRepository } from '../KindTechDatabaseRepository.js';

type DataScopeRow = RowDataPacket & Record<string, unknown>;

export class DashboardDataScopesRepository {
  constructor(private readonly database = new KindTechDatabaseRepository()) {}

  async listResellers(company: CompanyContext) {
    const rows = await this.database.queryRows<DataScopeRow>(
      company,
      `SELECT id, guid, company_id, scope_type, name, status
       FROM data_scopes
       WHERE company_id = ?
         AND scope_type = 'RESELLER'
         AND status = 'ACTIVE'
       ORDER BY name, id`,
      [company.id],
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
    const rows = await this.database.queryRows<DataScopeRow>(
      company,
      `SELECT id
       FROM data_scopes
       WHERE id = ?
         AND company_id = ?
         AND scope_type = 'RESELLER'
         AND status = 'ACTIVE'
       LIMIT 1`,
      [dataScopeId, company.id],
    );
    return rows.length > 0;
  }
}
