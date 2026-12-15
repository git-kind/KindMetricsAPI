import type { RowDataPacket } from 'mysql2';
import type { CompanyContext } from '../../Models/Common.js';
import type { CreateDashboardResourceDto, ReplaceDashboardTabResourcesDto, UpdateDashboardResourceDto } from '../../Models/Dashboards/DashboardResourceDto.js';
import { KindTechDatabaseRepository } from '../KindTechDatabaseRepository.js';

type ResourceRow = RowDataPacket & Record<string, unknown>;

function parseJson(value: unknown): unknown {
  return typeof value === 'string' ? (JSON.parse(value) as unknown) : value;
}

function toResource(row: ResourceRow) {
  const date = (value: unknown) => (value == null ? null : new Date(value as string | Date).toISOString());
  return {
    id: Number(row.id),
    guid: String(row.guid),
    dashboardGuid: String(row.dashboard_guid),
    type: String(row.resource_type) as 'TABLE' | 'VIEW' | 'PROCEDURE',
    name: String(row.resource_name),
    description: row.description == null ? null : String(row.description),
    definition: parseJson(row.definition),
    status: String(row.status) as 'ACTIVE' | 'INACTIVE',
    version: Number(row.version),
    createdAt: date(row.created_at)!,
    updatedAt: date(row.updated_at),
  };
}

const resourceSelect = `SELECT r.id, r.guid, d.guid AS dashboard_guid, r.resource_type, r.resource_name,
  r.description, r.definition, r.status, r.version, r.created_at, r.updated_at
  FROM dashboard_resources r JOIN dashboards d ON d.id = r.dashboard_id`;

export class DashboardResourcesRepository {
  constructor(private readonly database = new KindTechDatabaseRepository()) {}

  async list(company: CompanyContext, dashboardGuid: string, type?: string, status?: string) {
    const rows = await this.database.queryRows<ResourceRow>(
      company,
      `${resourceSelect}
       WHERE d.guid = ? AND (? IS NULL OR r.resource_type = ?) AND (? IS NULL OR r.status = ?)
       ORDER BY r.resource_type, r.resource_name`,
      [dashboardGuid, type ?? null, type ?? null, status ?? null, status ?? null],
    );
    return rows.map(toResource);
  }

  async listForDashboardId(company: CompanyContext, dashboardId: number) {
    const rows = await this.database.queryRows<ResourceRow>(
      company,
      `SELECT r.id, r.guid, d.guid AS dashboard_guid, r.resource_type, r.resource_name,
         r.description, r.definition, r.status, r.version, r.created_at, r.updated_at
       FROM dashboard_resources r
       JOIN dashboards d ON d.id = r.dashboard_id
       WHERE r.dashboard_id = ?
         AND r.resource_type IN ('TABLE', 'VIEW', 'PROCEDURE')
       ORDER BY r.resource_type, r.resource_name`,
      [dashboardId],
    );
    return rows.map(toResource);
  }

  async listAssignedToTabs(company: CompanyContext, dashboardGuid: string, type?: string, status?: string) {
    const rows = await this.database.queryRows<ResourceRow>(
      company,
      `SELECT DISTINCT r.id, r.guid, d.guid AS dashboard_guid, r.resource_type, r.resource_name,
         r.description, r.definition, r.status, r.version, r.created_at, r.updated_at
       FROM dashboard_resources r
       JOIN dashboards d ON d.id = r.dashboard_id
       JOIN dashboard_tabs t ON t.dashboard_id = d.id
       JOIN dashboard_tab_resources tr ON tr.tab_id = t.id AND tr.resource_id = r.id
       WHERE d.guid = ? AND (? IS NULL OR r.resource_type = ?) AND (? IS NULL OR r.status = ?)
       ORDER BY r.resource_type, r.resource_name`,
      [dashboardGuid, type ?? null, type ?? null, status ?? null, status ?? null],
    );
    return rows.map(toResource);
  }

