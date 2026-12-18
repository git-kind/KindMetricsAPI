import type { ResultSetHeader, RowDataPacket } from 'mysql2';
import { AppError } from '../Errors/AppError.js';
import type { CompanyContext } from '../Models/Common.js';
import { companyConnectionService } from '../Services/CompanyConnectionService.js';
import {
  callStoredProcedure,
  executeReadOnlyProcedure,
  executeReadOnlyProcedureWithMetadata,
  getExecutorDatabaseName,
  getExecutorUserName,
  logDatabaseConnection,
  type ProcedureResultColumn,
} from '../Database/SqlExecutor.js';
import mysql from 'mysql2/promise';

export type ProcedureParameter = string | number | null | Buffer;

function translateCompanyDatabaseError(error: unknown): never {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;

  if (code === 'ER_SP_DOES_NOT_EXIST') {
    throw new AppError('El procedimiento autorizado no existe en la base de datos de la empresa.', {
      statusCode: 404,
      code: 'COMPANY_DASHBOARD_PROCEDURE_NOT_FOUND',
      cause: error,
    });
  }

  if (code === 'ER_PROCACCESS_DENIED_ERROR' || code === 'ER_DBACCESS_DENIED_ERROR') {
    throw new AppError('El usuario de la base de datos de la empresa no tiene permiso para ejecutar el procedimiento.', {
      statusCode: 403,
      code: 'COMPANY_DASHBOARD_PROCEDURE_ACCESS_DENIED',
      cause: error,
    });
  }

  if (code === 'ER_ACCESS_DENIED_ERROR') {
    throw new AppError('MySQL rechazó las credenciales configuradas para la base de datos de la empresa.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_CREDENTIALS_INVALID',
      cause: error,
    });
  }

  if (code === 'ER_BAD_DB_ERROR') {
    throw new AppError('La base de datos configurada para la empresa no existe o no está disponible.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_NOT_FOUND',
      cause: error,
    });
  }

  if (typeof code === 'string' && ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET', 'PROTOCOL_CONNECTION_LOST'].includes(code)) {
    throw new AppError('No fue posible conectar con la base de datos configurada para la empresa.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_UNAVAILABLE',
      cause: error,
    });
  }

  throw error;
}

function addDatabaseDetailsToError(error: unknown, databaseName: string | undefined, databaseUser: string | undefined): Error {
  if (error instanceof AppError) {
    if (databaseName) Object.assign(error, { databaseName });
    if (databaseUser) Object.assign(error, { databaseUser });
    return error;
  }

  const source =
    error && typeof error === 'object'
      ? (error as {
          code?: unknown;
          errno?: unknown;
          sqlState?: unknown;
          sqlMessage?: unknown;
        })
      : {};
  return Object.assign(new Error('Company database procedure execution failed', { cause: error }), {
    ...(typeof source.code === 'string' ? { code: source.code } : {}),
    ...(typeof source.errno === 'number' ? { errno: source.errno } : {}),
    ...(typeof source.sqlState === 'string' ? { sqlState: source.sqlState } : {}),
    ...(typeof source.sqlMessage === 'string' ? { sqlMessage: source.sqlMessage } : {}),
    ...(databaseName ? { databaseName } : {}),
    ...(databaseUser ? { databaseUser } : {}),
  });
}

const provisionedDashboardResources = new Set<number>();

