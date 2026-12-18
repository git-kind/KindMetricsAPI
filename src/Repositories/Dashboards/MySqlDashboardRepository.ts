import type { RowDataPacket } from 'mysql2';
import { AppError } from '../../Errors/AppError.js';
import type { CreateDashboardDto, DashboardFiltersDto, DashboardResponseDto, UpdateDashboardDto } from '../../Models/Dashboards/DashboardDto.js';
import { KindTechDatabaseRepository } from '../KindTechDatabaseRepository.js';
import type { DashboardRepository } from './DashboardRepository.js';

export type DashboardRow = RowDataPacket & {
  id: number | string;
  guid: string;
  name: string;
  description: string | null;
  folder_id: number | string | null;
  tags: string | string[];
  refresh_enabled: number | boolean;
  refresh_interval_seconds: number | string;
  status: 'ACTIVE' | 'INACTIVE';
  version: number | string;
  created_at: Date | string;
  created_by: number | string;
  updated_at: Date | string | null;
  updated_by: number | string | null;
};

function parseTags(value: string | string[]): string[] {
  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value) as unknown;
    } catch {
      throw new AppError('El Dashboard almacenado tiene etiquetas con formato inválido.', {
        code: 'DASHBOARD_DATA_INVALID',
      });
    }
  }
  if (!Array.isArray(parsed) || !parsed.every((tag) => typeof tag === 'string')) {
    throw new AppError('El Dashboard almacenado tiene etiquetas con formato inválido.', {
      code: 'DASHBOARD_DATA_INVALID',
    });
  }
  return parsed;
}

function positiveSafeInteger(value: number | string, field: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new AppError(`El campo ${field} del Dashboard almacenado es inválido.`, {
      code: 'DASHBOARD_DATA_INVALID',
    });
  }
  return parsed;
}

function formatDate(value: Date | string | null): string | null {
  if (value === null) return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new AppError('El Dashboard almacenado tiene una fecha inválida.', {
      code: 'DASHBOARD_DATA_INVALID',
    });
  }
  return date.toISOString();
}

export function toDashboard(row: DashboardRow): DashboardResponseDto {
  return {
    id: positiveSafeInteger(row.id, 'id'),
    guid: row.guid,
    name: row.name,
    description: row.description,
    folderId: row.folder_id === null ? null : positiveSafeInteger(row.folder_id, 'folder_id'),
    tags: parseTags(row.tags),
    refreshEnabled: Boolean(row.refresh_enabled),
    refreshIntervalSeconds: positiveSafeInteger(row.refresh_interval_seconds, 'refresh_interval_seconds'),
    status: row.status,
    version: positiveSafeInteger(row.version, 'version'),
    createdAt: formatDate(row.created_at)!,
    createdBy: positiveSafeInteger(row.created_by, 'created_by'),
    updatedAt: formatDate(row.updated_at),
    updatedBy: row.updated_by === null ? null : positiveSafeInteger(row.updated_by, 'updated_by'),
  };
}

function translatePersistenceError(error: unknown): never {
  const message = error && typeof error === 'object' && 'sqlMessage' in error && typeof error.sqlMessage === 'string' ? error.sqlMessage : '';
  const errorCode = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const errorNumber = error && typeof error === 'object' && 'errno' in error ? error.errno : undefined;
  if (
    (errorCode === 'ER_NO_DEFAULT_FOR_FIELD' || errorNumber === 1364) &&
    message.includes("Field 'id' doesn't have a default value")
  ) {
    throw new AppError(
      'La tabla dashboards requiere la migración 0031-dashboard-id-auto-increment.sql en la base central KindMetrics.',
      {
        statusCode: 503,
        code: 'DASHBOARD_ID_MIGRATION_REQUIRED',
        cause: error,
      },
    );
  }
  if (message.includes('DASHBOARD_VERSION_CONFLICT')) {
    throw new AppError('El Dashboard fue modificado por otra operación. Recarga el recurso e inténtalo de nuevo.', {
      statusCode: 409,
      code: 'DASHBOARD_VERSION_CONFLICT',
    });
  }
  if (message.includes('DASHBOARD_DELETE_BLOCKED')) {
    throw new AppError('No se puede eliminar el Dashboard porque tiene dependencias.', {
      statusCode: 409,
      code: 'DASHBOARD_DELETE_BLOCKED',
    });
  }
  if (message.includes('DASHBOARD_NOT_FOUND')) {
    throw new AppError('El Dashboard solicitado no existe o no está disponible.', {
      statusCode: 404,
      code: 'DASHBOARD_NOT_FOUND',
    });
  }
  if (message.includes('INVALID_DASHBOARD_')) {
    throw new AppError('Los datos del Dashboard no cumplen las reglas de validación.', {
      statusCode: 400,
      code: 'INVALID_DASHBOARD_DATA',
    });
  }
  throw error;
}

