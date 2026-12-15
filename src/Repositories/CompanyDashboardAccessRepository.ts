import type { RowDataPacket } from 'mysql2';
import type { PoolConnection } from 'mysql2/promise';
import { pool } from '../Config/DatabaseConfig.js';
import { AppError } from '../Errors/AppError.js';
import type { CompanyDashboardSummary } from '../Models/CompanyDashboards/CompanyDashboardDto.js';
import type { DashboardFiltersDto, DashboardResponseDto } from '../Models/Dashboards/DashboardDto.js';
import { toDashboard } from './Dashboards/MySqlDashboardRepository.js';

type DashboardRow = RowDataPacket & {
  id: number | string;
  guid: string;
  name: string;
  description: string | null;
  status: string | null;
  has_access: number | string | boolean;
  resource_count: number | string;
  tab_count: number | string;
};

function isMissingAccessTable(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'ER_NO_SUCH_TABLE' &&
    'message' in error &&
    typeof error.message === 'string' &&
    error.message.includes('company_dashboard_access')
  );
}

function dashboardSummary(row: DashboardRow): CompanyDashboardSummary {
  const id = Number(row.id);
  if (!Number.isSafeInteger(id) || id < 1) {
    throw new AppError('El catálogo contiene un identificador de Dashboard inválido.', {
      statusCode: 503,
      code: 'DASHBOARD_CATALOG_INVALID',
    });
  }
  return {
    id,
    guid: row.guid,
    name: row.name,
    description: row.description,
    status: row.status,
    hasAccess: Boolean(Number(row.has_access)),
    resourceCount: Number(row.resource_count),
    tabCount: Number(row.tab_count),
  };
}

export class CompanyDashboardAccessRepository {
  async listForCompany(companyId: number, search?: string): Promise<CompanyDashboardSummary[]> {
    let rows: DashboardRow[];
    try {
      [rows] = await pool.execute<DashboardRow[]>(
        `SELECT d.id, d.guid, d.name, d.description, d.status,
              EXISTS (
                SELECT 1
                FROM company_dashboard_access cda
                WHERE cda.company_id = ?
                  AND cda.dashboard_id = d.id
                  AND cda.status = 'ACTIVE'
              ) AS has_access,
              (
                SELECT COUNT(DISTINCT r.id)
                FROM dashboard_tabs dt
                JOIN dashboard_tab_resources dtr ON dtr.tab_id = dt.id
                JOIN dashboard_resources r ON r.id = dtr.resource_id
                WHERE dt.dashboard_id = d.id
              ) AS resource_count,
              (
                SELECT COUNT(*)
                FROM dashboard_tabs dt
                WHERE dt.dashboard_id = d.id
              ) AS tab_count
       FROM dashboards d
       WHERE d.id IS NOT NULL
         AND d.guid IS NOT NULL
         AND d.status = 'ACTIVE'
         AND (? IS NULL OR d.name LIKE CONCAT('%', ?, '%'))
       ORDER BY d.name, d.id`,
        [companyId, search ?? null, search ?? null],
      );
    } catch (error) {
      if (isMissingAccessTable(error)) {
        throw new AppError(
          'El módulo Empresa Dashboards aún no está configurado en la base central. Ejecuta DataBaseScripts/0032-company-dashboard-access.sql en la base MYSQL_DATABASE y vuelve a intentar.',
          {
            statusCode: 503,
            code: 'COMPANY_DASHBOARD_ACCESS_SCHEMA_MISSING',
            cause: error,
          },
        );
      }
      throw error;
    }
    return rows.map(dashboardSummary);
  }