async function ensureTenantDashboardResources(company: CompanyContext, tenantPool: unknown): Promise<void> {
  if (provisionedDashboardResources.has(company.id)) return;
  if (!tenantPool || typeof tenantPool !== 'object' || !('query' in tenantPool) || typeof tenantPool.query !== 'function') return;

  const targetDatabase = getExecutorDatabaseName(tenantPool as Parameters<typeof getExecutorDatabaseName>[0]);
  if (!targetDatabase) return;
  const sourceDatabase = process.env.MYSQL_DASHBOARD_PROCEDURES_DATABASE?.trim() || 'KindMetricsData';
  const adminHost = process.env.MYSQL_HOST?.trim() || '127.0.0.1';
  const adminPort = Number(process.env.MYSQL_PORT ?? 3306);
  const adminUser = process.env.MYSQL_USER;
  const adminPassword = process.env.MYSQL_PASSWORD;
  if (!adminUser) return;

  let sourceConnection: Awaited<ReturnType<typeof mysql.createConnection>> | undefined;
  try {
    sourceConnection = await mysql.createConnection({
      host: adminHost,
      port: adminPort,
      database: sourceDatabase,
      user: adminUser,
      password: adminPassword,
      multipleStatements: false,
      connectTimeout: 5000,
    });

    const [tableRows] = await sourceConnection.query<RowDataPacket[]>(
      'SELECT TABLE_NAME AS table_name, TABLE_TYPE AS table_type FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME',
      [sourceDatabase],
    );

    for (const row of tableRows) {
      const tableName = String(row.table_name);
      const tableType = String(row.table_type);
      if (tableType === 'BASE TABLE') {
        if (['data_scopes', 'user_data_scope_access', 'pstn_calls_old'].includes(tableName)) continue;
        await sourceConnection.query(`CREATE TABLE IF NOT EXISTS \`${targetDatabase}\`.\`${tableName}\` LIKE \`${sourceDatabase}\`.\`${tableName}\``);
      }
    }

    for (const tableName of [
      'direct_routing_calls',
      'pstn_calls',
      'teams_call_records',
      'teams_call_journey_legs',
      'teams_call_journeys',
      'teams_call_participants',
      'teams_call_trace',
      'teams_call_trace_segments',
      'teams_call_trace_sessions',
      'vaac_report_rows',
    ]) {
      try {
        const [columns] = await sourceConnection.query<RowDataPacket[]>(`SHOW COLUMNS FROM \`${targetDatabase}\`.\`${tableName}\``);
        const names = new Set(columns.map((column) => String(column.Field)));
        if (!names.has('scope_id')) {
          await sourceConnection.query(`ALTER TABLE \`${targetDatabase}\`.\`${tableName}\` ADD COLUMN \`scope_id\` bigint unsigned DEFAULT NULL`);
        }
        if (!names.has('data_scope_id')) {
          await sourceConnection.query(`ALTER TABLE \`${targetDatabase}\`.\`${tableName}\` ADD COLUMN \`data_scope_id\` bigint unsigned DEFAULT NULL`);
        }
        await sourceConnection
          .query(
            `UPDATE \`${targetDatabase}\`.\`${tableName}\` SET \`scope_id\` = COALESCE(\`scope_id\`, \`data_scope_id\`), \`data_scope_id\` = COALESCE(\`data_scope_id\`, \`scope_id\`)`,
          )
          .catch(() => undefined);
      } catch {
        // The table may not exist in an older tenant; it is created above when present in the template.
      }
    }

    for (const row of tableRows) {
      const viewName = String(row.table_name);
      if (String(row.table_type) !== 'VIEW') continue;
      try {
        const [viewRows] = await sourceConnection.query<RowDataPacket[]>(`SHOW CREATE VIEW \`${viewName}\``);
        const ddl = String(viewRows[0]?.['Create View'] ?? '');
        const asIndex = ddl.toUpperCase().indexOf(' AS ');
        if (asIndex >= 0) {
          await sourceConnection.query(`CREATE OR REPLACE VIEW \`${targetDatabase}\`.\`${viewName}\` AS ${ddl.slice(asIndex + 4)}`);
        }
      } catch {
        // A dependent view may be repaired in a later pass; procedures remain usable if base tables exist.
      }
    }

    const [{ dashboardAssignmentService }, { companyDashboardAccessRepository }] = await Promise.all([
      import('../Services/DashboardAssignmentService.js'),
      import('./CompanyDashboardAccessRepository.js'),
    ]);
    const assignedDashboards = await companyDashboardAccessRepository.listForCompany(company.id);
    const failures = [];
    for (const dashboard of assignedDashboards.filter((item) => item.hasAccess)) {
      const assignment = await dashboardAssignmentService.assign(company, dashboard.guid);
      failures.push(...assignment.failures);
    }
    if (failures.length > 0) {
      throw new AppError('No se pudieron sincronizar todos los recursos de los Dashboards asignados a la empresa.', {
        statusCode: 503,
        code: 'COMPANY_DASHBOARD_RESOURCES_PROVISION_FAILED',
        context: { failures },
      });
    }

    provisionedDashboardResources.add(company.id);
  } catch (error) {
    const appError = error instanceof AppError ? error : undefined;
    console.warn('No fue posible sincronizar automáticamente los recursos del Dashboard en la empresa.', {
      companyId: company.id,
      companyCode: company.code,
      errorCode: appError?.code ?? (error && typeof error === 'object' && 'code' in error ? error.code : String(error)),
      errorMessage: appError?.message ?? (error instanceof Error ? error.message : String(error)),
      failures: appError?.context?.failures,
      cause: appError?.cause,
    });
    throw error;
  } finally {
    await sourceConnection?.end().catch(() => undefined);
  }
}