export class MySqlDashboardRepository implements DashboardRepository {
  constructor(private readonly database = new KindTechDatabaseRepository()) {}

  async list(filters: DashboardFiltersDto, includeInactive: boolean) {
    const params = [
      filters.search ?? null,
      filters.folderId ?? null,
      filters.status ?? null,
      filters.tags ? JSON.stringify(filters.tags) : null,
      filters.page,
      filters.pageSize,
      filters.sortBy,
      filters.sortDirection,
      includeInactive ? 1 : 0,
    ];
    try {
      const sets = await this.database.callCentralResultSets<DashboardRow>('sp_dashboard_list', params);
      const dashboards = (sets[0] ?? []).map(toDashboard);
      const total = Number(sets[1]?.[0]?.total_count ?? 0);
      return { dashboards, total };
    } catch (error) {
      return translatePersistenceError(error);
    }
  }

  async get(guid: string, includeInactive: boolean) {
    try {
      const rows = await this.database.callCentralRows<DashboardRow>('sp_dashboard_get', [guid, includeInactive ? 1 : 0]);
      return rows[0] ? toDashboard(rows[0]) : undefined;
    } catch (error) {
      return translatePersistenceError(error);
    }
  }

  async create(input: CreateDashboardDto, actorId: number) {
    try {
      const rows = await this.database.callCentralRows<DashboardRow>('sp_dashboard_create', [
        input.name,
        input.description ?? null,
        input.folderId ?? null,
        JSON.stringify(input.tags),
        input.refreshEnabled ? 1 : 0,
        input.refreshIntervalSeconds,
        actorId,
      ]);
      if (!rows[0]) {
        throw new AppError('No se pudo recuperar el Dashboard recién creado.', {
          code: 'DASHBOARD_CREATE_FAILED',
        });
      }
      return toDashboard(rows[0]);
    } catch (error) {
      return translatePersistenceError(error);
    }
  }

  async update(guid: string, input: UpdateDashboardDto, actorId: number) {
    try {
      const { expectedVersion, ...properties } = input;
      const rows = await this.database.callCentralRows<DashboardRow>(
        'sp_dashboard_update',
        [guid, JSON.stringify(properties), expectedVersion, actorId],
      );
      return rows[0] ? toDashboard(rows[0]) : undefined;
    } catch (error) {
      return translatePersistenceError(error);
    }
  }

  async duplicate(guid: string, name: string | undefined, includePanels: boolean, actorId: number) {
    try {
      const rows = await this.database.callCentralRows<DashboardRow>(
        'sp_dashboard_duplicate',
        [guid, name ?? null, includePanels ? 1 : 0, actorId],
      );
      return rows[0] ? toDashboard(rows[0]) : undefined;
    } catch (error) {
      return translatePersistenceError(error);
    }
  }

  async setStatus(guid: string, status: 'ACTIVE' | 'INACTIVE', expectedVersion: number, actorId: number) {
    try {
      const rows = await this.database.callCentralRows<DashboardRow>(
        'sp_dashboard_set_status',
        [guid, status, expectedVersion, actorId],
      );
      return rows[0] ? toDashboard(rows[0]) : undefined;
    } catch (error) {
      return translatePersistenceError(error);
    }
  }

  async delete(guid: string) {
    try {
      const rows = await this.database.callCentralRows<RowDataPacket>('sp_dashboard_delete', [guid]);
      return rows.length > 0;
    } catch (error) {
      return translatePersistenceError(error);
    }
  }
}