  async get(company: CompanyContext, dashboardGuid: string, resourceGuid: string) {
    const rows = await this.database.queryRows<ResourceRow>(company, `${resourceSelect} WHERE d.guid = ? AND r.guid = ? LIMIT 1`, [
      dashboardGuid,
      resourceGuid,
    ]);
    return rows[0] ? toResource(rows[0]) : undefined;
  }

  async create(company: CompanyContext, dashboardGuid: string, input: CreateDashboardResourceDto, actor: number) {
    const dashboards = await this.database.queryRows<ResourceRow>(company, 'SELECT id FROM dashboards WHERE guid = ? LIMIT 1', [dashboardGuid]);
    if (!dashboards[0]) return undefined;
    await this.database.execute(
      company,
      `INSERT INTO dashboard_resources
        (guid, dashboard_id, resource_type, resource_name, description, definition, status, version, created_by)
       VALUES (UUID(), ?, ?, ?, ?, ?, 'ACTIVE', 1, ?)`,
      [Number(dashboards[0].id), input.type, input.name, input.description ?? null, JSON.stringify(input.definition), actor],
    );
    const rows = await this.database.queryRows<ResourceRow>(
      company,
      `${resourceSelect} WHERE d.guid = ? AND r.resource_type = ? AND r.resource_name = ? LIMIT 1`,
      [dashboardGuid, input.type, input.name],
    );
    return rows[0] ? toResource(rows[0]) : undefined;
  }

  async update(company: CompanyContext, dashboardGuid: string, resourceGuid: string, input: UpdateDashboardResourceDto, actor: number) {
    const { expectedVersion, ...changes } = input;
    const current = await this.get(company, dashboardGuid, resourceGuid);
    if (!current) return undefined;
    const update = await this.database.execute(
      company,
      `UPDATE dashboard_resources r
       JOIN dashboards d ON d.id = r.dashboard_id
       SET r.resource_name = COALESCE(?, r.resource_name),
           r.description = IF(?, ?, r.description),
           r.definition = COALESCE(?, r.definition),
           r.status = COALESCE(?, r.status),
           r.version = r.version + 1,
           r.updated_by = ?,
           r.updated_at = CURRENT_TIMESTAMP(3)
       WHERE d.guid = ? AND r.guid = ? AND r.version = ?`,
      [
        changes.name ?? null,
        Object.hasOwn(changes, 'description') ? 1 : 0,
        changes.description ?? null,
        changes.definition === undefined ? null : JSON.stringify(changes.definition),
        changes.status ?? null,
        actor,
        dashboardGuid,
        resourceGuid,
        expectedVersion,
      ],
    );
    if (update.affectedRows !== 1) return this.get(company, dashboardGuid, resourceGuid);
    return this.get(company, dashboardGuid, resourceGuid);
  }

  async delete(company: CompanyContext, dashboardGuid: string, resourceGuid: string, expectedVersion: number) {
    const resource = await this.get(company, dashboardGuid, resourceGuid);
    if (!resource) return 'not-found' as const;
    if (resource.version !== expectedVersion) return 'version-conflict' as const;
    const assignments = await this.database.queryRows<ResourceRow>(
      company,
      `SELECT 1 FROM dashboard_tab_resources tr
       JOIN dashboard_resources r ON r.id = tr.resource_id
       WHERE r.guid = ? LIMIT 1`,
      [resourceGuid],
    );
    if (assignments.length) return 'in-use' as const;
    const result = await this.database.execute(
      company,
      `DELETE r FROM dashboard_resources r
       JOIN dashboards d ON d.id = r.dashboard_id
       WHERE d.guid = ? AND r.guid = ? AND r.version = ?`,
      [dashboardGuid, resourceGuid, expectedVersion],
    );
    if (result.affectedRows === 1) return 'deleted' as const;
    const remaining = await this.get(company, dashboardGuid, resourceGuid);
    if (!remaining) return 'not-found' as const;
    if (remaining.version !== expectedVersion) return 'version-conflict' as const;
    return 'in-use' as const;
  }