  async findDashboardById(dashboardId: number): Promise<{ id: number; guid: string; name: string } | undefined> {
    const [rows] = await pool.execute<(RowDataPacket & { id: number | string; guid: string | null; name: string | null })[]>(
      'SELECT id, guid, name FROM dashboards WHERE id = ?',
      [dashboardId],
    );
    if (rows.length > 1) {
      throw new AppError('El catálogo contiene identificadores de Dashboard duplicados; no se puede asignar con seguridad.', {
        statusCode: 409,
        code: 'DASHBOARD_CATALOG_AMBIGUOUS',
      });
    }
    const row = rows[0];
    if (!row || row.guid === null || !row.name) return undefined;
    const id = Number(row.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      throw new AppError('El catálogo contiene un identificador de Dashboard inválido.', {
        statusCode: 503,
        code: 'DASHBOARD_CATALOG_INVALID',
      });
    }
    return { id, guid: row.guid, name: row.name };
  }

  async listCompanyIdsForUser(userGuid: string): Promise<number[]> {
    const [rows] = await pool.execute<(RowDataPacket & { company_id: number | string })[]>(
      `SELECT DISTINCT uca.company_id
       FROM users u
       JOIN user_company_access uca ON uca.user_id = u.id
       JOIN companies c ON c.id = uca.company_id
       WHERE u.guid = ?
         AND UPPER(TRIM(uca.status)) = 'ACTIVE'
         AND UPPER(TRIM(c.status)) = 'ACTIVE'`,
      [userGuid],
    );
    return rows.map((row) => Number(row.company_id)).filter((id) => Number.isSafeInteger(id) && id > 0);
  }

  async listDashboardsForUser(
    userGuid: string,
    filters: DashboardFiltersDto,
    includeInactive: boolean,
  ): Promise<{ dashboards: DashboardResponseDto[]; total: number }> {
    return this.listDashboards(filters, includeInactive, {
      userGuid,
    });
  }

  async listDashboardsForCompany(
    companyId: number,
    filters: DashboardFiltersDto,
    includeInactive: boolean,
  ): Promise<{ dashboards: DashboardResponseDto[]; total: number }> {
    return this.listDashboards(filters, includeInactive, { companyId });
  }

  private async listDashboards(
    filters: DashboardFiltersDto,
    includeInactive: boolean,
    scope: { userGuid: string } | { companyId: number },
  ): Promise<{ dashboards: DashboardResponseDto[]; total: number }> {
    const companyScope = 'companyId' in scope;
    const where = companyScope
      ? [
          `EXISTS (
             SELECT 1
             FROM company_dashboard_access cda
             JOIN companies c ON c.id = cda.company_id
             WHERE cda.dashboard_id = d.id
               AND cda.company_id = ?
               AND cda.status = 'ACTIVE'
               AND UPPER(TRIM(c.status)) = 'ACTIVE'
           )`,
        ]
      : [
          `EXISTS (
             SELECT 1
             FROM company_dashboard_access cda
             JOIN user_company_access uca ON uca.company_id = cda.company_id
             JOIN users u ON u.id = uca.user_id
             JOIN companies c ON c.id = cda.company_id
             WHERE cda.dashboard_id = d.id
               AND cda.status = 'ACTIVE'
               AND UPPER(TRIM(uca.status)) = 'ACTIVE'
               AND UPPER(TRIM(c.status)) = 'ACTIVE'
               AND u.guid = ?
           )`,
        ];
    const params: (string | number | null)[] = [companyScope ? scope.companyId : scope.userGuid];
    if (filters.search) {
      where.push("(d.name LIKE CONCAT('%', ?, '%') OR COALESCE(d.description, '') LIKE CONCAT('%', ?, '%'))");
      params.push(filters.search, filters.search);
    }
    if (filters.folderId !== undefined) {
      where.push('d.folder_id = ?');
      params.push(filters.folderId);
    }
    if (filters.status) {
      where.push('d.status = ?');
      params.push(filters.status);
    }
    if (!includeInactive) where.push("d.status = 'ACTIVE'");
    if (filters.tags) {
      where.push('JSON_CONTAINS(d.tags, CAST(? AS JSON))');
      params.push(JSON.stringify(filters.tags));
    }
    const whereSql = where.join(' AND ');
    const [countRows] = await pool.execute<(RowDataPacket & { total: number | string })[]>(
      `SELECT COUNT(*) AS total FROM dashboards d WHERE ${whereSql}`,
      params,
    );
    const sortColumns = {
      name: 'd.name',
      createdAt: 'd.created_at',
      updatedAt: 'd.updated_at',
      status: 'd.status',
    } as const;
    const sortColumn = sortColumns[filters.sortBy];
    const offset = (filters.page - 1) * filters.pageSize;
    const [rows] = await pool.execute<DashboardCatalogRow[]>(
      `SELECT d.id, d.guid, d.name, d.description, d.folder_id, d.tags, d.status, d.version,
              d.created_at, d.created_by, d.updated_at, d.updated_by,
              d.refresh_enabled, d.refresh_interval_seconds
       FROM dashboards d
       WHERE ${whereSql}
       ORDER BY ${sortColumn} ${filters.sortDirection}, d.id DESC
       LIMIT ? OFFSET ?`,
      [...params, filters.pageSize, offset],
    );
    return {
      dashboards: rows.map((row) => toDashboard(row)),
      total: Number(countRows[0]?.total ?? 0),
    };
  }