export class CompanyDatabaseRepository {
  async getProcedureParameters(company: CompanyContext, procedureName: string) {
    if (!/^sp_dash_[a-zA-Z0-9_]{1,112}$/.test(procedureName)) {
      throw new Error('Invalid dashboard procedure name');
    }
    const rows = await this.queryRows<RowDataPacket>(
      company,
      `SELECT PARAMETER_NAME AS parameter_name, DATA_TYPE AS data_type,
              PARAMETER_MODE AS parameter_mode, ORDINAL_POSITION AS ordinal_position
       FROM information_schema.PARAMETERS
       WHERE SPECIFIC_SCHEMA = DATABASE() AND SPECIFIC_NAME = ?
       ORDER BY ORDINAL_POSITION`,
      [procedureName],
    );
    return rows.map((row) => ({
      name: row.parameter_name == null ? '' : String(row.parameter_name),
      type: String(row.data_type).toLowerCase(),
      mode: row.parameter_mode == null ? 'IN' : String(row.parameter_mode).toUpperCase(),
      ordinalPosition: Number(row.ordinal_position),
    }));
  }

  async getProcedureDdl(company: CompanyContext, procedureName: string): Promise<string | undefined> {
    if (!/^sp_dash_[a-zA-Z0-9_]{1,112}$/.test(procedureName)) {
      throw new Error('Invalid dashboard procedure name');
    }
    const companyPool = await companyConnectionService.getPool(company);
    let companyError: unknown;
    try {
      const [rows] = await companyPool.query<(RowDataPacket & { 'Create Procedure'?: unknown })[]>(`SHOW CREATE PROCEDURE \`${procedureName}\``);
      if (typeof rows[0]?.['Create Procedure'] === 'string') return rows[0]['Create Procedure'];
    } catch (error) {
      companyError = error;
    }

    const targetDatabase = getExecutorDatabaseName(companyPool);
    const adminUser = process.env.MYSQL_USER?.trim();
    if (!targetDatabase || !adminUser) {
      if (companyError) return translateCompanyDatabaseError(companyError);
      return undefined;
    }

    let adminConnection: Awaited<ReturnType<typeof mysql.createConnection>> | undefined;
    try {
      adminConnection = await mysql.createConnection({
        host: process.env.MYSQL_HOST?.trim() || '127.0.0.1',
        port: Number(process.env.MYSQL_PORT ?? 3306),
        database: targetDatabase,
        user: adminUser,
        password: process.env.MYSQL_PASSWORD,
        multipleStatements: false,
        connectTimeout: 5000,
      });
      const [rows] = await adminConnection.query<(RowDataPacket & { 'Create Procedure'?: unknown })[]>(`SHOW CREATE PROCEDURE \`${procedureName}\``);
      return typeof rows[0]?.['Create Procedure'] === 'string' ? rows[0]['Create Procedure'] : undefined;
    } catch (error) {
      if (companyError) {
        throw new AppError(`No se pudo leer la definición del procedimiento "${procedureName}" con las conexiones de empresa ni de administración.`, {
          statusCode: 503,
          code: 'COMPANY_DASHBOARD_PROCEDURE_BACKUP_FAILED',
          cause: error,
          context: { companyCode: company.code, procedureName },
        });
      }
      return translateCompanyDatabaseError(error);
    } finally {
      await adminConnection?.end().catch(() => undefined);
    }
  }

  async logConnection(company: CompanyContext, message: string, requestId?: string): Promise<void> {
    const companyPool = await companyConnectionService.getPool(company);
    logDatabaseConnection(companyPool, message, requestId ? { requestId } : {});
  }