  async listTabProcedures(company: CompanyContext, dashboardGuid: string, tabGuid: string) {
    const rows = await this.database.queryRows<ResourceRow>(
      company,
      `${resourceSelect}
       JOIN dashboard_tab_resources tr ON tr.resource_id = r.id
       JOIN dashboard_tabs t ON t.id = tr.tab_id
       WHERE d.guid = ? AND t.guid = ? AND r.resource_type = 'PROCEDURE'
         AND r.status = 'ACTIVE'
       ORDER BY r.resource_name`,
      [dashboardGuid, tabGuid],
    );
    return rows.map(toResource);
  }

  async listTabPanelProcedures(company: CompanyContext, dashboardGuid: string, tabGuid: string) {
    const rows = await this.database.queryRows<ResourceRow>(
      company,
      `SELECT dp.guid, dp.procedure_name, dp.description, dp.parameters_schema,
              dp.result_schema, dp.status, dp.execution_timeout_seconds, dp.version
       FROM dashboards d
       JOIN dashboard_tabs t ON t.dashboard_id = d.id
       JOIN dashboard_tab_resources tr ON tr.tab_id = t.id
       JOIN dashboard_resources r ON r.id = tr.resource_id AND r.dashboard_id = d.id
       JOIN dashboard_procedures dp ON dp.procedure_name = r.resource_name
       WHERE d.guid = ? AND t.guid = ?
         AND r.resource_type = 'PROCEDURE' AND r.status = 'ACTIVE'
         AND dp.status = 'ACTIVE'
         AND dp.procedure_name REGEXP '^sp_dash_[A-Za-z0-9_]{1,112}$'
       ORDER BY dp.procedure_name`,
      [dashboardGuid, tabGuid],
    );
    return rows.map((row) => ({
      guid: String(row.guid),
      procedureName: String(row.procedure_name),
      description: row.description == null ? null : String(row.description),
      parametersSchema: parseJson(row.parameters_schema),
      resultSchema: parseJson(row.result_schema),
      status: 'ACTIVE' as const,
      executionTimeoutSeconds: Number(row.execution_timeout_seconds),
      version: Number(row.version),
    }));
  }

  async replaceTabProcedures(company: CompanyContext, dashboardGuid: string, tabGuid: string, input: ReplaceDashboardTabResourcesDto, actor: number) {
    return this.database.withTransaction(async (connection) => {
      const [tabRows] = await connection.execute<ResourceRow[]>(
        `SELECT t.id FROM dashboard_tabs t JOIN dashboards d ON d.id = t.dashboard_id
         WHERE d.guid = ? AND t.guid = ? LIMIT 1 FOR UPDATE`,
        [dashboardGuid, tabGuid],
      );
      const tab = tabRows[0];
      if (!tab) return undefined;
      const resourceGuids = input.resourceGuids;
      let resourceIds: number[] = [];
      if (resourceGuids.length) {
        const [resourceRows] = await connection.execute<ResourceRow[]>(
          `SELECT id, guid FROM dashboard_resources
           WHERE dashboard_id = (SELECT id FROM dashboards WHERE guid = ?)
             AND resource_type = 'PROCEDURE' AND status = 'ACTIVE'
             AND guid IN (${resourceGuids.map(() => '?').join(',')})
           FOR UPDATE`,
          [dashboardGuid, ...resourceGuids],
        );
        if (resourceRows.length !== resourceGuids.length) return 'invalid-resources' as const;
        resourceIds = resourceRows.map((row) => Number(row.id));
      }

      await connection.execute('DELETE FROM dashboard_tab_resources WHERE tab_id = ?', [Number(tab.id)]);
      for (const resourceId of resourceIds) {
        await connection.execute('INSERT INTO dashboard_tab_resources (tab_id, resource_id, created_by) VALUES (?, ?, ?)', [Number(tab.id), resourceId, actor]);
      }

      const [rows] = await connection.execute<ResourceRow[]>(
        `${resourceSelect}
         JOIN dashboard_tab_resources tr ON tr.resource_id = r.id
         JOIN dashboard_tabs t ON t.id = tr.tab_id
         WHERE d.guid = ? AND t.id = ? AND r.resource_type = 'PROCEDURE'
         ORDER BY r.resource_name`,
        [dashboardGuid, Number(tab.id)],
      );
      return rows.map(toResource);
    });
  }
}
