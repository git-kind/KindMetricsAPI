import { AppError } from '../Errors/AppError.js';
import type { CompanyContext } from '../Models/Common.js';
import { DashboardDataScopesRepository } from '../Repositories/Dashboards/DashboardDataScopesRepository.js';

export class DashboardDataScopesService {
  constructor(private readonly repository = new DashboardDataScopesRepository()) {}

  async listResellers(company: CompanyContext) {
    try {
      return await this.repository.listResellers(company);
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code === 'ER_NO_SUCH_TABLE' || code === 'ER_BAD_FIELD_ERROR') {
        throw new AppError('La base central requiere la migración 0019-dashboard-data-scopes.sql.', {
          statusCode: 503,
          code: 'DASHBOARD_DATA_SCOPES_MIGRATION_REQUIRED',
          cause: error,
        });
      }
      throw error;
    }
  }
}