  async execute(company: CompanyContext, sql: string, params: readonly ProcedureParameter[] = []): Promise<ResultSetHeader> {
    try {
      const companyPool = await companyConnectionService.getPool(company);
      const [result] = await companyPool.execute<ResultSetHeader>(sql, [...params]);
      return result;
    } catch (error) {
      return translateCompanyDatabaseError(error);
    }
  }

  async executeDdl(company: CompanyContext, sql: string): Promise<void> {
    try {
      const companyPool = await companyConnectionService.getPool(company);
      await companyPool.query(sql);
    } catch (error) {
      return translateCompanyDatabaseError(error);
    }
  }

  async executeProcedureDdl(company: CompanyContext, sql: string): Promise<void> {
    const companyPool = await companyConnectionService.getPool(company);
    const targetDatabase = getExecutorDatabaseName(companyPool);
    const adminUser = process.env.MYSQL_USER?.trim();
    if (!targetDatabase || !adminUser) {
      throw new AppError('No está configurada la conexión administrativa para actualizar procedimientos de Dashboard.', {
        statusCode: 503,
        code: 'COMPANY_DASHBOARD_ROUTINE_ADMIN_UNAVAILABLE',
      });
    }

    let adminConnection: Awaited<ReturnType<typeof mysql.createConnection>> | undefined;
    try {
      adminConnection = await mysql.createConnection({
        host: process.env.MYSQL_HOST?.trim() || '127.0.0.1',
        port: Number(process.env.MYSQL_PORT ?? 3306),
        database: targetDatabase,
        user: adminUser,
        password: process.env.MYSQL_PASSWORD,
        multipleStatements: false,
        connectTimeout: 5000,
      });
      await adminConnection.query(sql);
    } catch (error) {
      return translateCompanyDatabaseError(error);
    } finally {
      await adminConnection?.end().catch(() => undefined);
    }
  }

  async queryRows<T extends RowDataPacket>(company: CompanyContext, sql: string, params: readonly ProcedureParameter[] = []): Promise<T[]> {
    try {
      const companyPool = await companyConnectionService.getPool(company);
      const [rows] = await companyPool.execute<T[]>(sql, [...params]);
      return rows;
    } catch (error) {
      return translateCompanyDatabaseError(error);
    }
  }

  async callRows<T extends RowDataPacket>(company: CompanyContext, procedure: string, params: readonly ProcedureParameter[] = []): Promise<T[]> {
    const resultSets = await this.callResultSets<T>(company, procedure, params);
    return resultSets[0] ?? [];
  }

  async callResultSets<T extends RowDataPacket>(company: CompanyContext, procedure: string, params: readonly ProcedureParameter[] = []): Promise<T[][]> {
    try {
      const companyPool = await companyConnectionService.getPool(company);
      return await callStoredProcedure<T>(companyPool, procedure, params);
    } catch (error) {
      return translateCompanyDatabaseError(error);
    }
  }

  async executeReadOnlyProcedure(
    company: CompanyContext,
    procedure: string,
    params: readonly ProcedureParameter[],
    timeoutSeconds: number,
  ): Promise<RowDataPacket[][]> {
    try {
      const companyPool = await companyConnectionService.getPool(company);
      return await executeReadOnlyProcedure(companyPool, procedure, params, timeoutSeconds);
    } catch (error) {
      return translateCompanyDatabaseError(error);
    }
  }

  async executeReadOnlyProcedureWithMetadata(
    company: CompanyContext,
    procedure: string,
    params: readonly ProcedureParameter[],
    timeoutSeconds: number,
  ): Promise<{ resultSets: RowDataPacket[][]; columns: ProcedureResultColumn[] }> {
    let companyPool;
    try {
      companyPool = await companyConnectionService.getPool(company);
      await ensureTenantDashboardResources(company, companyPool);
      return await executeReadOnlyProcedureWithMetadata(companyPool, procedure, params, timeoutSeconds);
    } catch (error) {
      return translateCompanyDatabaseError(
        companyPool ? addDatabaseDetailsToError(error, getExecutorDatabaseName(companyPool), getExecutorUserName(companyPool)) : error,
      );
    }
  }
}

export const companyDatabaseRepository = new CompanyDatabaseRepository();
