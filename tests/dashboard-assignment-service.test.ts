import { describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';
import { DashboardAssignmentService } from '../src/Services/DashboardAssignmentService.js';

const company: CompanyContext = {
  id: 12,
  guid: '5e5e3d3f-4efb-42ca-9e13-0dfcfc317167',
  code: 'ACME',
};
const dashboardGuid = 'af08f507-6e45-48eb-9dbb-07e5632fa8bb';
const dashboardId = 29;

function resource(type: 'TABLE' | 'VIEW' | 'PROCEDURE', name: string, definition: Record<string, unknown>, status: 'ACTIVE' | 'INACTIVE' = 'ACTIVE') {
  return {
    id: 1,
    guid: '31d37234-c3c3-4f2e-ad8f-f873b58908ad',
    dashboardGuid,
    type,
    name,
    description: null,
    definition,
    status,
    version: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: null,
  };
}

function serviceWith(
  resources: ReturnType<typeof resource>[],
  existingObjects: Array<{ table_name: string; table_type: string }> = [],
  existingRoutines: Array<{ routine_name: string; routine_type: string }> = [],
  existingColumns: Array<{ table_name: string; column_name: string }> = [],
) {
  const catalog = {
    get: vi.fn().mockResolvedValue({ id: dashboardId, guid: dashboardGuid }),
    listDashboards: vi.fn().mockResolvedValue({ dashboards: [], total: 0 }),
    listResourcesForDashboard: vi.fn().mockResolvedValue(resources),
  };
  const executeDdl = vi.fn().mockResolvedValue(undefined);
  const companyDatabase = {
    queryRows: vi.fn(async (_company: CompanyContext, sql: string) => {
      if (sql.includes('information_schema.TABLES')) return existingObjects;
      if (sql.includes('information_schema.COLUMNS')) return existingColumns;
      return existingRoutines;
    }),
    executeDdl,
    executeProcedureDdl: vi.fn((company: CompanyContext, sql: string) => executeDdl(company, sql)),
    getProcedureParameters: vi.fn().mockResolvedValue([]),
    getProcedureDdl: vi.fn().mockResolvedValue('CREATE PROCEDURE `sp_dash_calls`() BEGIN SELECT 1; END'),
  };
  const procedureSource = {
    getProcedureParameters: vi.fn().mockResolvedValue([]),
    getProcedureDdl: vi.fn().mockResolvedValue('CREATE DEFINER=`source`@`%` PROCEDURE sp_dash_calls() BEGIN SELECT 1; END'),
  };
  return {
    service: new DashboardAssignmentService(catalog, companyDatabase, procedureSource),
    catalog,
    companyDatabase,
    procedureSource,
  };
}

describe('DashboardAssignmentService', () => {
  it('creates missing tables, views, and procedures without carrying over the source definer', async () => {
    const resources = [
      resource('TABLE', 'dashboard_calls', {
        ddl: 'CREATE TABLE `dashboard_calls` (`id` BIGINT NOT NULL, PRIMARY KEY (`id`))',
      }),
      resource('VIEW', 'vw_dashboard_calls', {
        sql: 'CREATE OR REPLACE VIEW `vw_dashboard_calls` AS SELECT id FROM dashboard_calls',
      }),
      resource('PROCEDURE', 'sp_dash_calls', {
        sql: 'BEGIN SELECT 1; END',
        parametersSchema: { schemaVersion: 1, parameters: [] },
      }),
    ];
    const { service, companyDatabase, procedureSource } = serviceWith(resources);

    await expect(service.assign(company, dashboardGuid)).resolves.toEqual({
      created: { table: 1, view: 1, procedure: 1 },
      updated: { table: 0, view: 0, procedure: 0 },
      skipped: { table: 0, view: 0, procedure: 0 },
      failures: [],
    });

    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(1, company, expect.stringMatching(/^CREATE TABLE IF NOT EXISTS `dashboard_calls`/));
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(2, company, 'CREATE VIEW `vw_dashboard_calls` AS SELECT id FROM dashboard_calls');
    expect(procedureSource.getProcedureDdl).not.toHaveBeenCalled();
    expect(companyDatabase.executeDdl).toHaveBeenLastCalledWith(company, 'CREATE PROCEDURE `sp_dash_calls`() BEGIN SELECT 1; END');
    expect(companyDatabase.executeProcedureDdl).toHaveBeenCalledWith(company, 'CREATE PROCEDURE `sp_dash_calls`() BEGIN SELECT 1; END');
  });

  it('creates procedures using their stored parameter contract and definition body', async () => {
    const { service, companyDatabase, procedureSource } = serviceWith([
      resource('PROCEDURE', 'sp_dash_calls', {
        sql: 'BEGIN SELECT p_scope_id; END',
        parametersSchema: {
          schemaVersion: 1,
          parameters: [{ name: 'p_scope_id', type: 'INTEGER', required: true }],
        },
      }),
    ]);

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      created: { procedure: 1 },
    });

    expect(companyDatabase.executeDdl).toHaveBeenCalledWith(company, 'CREATE PROCEDURE `sp_dash_calls`(IN `p_scope_id` BIGINT) BEGIN SELECT p_scope_id; END');
    expect(procedureSource.getProcedureDdl).not.toHaveBeenCalled();
  });

  it('uses the authorized scoped source definition when the dashboard resource still has the old signature', async () => {
    const { service, companyDatabase, procedureSource } = serviceWith(
      [
        resource('TABLE', 'teams_call_records', {
          ddl: 'CREATE TABLE `teams_call_records` (`id` BIGINT NOT NULL)',
        }),
        resource('PROCEDURE', 'sp_dash_calls', {
          sql: 'CREATE PROCEDURE sp_dash_calls(IN p_tenant VARCHAR(100), IN p_date_from DATETIME, IN p_date_to DATETIME) BEGIN SELECT c.id FROM teams_call_records c; END',
          parametersSchema: {
            schemaVersion: 1,
            parameters: [
              { name: 'p_tenant', type: 'STRING', required: true },
              { name: 'p_date_from', type: 'DATETIME', required: true },
              { name: 'p_date_to', type: 'DATETIME', required: true },
            ],
          },
        }),
      ],
      [],
      [{ routine_name: 'sp_dash_calls', routine_type: 'PROCEDURE' }],
    );
    vi.mocked(procedureSource.getProcedureParameters).mockResolvedValue([
      { name: 'p_tenant', type: 'varchar', mode: 'IN', ordinalPosition: 1 },
      { name: 'p_date_from', type: 'datetime', mode: 'IN', ordinalPosition: 2 },
      { name: 'p_date_to', type: 'datetime', mode: 'IN', ordinalPosition: 3 },
      { name: 'p_scope_id', type: 'bigint', mode: 'IN', ordinalPosition: 4 },
    ]);
    vi.mocked(procedureSource.getProcedureDdl).mockResolvedValue(
      'CREATE DEFINER=`source`@`%` PROCEDURE sp_dash_calls(IN p_tenant VARCHAR(100), IN p_date_from DATETIME, IN p_date_to DATETIME, IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.scope_id = p_scope_id; END',
    );
    vi.mocked(companyDatabase.getProcedureDdl).mockResolvedValue(
      'CREATE PROCEDURE sp_dash_calls(IN p_tenant VARCHAR(100), IN p_date_from DATETIME, IN p_date_to DATETIME) BEGIN SELECT c.id FROM teams_call_records c; END',
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      updated: { procedure: 1 },
      failures: [],
    });

    expect(procedureSource.getProcedureDdl).toHaveBeenCalledWith(expect.objectContaining({ code: 'k1ndt3ch' }), 'sp_dash_calls');
    expect(companyDatabase.executeProcedureDdl).toHaveBeenCalledWith(
      company,
      'CREATE PROCEDURE `sp_dash_calls`(IN p_tenant VARCHAR(100), IN p_date_from DATETIME, IN p_date_to DATETIME, IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.`data_scope_id` = p_scope_id; END',
    );
  });

  it('retries a view after creating another dashboard resource it depends on', async () => {
    const { service, companyDatabase } = serviceWith([
      resource('VIEW', 'vaac_wv_customer_friction', {
        sql: 'CREATE VIEW vaac_wv_customer_friction AS SELECT id FROM vaac_wv_time_to_human',
      }),
      resource(
        'VIEW',
        'vaac_wv_time_to_human',
        {
          sql: 'CREATE VIEW vaac_wv_time_to_human AS SELECT 1 AS id',
        },
        'INACTIVE',
      ),
    ]);
    let dependencyCreated = false;
    vi.mocked(companyDatabase.executeDdl).mockImplementation(async (_company, sql) => {
      if (sql.includes('vaac_wv_customer_friction') && !dependencyCreated) {
        throw Object.assign(new Error("Table 'elpollobd.vaac_wv_time_to_human' doesn't exist"), {
          code: 'ER_NO_SUCH_TABLE',
          errno: 1146,
          sqlMessage: "Table 'elpollobd.vaac_wv_time_to_human' doesn't exist",
        });
      }
      if (sql.includes('vaac_wv_time_to_human')) dependencyCreated = true;
    });

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      created: { view: 2 },
    });
    expect(companyDatabase.executeDdl).toHaveBeenCalledTimes(3);
    expect(companyDatabase.executeDdl.mock.calls[2]?.[1]).toContain('vaac_wv_customer_friction');
  });

  it('loads inactive dependencies that belong to the selected dashboard', async () => {
    const { service, catalog } = serviceWith([
      resource('VIEW', 'vaac_wv_customer_friction', {
        sql: 'CREATE VIEW vaac_wv_customer_friction AS SELECT id FROM vaac_wv_repeat_callers_24h',
      }),
      resource(
        'VIEW',
        'vaac_wv_repeat_callers_24h',
        {
          sql: 'CREATE VIEW vaac_wv_repeat_callers_24h AS SELECT 1 AS id',
        },
        'INACTIVE',
      ),
    ]);

    await service.assign(company, dashboardGuid);

    expect(catalog.listResourcesForDashboard).toHaveBeenCalledWith(expect.objectContaining({ code: 'k1ndt3ch' }), dashboardId);
  });

  it('rejects a view with a dependency absent from the selected dashboard before creating resources', async () => {
    const { service, companyDatabase } = serviceWith([
      resource('VIEW', 'vaac_vw_customer_friction', {
        sql: 'CREATE VIEW vaac_vw_customer_friction AS SELECT r.calls_24h FROM vaac_vw_repeat_callers_24h r',
      }),
      resource('VIEW', 'vaac_vw_time_to_human', {
        sql: 'CREATE VIEW vaac_vw_time_to_human AS SELECT 1 AS seconds',
      }),
    ]);

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      created: { view: 1 },
      failures: [
        {
          name: 'vaac_vw_customer_friction',
          message: expect.stringContaining('"vaac_vw_repeat_callers_24h"'),
        },
      ],
    });
    expect(companyDatabase.executeDdl).toHaveBeenCalledOnce();
  });

  it('returns the MySQL failure and resource name when tenant DDL cannot be installed', async () => {
    const { service, companyDatabase } = serviceWith([
      resource('TABLE', 'dashboard_calls', {
        ddl: 'CREATE TABLE `dashboard_calls` (`id` BIGINT NOT NULL)',
      }),
      resource('TABLE', 'dashboard_other_calls', {
        ddl: 'CREATE TABLE `dashboard_other_calls` (`id` BIGINT NOT NULL)',
      }),
    ]);
    vi.mocked(companyDatabase.executeDdl).mockImplementation(async (_company, sql) => {
      if (sql.includes('dashboard_calls`')) {
        throw Object.assign(new Error('CREATE command denied'), {
          code: 'ER_TABLEACCESS_DENIED_ERROR',
          sqlMessage: 'CREATE command denied to user',
        });
      }
    });

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      created: { table: 1 },
      failures: [
        {
          name: 'dashboard_calls',
          message: expect.stringContaining('MySQL (ER_TABLEACCESS_DENIED_ERROR): CREATE command denied to user'),
        },
      ],
    });
    expect(companyDatabase.executeDdl).toHaveBeenCalledTimes(2);
    expect(companyDatabase.executeDdl.mock.calls[1]?.[1]).toContain('dashboard_other_calls');
  });

  it('skips same-type existing objects without altering them', async () => {
    const resources = [
      resource('TABLE', 'dashboard_calls', {
        ddl: 'CREATE TABLE `dashboard_calls` (`id` BIGINT NOT NULL)',
      }),
      resource('PROCEDURE', 'sp_dash_calls', {
        sql: 'CREATE PROCEDURE sp_dash_calls() BEGIN SELECT 1; END',
      }),
    ];
    const { service, companyDatabase, procedureSource } = serviceWith(
      resources,
      [{ table_name: 'dashboard_calls', table_type: 'BASE TABLE' }],
      [{ routine_name: 'sp_dash_calls', routine_type: 'PROCEDURE' }],
      [{ table_name: 'dashboard_calls', column_name: 'id' }],
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toEqual({
      created: { table: 0, view: 0, procedure: 0 },
      updated: { table: 0, view: 0, procedure: 0 },
      skipped: { table: 1, view: 0, procedure: 1 },
      failures: [],
    });
    expect(companyDatabase.executeDdl).not.toHaveBeenCalled();
    expect(procedureSource.getProcedureDdl).not.toHaveBeenCalled();
  });

  it('adds only missing columns to an existing dashboard table', async () => {
    const { service, companyDatabase } = serviceWith(
      [
        resource('TABLE', 'dashboard_calls', {
          ddl: 'CREATE TABLE `dashboard_calls` (`id` BIGINT NOT NULL, `caller_name` VARCHAR(200) NULL, `duration_seconds` INT NOT NULL DEFAULT 0)',
        }),
      ],
      [{ table_name: 'dashboard_calls', table_type: 'BASE TABLE' }],
      [],
      [{ table_name: 'dashboard_calls', column_name: 'id' }],
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      updated: { table: 1 },
      failures: [],
    });

    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(1, company, 'ALTER TABLE `dashboard_calls` ADD COLUMN `caller_name` VARCHAR(200) NULL');
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      2,
      company,
      'ALTER TABLE `dashboard_calls` ADD COLUMN `duration_seconds` INT NOT NULL DEFAULT 0',
    );
  });

  it('adds the canonical scope column and updates procedures that reference scope_id', async () => {
    const { service, companyDatabase, procedureSource } = serviceWith(
      [
        resource('TABLE', 'teams_call_records', {
          ddl: 'CREATE TABLE `teams_call_records` (`id` BIGINT NOT NULL)',
        }),
        resource('PROCEDURE', 'sp_dash_calls', {
          sql: 'CREATE PROCEDURE sp_dash_calls(IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.scope_id = p_scope_id; END',
        }),
      ],
      [],
      [{ routine_name: 'sp_dash_calls', routine_type: 'PROCEDURE' }],
    );
    vi.mocked(companyDatabase.getProcedureDdl).mockResolvedValue(
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.scope_id = p_scope_id; END',
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toEqual({
      created: { table: 1, view: 0, procedure: 0 },
      updated: { table: 0, view: 0, procedure: 1 },
      skipped: { table: 0, view: 0, procedure: 0 },
      failures: [],
    });
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(1, company, 'DROP PROCEDURE `sp_dash_calls`');
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      2,
      company,
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.`data_scope_id` = p_scope_id; END',
    );
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      3,
      company,
      'CREATE TABLE IF NOT EXISTS `teams_call_records` (`id` BIGINT NOT NULL, `data_scope_id` BIGINT UNSIGNED NULL DEFAULT NULL)',
    );
    expect(companyDatabase.getProcedureDdl).toHaveBeenCalledWith(company, 'sp_dash_calls');
    expect(procedureSource.getProcedureDdl).not.toHaveBeenCalled();
  });

  it('adapts an unqualified scope_id when the procedure references one dashboard table', async () => {
    const sourceDdl = 'CREATE PROCEDURE sp_dash_calls(IN p_scope_id BIGINT) BEGIN SELECT id FROM teams_call_records WHERE scope_id = p_scope_id; END';
    const { service, companyDatabase } = serviceWith(
      [
        resource('TABLE', 'teams_call_records', {
          ddl: 'CREATE TABLE `teams_call_records` (`id` BIGINT NOT NULL)',
        }),
        resource('PROCEDURE', 'sp_dash_calls', { sql: sourceDdl }),
      ],
      [
        { table_name: 'teams_call_records', table_type: 'BASE TABLE' },
        { table_name: 'sp_dash_calls', table_type: 'PROCEDURE' },
      ],
      [{ routine_name: 'sp_dash_calls', routine_type: 'PROCEDURE' }],
      [{ table_name: 'teams_call_records', column_name: 'id' }],
    );
    vi.mocked(companyDatabase.getProcedureDdl).mockResolvedValue(
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN SELECT id FROM teams_call_records WHERE scope_id = p_scope_id; END',
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      updated: { table: 1, procedure: 1 },
      failures: [],
    });

    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      1,
      company,
      'ALTER TABLE `teams_call_records` ADD COLUMN `data_scope_id` BIGINT UNSIGNED NULL DEFAULT NULL',
    );
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      3,
      company,
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN SELECT id FROM teams_call_records WHERE `teams_call_records`.`data_scope_id` = p_scope_id; END',
    );
  });

  it('adapts unqualified scope_id references in separate single-table query branches', async () => {
    const sourceDdl =
      'CREATE PROCEDURE sp_dash_calls(IN p_scope_id BIGINT) BEGIN WITH calls AS (SELECT id FROM teams_call_records WHERE scope_id = p_scope_id UNION ALL SELECT id FROM pstn_calls WHERE scope_id = p_scope_id) SELECT id FROM calls; END';
    const { service, companyDatabase } = serviceWith(
      [
        resource('TABLE', 'teams_call_records', {
          ddl: 'CREATE TABLE `teams_call_records` (`id` BIGINT NOT NULL)',
        }),
        resource('TABLE', 'pstn_calls', {
          ddl: 'CREATE TABLE `pstn_calls` (`id` BIGINT NOT NULL)',
        }),
        resource('PROCEDURE', 'sp_dash_calls', { sql: sourceDdl }),
      ],
      [
        { table_name: 'teams_call_records', table_type: 'BASE TABLE' },
        { table_name: 'pstn_calls', table_type: 'BASE TABLE' },
        { table_name: 'sp_dash_calls', table_type: 'PROCEDURE' },
      ],
      [{ routine_name: 'sp_dash_calls', routine_type: 'PROCEDURE' }],
      [
        { table_name: 'teams_call_records', column_name: 'id' },
        { table_name: 'pstn_calls', column_name: 'id' },
      ],
    );
    vi.mocked(companyDatabase.getProcedureDdl).mockResolvedValue(
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN WITH calls AS (SELECT id FROM teams_call_records WHERE scope_id = p_scope_id UNION ALL SELECT id FROM pstn_calls WHERE scope_id = p_scope_id) SELECT id FROM calls; END',
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      updated: { table: 2, procedure: 1 },
      failures: [],
    });

    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      4,
      company,
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN WITH calls AS (SELECT id FROM teams_call_records WHERE `teams_call_records`.`data_scope_id` = p_scope_id UNION ALL SELECT id FROM pstn_calls WHERE `pstn_calls`.`data_scope_id` = p_scope_id) SELECT id FROM calls; END',
    );
  });

  it('normalizes hourly grouping for the selected bucket expression', async () => {
    const sourceDdl =
      'CREATE PROCEDURE sp_dash_calls() BEGIN SELECT CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED) AS call_hour, COUNT(*) AS total FROM calls GROUP BY FLOOR(UNIX_TIMESTAMP(call_time) / 3600); END';
    const { service, companyDatabase } = serviceWith(
      [resource('PROCEDURE', 'sp_dash_calls', { sql: sourceDdl })],
      [],
      [{ routine_name: 'sp_dash_calls', routine_type: 'PROCEDURE' }],
    );
    vi.mocked(companyDatabase.getProcedureDdl).mockResolvedValue(sourceDdl);

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      updated: { procedure: 1 },
      failures: [],
    });

    expect(companyDatabase.executeDdl).toHaveBeenLastCalledWith(
      company,
      'CREATE PROCEDURE `sp_dash_calls`() BEGIN SELECT CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED) AS call_hour, COUNT(*) AS total FROM calls GROUP BY CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED); END',
    );
  });

  it('adds data_scope_id to an existing table before correcting the deployed procedure', async () => {
    const { service, companyDatabase } = serviceWith(
      [
        resource('TABLE', 'teams_call_records', {
          ddl: 'CREATE TABLE `teams_call_records` (`id` BIGINT NOT NULL)',
        }),
        resource('PROCEDURE', 'sp_dash_calls', {
          sql: 'CREATE PROCEDURE sp_dash_calls(IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.scope_id = p_scope_id; END',
        }),
      ],
      [
        { table_name: 'teams_call_records', table_type: 'BASE TABLE' },
        { table_name: 'sp_dash_calls', table_type: 'PROCEDURE' },
      ],
      [{ routine_name: 'sp_dash_calls', routine_type: 'PROCEDURE' }],
      [{ table_name: 'teams_call_records', column_name: 'id' }],
    );
    vi.mocked(companyDatabase.getProcedureDdl).mockResolvedValue(
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.scope_id = p_scope_id; END',
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toEqual({
      created: { table: 0, view: 0, procedure: 0 },
      updated: { table: 1, view: 0, procedure: 1 },
      skipped: { table: 0, view: 0, procedure: 0 },
      failures: [],
    });

    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      1,
      company,
      'ALTER TABLE `teams_call_records` ADD COLUMN `data_scope_id` BIGINT UNSIGNED NULL DEFAULT NULL',
    );
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(2, company, 'DROP PROCEDURE `sp_dash_calls`');
    expect(companyDatabase.executeDdl).toHaveBeenNthCalledWith(
      3,
      company,
      'CREATE PROCEDURE `sp_dash_calls`(IN p_scope_id BIGINT) BEGIN SELECT c.id FROM teams_call_records c WHERE c.`data_scope_id` = p_scope_id; END',
    );
  });

  it('creates tables stored in the legacy structured format', async () => {
    const { service, companyDatabase } = serviceWith([
      resource('TABLE', 'dashboard_calls', {
        fields: [
          { name: 'id', columnType: 'BIGINT UNSIGNED', nullable: false, primaryKey: true },
          { name: 'label', columnType: 'VARCHAR(100)', defaultValue: "today's calls" },
        ],
        indexes: [{ name: 'idx_label', columns: ['label'], unique: false }],
      }),
    ]);

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      created: { table: 1 },
    });
    expect(companyDatabase.executeDdl).toHaveBeenCalledWith(company, expect.stringContaining("DEFAULT 'today''s calls'"));
    expect(companyDatabase.executeDdl).toHaveBeenCalledWith(company, expect.stringContaining('KEY `idx_label` (`label`)'));
  });

  it('reports an object type conflict without replacing the existing object', async () => {
    const { service, companyDatabase } = serviceWith(
      [resource('VIEW', 'vw_dashboard_calls', { sql: 'CREATE VIEW vw_dashboard_calls AS SELECT 1' })],
      [{ table_name: 'vw_dashboard_calls', table_type: 'BASE TABLE' }],
    );

    await expect(service.assign(company, dashboardGuid)).resolves.toMatchObject({
      failures: [
        {
          name: 'vw_dashboard_calls',
          message: expect.stringContaining('ya existe en la empresa como TABLE'),
        },
      ],
    });
    expect(companyDatabase.executeDdl).not.toHaveBeenCalled();
  });

  it('rejects attempts to use the central catalog as the target company database', async () => {
    const { service, catalog } = serviceWith([]);

    await expect(service.assign({ ...company, code: 'k1ndt3ch' }, dashboardGuid)).rejects.toMatchObject({
      code: 'DASHBOARD_ASSIGNMENT_TARGET_INVALID',
    });
    expect(catalog.get).not.toHaveBeenCalled();
  });

  it('copies resources by the selected dashboard id without synchronizing unrelated procedure catalog entries', async () => {
    const resources = [
      resource('TABLE', 'dashboard_calls', {
        ddl: 'CREATE TABLE `dashboard_calls` (`id` BIGINT NOT NULL)',
      }),
    ];
    const catalog = {
      get: vi.fn().mockResolvedValue({ id: dashboardId, guid: dashboardGuid }),
      listDashboards: vi.fn(),
      listResourcesForDashboard: vi.fn().mockResolvedValue(resources),
    };
    const companyDatabase = {
      queryRows: vi.fn(async () => []),
      executeDdl: vi.fn().mockResolvedValue(undefined),
      executeProcedureDdl: vi.fn().mockResolvedValue(undefined),
      getProcedureParameters: vi.fn(),
      getProcedureDdl: vi.fn(),
    };
    const procedureSource = {
      getProcedureParameters: vi.fn(),
      getProcedureDdl: vi.fn(),
    };
    const service = new DashboardAssignmentService(catalog, companyDatabase, procedureSource);

    await service.assign(company, dashboardGuid);

    expect(catalog.listResourcesForDashboard).toHaveBeenCalledWith(expect.objectContaining({ code: 'k1ndt3ch' }), dashboardId);
  });

  it('copies resources from every active dashboard during company provisioning', async () => {
    const catalog = {
      get: vi.fn(),
      listDashboards: vi.fn().mockResolvedValue({
        dashboards: [
          { id: dashboardId, guid: dashboardGuid, status: 'ACTIVE' },
          { id: 30, guid: 'b6f9c800-0b4a-4c8f-b924-31443e5da510', status: 'INACTIVE' },
        ],
        total: 2,
      }),
      listResourcesForDashboard: vi.fn().mockResolvedValue([
        resource('TABLE', 'dashboard_calls', {
          ddl: 'CREATE TABLE `dashboard_calls` (`id` BIGINT NOT NULL)',
        }),
      ]),
    };
    const companyDatabase = {
      queryRows: vi.fn(async (_company: CompanyContext, sql: string) => (sql.includes('information_schema.TABLES') ? [] : [])),
      executeDdl: vi.fn().mockResolvedValue(undefined),
      executeProcedureDdl: vi.fn().mockResolvedValue(undefined),
    };
    const procedureSource = { getProcedureParameters: vi.fn(), getProcedureDdl: vi.fn() };
    const service = new DashboardAssignmentService(catalog, companyDatabase, procedureSource);

    await expect(service.assignAll(company)).resolves.toEqual({
      created: { table: 1, view: 0, procedure: 0 },
      updated: { table: 0, view: 0, procedure: 0 },
      skipped: { table: 0, view: 0, procedure: 0 },
      failures: [],
    });

    expect(catalog.listDashboards).toHaveBeenCalledWith(1, 100);
    expect(catalog.listResourcesForDashboard).toHaveBeenCalledOnce();
    expect(catalog.listResourcesForDashboard).toHaveBeenCalledWith(expect.objectContaining({ code: 'k1ndt3ch' }), dashboardId);
  });
});