  async hasDashboardAccess(companyIds: number[], dashboardGuid: string): Promise<boolean> {
    if (!companyIds.length) return false;
    const placeholders = companyIds.map(() => '?').join(', ');
    const [rows] = await pool.execute<(RowDataPacket & { has_access: number | string })[]>(
      `SELECT EXISTS (
         SELECT 1
         FROM dashboards d
         JOIN company_dashboard_access cda ON cda.dashboard_id = d.id
         WHERE d.guid = ?
           AND cda.company_id IN (${placeholders})
           AND cda.status = 'ACTIVE'
       ) AS has_access`,
      [dashboardGuid, ...companyIds],
    );
    return Number(rows[0]?.has_access ?? 0) === 1;
  }

  async hasAnyDashboardAccess(companyIds: number[]): Promise<boolean> {
    if (!companyIds.length) return false;
    const placeholders = companyIds.map(() => '?').join(', ');
    const [rows] = await pool.execute<(RowDataPacket & { has_access: number | string })[]>(
      `SELECT EXISTS (
         SELECT 1
         FROM company_dashboard_access
         WHERE company_id IN (${placeholders})
           AND status = 'ACTIVE'
       ) AS has_access`,
      companyIds,
    );
    return Number(rows[0]?.has_access ?? 0) === 1;
  }

  async grant(connection: PoolConnection, companyId: number, dashboardId: number, actorId: number): Promise<void> {
    await connection.execute(
      `INSERT INTO company_dashboard_access (company_id, dashboard_id, status, created_by)
       VALUES (?, ?, 'ACTIVE', ?)
       ON DUPLICATE KEY UPDATE
         status = 'ACTIVE',
         updated_at = CURRENT_TIMESTAMP(3),
         updated_by = VALUES(created_by)`,
      [companyId, dashboardId, actorId],
    );
  }

  async revoke(connection: PoolConnection, companyId: number, dashboardId: number, actorId: number): Promise<void> {
    await connection.execute(
      `INSERT INTO company_dashboard_access (company_id, dashboard_id, status, created_by, updated_at, updated_by)
       VALUES (?, ?, 'INACTIVE', ?, CURRENT_TIMESTAMP(3), ?)
       ON DUPLICATE KEY UPDATE
         status = 'INACTIVE',
         updated_at = CURRENT_TIMESTAMP(3),
         updated_by = VALUES(updated_by)`,
      [companyId, dashboardId, actorId, actorId],
    );
  }

  async withTransaction<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T> {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  }
}

type DashboardCatalogRow = RowDataPacket & {
  id: number | string;
  guid: string;
  name: string;
  description: string | null;
  folder_id: number | string | null;
  tags: string | string[];
  status: 'ACTIVE' | 'INACTIVE';
  version: number | string;
  created_at: Date | string;
  created_by: number | string;
  updated_at: Date | string | null;
  updated_by: number | string | null;
  refresh_enabled: number | boolean;
  refresh_interval_seconds: number | string;
};

export const companyDashboardAccessRepository = new CompanyDashboardAccessRepository();
