import { AppError } from '../Errors/AppError.js';
import type { CompanyContext } from '../Models/Common.js';
import { DashboardDataScopesRepository } from '../Repositories/Dashboards/DashboardDataScopesRepository.js';

export class DashboardDataScopesService {
  constructor(private readonly repository = new DashboardDataScopesRepository()) {}

  private getMigrationError(error: unknown): AppError | null {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    if (code !== 'ER_NO_SUCH_TABLE' && code !== 'ER_BAD_FIELD_ERROR') {
      return null;
    }

    const message =
      error && typeof error === 'object'
        ? String('sqlMessage' in error && typeof error.sqlMessage === 'string' ? error.sqlMessage : 'message' in error ? error.message : '')
        : '';
    const databaseName = this.repository.getConnectionDetails().database;
    const missingAccessTable = message.includes('user_company_reseller_access');
    const schemaMismatch = code === 'ER_BAD_FIELD_ERROR';
    const migration = schemaMismatch
      ? 'DataBaseScripts/0030-reconcile-company-data-scopes.sql'
      : missingAccessTable
        ? 'DataBaseScripts/0029-user-company-reseller-access.sql'
        : 'DataBaseScripts/0030-reconcile-company-data-scopes.sql';
    return new AppError(
      `La base central "${databaseName}" tiene un esquema de scopes incompatible o incompleto (${message}). Verifica MYSQL_DATABASE y aplica ${migration} en esa base.`,
      {
        statusCode: 503,
        code: schemaMismatch
          ? 'DASHBOARD_DATA_SCOPES_SCHEMA_INVALID'
          : missingAccessTable
            ? 'USER_COMPANY_RESELLER_ACCESS_MIGRATION_REQUIRED'
            : 'DASHBOARD_DATA_SCOPES_MIGRATION_REQUIRED',
        cause: error,
      },
    );
  }

  async listResellers(company: CompanyContext, userGuid?: string) {
    try {
      return await this.repository.listResellers(company, userGuid);
    } catch (error) {
      const migrationError = this.getMigrationError(error);
      if (migrationError) throw migrationError;
      throw error;
    }
  }
}
