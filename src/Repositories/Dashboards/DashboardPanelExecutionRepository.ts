import type { RowDataPacket } from 'mysql2';
import { AppError } from '../../Errors/AppError.js';
import type { CompanyContext } from '../../Models/Common.js';
import type { ProcedureResultColumn } from '../../Database/SqlExecutor.js';
import { CompanyDatabaseRepository, type ProcedureParameter } from '../CompanyDatabaseRepository.js';
import { DashboardDataScopesRepository } from './DashboardDataScopesRepository.js';
import { KindTechDatabaseRepository } from '../KindTechDatabaseRepository.js';

function getCentralDataScopeMigrationError(error: unknown, databaseName: string): AppError | null {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  if (code !== 'ER_NO_SUCH_TABLE' && code !== 'ER_BAD_FIELD_ERROR') {
    return null;
  }

  const message =
    error && typeof error === 'object'
      ? String('sqlMessage' in error && typeof error.sqlMessage === 'string' ? error.sqlMessage : 'message' in error ? error.message : '')
      : '';
  if (message.includes('user_company_reseller_access')) {
    return new AppError(`La base central "${databaseName}" requiere DataBaseScripts/0029-user-company-reseller-access.sql.`, {
      statusCode: 503,
      code: 'USER_COMPANY_RESELLER_ACCESS_MIGRATION_REQUIRED',
      cause: error,
    });
  }

  return new AppError(
    `La base central "${databaseName}" tiene un esquema de scopes incompatible o incompleto (${message}). Verifica MYSQL_DATABASE y aplica DataBaseScripts/0030-reconcile-company-data-scopes.sql en esa base.`,
    {
      statusCode: 503,
      code: 'DASHBOARD_DATA_SCOPES_MIGRATION_REQUIRED',
      cause: error,
    },
  );
}

export type DashboardPanelExecutionConfig = {
  panelGuid: string;
  panelType: string;
  status: string;
  isVisible: number | boolean;
  dashboardStatus: string;
  tabStatus: string;
  dashboardProcedureGuid: string | null;
  procedureName: string | null;
  procedureStatus: string | null;
  procedureSecurityType: string | null;
  parametersSchema: unknown;
  procedureParams: unknown;
  panelTimeoutSeconds: number;
  procedureTimeoutSeconds: number | null;
};

type ExecutionConfigRow = RowDataPacket & Record<string, unknown>;

export class DashboardPanelExecutionRepository {
  constructor(
    private readonly catalogDatabase = new KindTechDatabaseRepository(),
    private readonly companyDatabase = new CompanyDatabaseRepository(),
    private readonly dataScopesRepository = new DashboardDataScopesRepository(),
  ) {}

  async getConfig(company: CompanyContext, dashboardGuid: string, tabGuid: string, panelGuid: string) {
    const row = (await this.catalogDatabase.callRows<ExecutionConfigRow>(company, 'sp_dashboard_panel_execution_get', [dashboardGuid, tabGuid, panelGuid]))[0];
    if (!row) return undefined;
    const parse = (value: unknown) => (typeof value === 'string' ? (JSON.parse(value) as unknown) : value);
    return {
      panelGuid: String(row.panel_guid),
      panelType: String(row.panel_type),
      status: String(row.panel_status),
      isVisible: row.is_visible as number | boolean,
      dashboardStatus: String(row.dashboard_status),
      tabStatus: String(row.tab_status),
      dashboardProcedureGuid: row.dashboard_procedure_guid == null ? null : String(row.dashboard_procedure_guid),
      procedureName: row.procedure_name == null ? null : String(row.procedure_name),
      procedureStatus: row.procedure_status == null ? null : String(row.procedure_status),
      procedureSecurityType: row.procedure_security_type == null ? null : String(row.procedure_security_type),
      parametersSchema: parse(row.parameters_schema),
      procedureParams: parse(row.procedure_params),
      panelTimeoutSeconds: Number(row.panel_timeout_seconds ?? 30),
      procedureTimeoutSeconds: row.procedure_timeout_seconds == null ? null : Number(row.procedure_timeout_seconds),
    } satisfies DashboardPanelExecutionConfig;
  }

  async assertDataScopeAuthorized(company: CompanyContext, dataScopeId: string | number, userGuid: string): Promise<void> {
    let activeReseller: boolean;
    try {
      activeReseller = await this.dataScopesRepository.isActiveResellerForCompany(company, dataScopeId);
    } catch (error) {
      const migrationError = getCentralDataScopeMigrationError(error, this.catalogDatabase.getConnectionDetails().database);
      if (migrationError) throw migrationError;
      throw error;
    }
    if (!activeReseller) {
      throw new AppError('El reseller seleccionado no pertenece a la Company o está inactivo.', {
        statusCode: 403,
        code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
      });
    }

    try {
      const access = await this.dataScopesRepository.getUserResellerAccess(company, dataScopeId, userGuid);
      if (access.configured) {
        if (access.allowed) return;
        throw new AppError('El usuario no tiene acceso al reseller seleccionado.', {
          statusCode: 403,
          code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
        });
      }
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code === 'ER_NO_SUCH_TABLE' || code === 'ER_BAD_FIELD_ERROR') {
        const migrationError = getCentralDataScopeMigrationError(error, this.catalogDatabase.getConnectionDetails().database);
        if (migrationError) throw migrationError;
      }
      throw error;
    }

    let rows: RowDataPacket[];
    try {
      rows = await this.companyDatabase.queryRows<RowDataPacket>(
        company,
        `SELECT ds.id
         FROM data_scopes AS ds
         LEFT JOIN user_data_scope_access AS usa
           ON usa.data_scope_id = ds.id
          AND usa.user_guid = ?
          AND usa.status = 'ACTIVE'
         WHERE ds.id = ?
           AND ds.status = 'ACTIVE'
           AND (
             ds.type = 'INTERNAL'
             OR (ds.type = 'RESELLER' AND usa.user_guid IS NOT NULL)
           )
         LIMIT 1`,
        [userGuid, dataScopeId],
      );
    } catch (error) {
      const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
      if (code === 'ER_NO_SUCH_TABLE' || code === 'ER_BAD_FIELD_ERROR') {
        throw new AppError('La base de datos de la empresa requiere las migraciones de Data Scopes.', {
          statusCode: 503,
          code: 'COMPANY_DATA_SCOPE_MIGRATION_REQUIRED',
          cause: error,
        });
      }
      throw error;
    }

    if (rows.length === 0) {
      throw new AppError('El usuario no tiene acceso al ámbito de datos solicitado.', {
        statusCode: 403,
        code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
      });
    }
  }

  async execute(
    company: CompanyContext,
    procedureName: string,
    parameters: readonly ProcedureParameter[],
    timeoutSeconds: number,
  ): Promise<{ resultSets: RowDataPacket[][]; columns: ProcedureResultColumn[] }> {
    if (!/^sp_dash_[a-zA-Z0-9_]{1,112}$/.test(procedureName)) throw new Error('Invalid authorized procedure name');
    return this.companyDatabase.executeReadOnlyProcedureWithMetadata(company, procedureName, parameters, timeoutSeconds);
  }
}
