import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/Errors/AppError.js';
import type { CompanyContext } from '../src/Models/Common.js';
import type { DashboardMetadataRepository } from '../src/Repositories/DashboardMetadataRepository.js';
import type { DashboardPanelExecutionRepository } from '../src/Repositories/Dashboards/DashboardPanelExecutionRepository.js';
import { DashboardPanelExecutionService } from '../src/Services/DashboardPanelExecutionService.js';

const company: CompanyContext = { id: 7, guid: 'e23c9c24-39ba-48cf-9f22-4fc6a52ff3dd', code: 'DEV' };
const dashboardGuid = '94e4562a-0f47-420f-963d-f137fa7b8858';
const tabGuid = '117a615c-e7f0-4c6a-9bcb-6d89239fa7cb';
const panelGuid = 'a52c3b4e-bb4f-4da9-8d56-91508d8ac9fd';
const userGuid = '7614a76c-c822-4c91-ad4b-5ed0a931ea8e';

function config(overrides: Record<string, unknown> = {}) {
  return {
    panelGuid,
    panelType: 'NUMBER',
    status: 'ACTIVE',
    isVisible: 1,
    dashboardStatus: 'ACTIVE',
    tabStatus: 'ACTIVE',
    dashboardProcedureGuid: '379cdbb6-251a-4a2d-b6d2-8e648943693a',
    procedureName: 'sp_dash_AVG_Calls_Duration',
    procedureStatus: 'ACTIVE',
    procedureSecurityType: 'INVOKER',
    parametersSchema: { schemaVersion: 1, parameters: [] },
    resultSchema: { schemaVersion: 1, columns: [{ name: 'total_calls', type: 'INTEGER' }] },
    procedureParams: { schemaVersion: 1, parameters: [] },
    panelTimeoutSeconds: 30,
    procedureTimeoutSeconds: 20,
    ...overrides,
  };
}

function createService(
  configOverrides: Record<string, unknown> = {},
  resultRows: unknown[] = [{ total_calls: 42n }],
  columns: Array<{ name: string; type: 'STRING' | 'NUMBER' | 'INTEGER' | 'DATE' | 'DATETIME' }> = [{ name: 'total_calls', type: 'INTEGER' }],
  actualProcedureParameters: Array<{
    name: string;
    type: 'STRING' | 'NUMBER' | 'INTEGER' | 'BOOLEAN' | 'DATE' | 'DATETIME';
    mode: 'IN' | 'OUT' | 'INOUT';
    ordinalPosition: number;
  }> = [],
) {
  const repository = {
    getConfig: vi.fn().mockResolvedValue(config(configOverrides)),
    assertDataScopeAuthorized: vi.fn().mockResolvedValue(undefined),
    execute: vi.fn().mockResolvedValue({ resultSets: [resultRows], columns }),
  } as unknown as DashboardPanelExecutionRepository;
  const metadataRepository = {
    inspectProcedure: vi.fn().mockResolvedValue(actualProcedureParameters.length > 0 ? { executable: true, parameters: actualProcedureParameters } : undefined),
  } as unknown as DashboardMetadataRepository;
  return { service: new DashboardPanelExecutionService(repository, metadataRepository), repository, metadataRepository };
}

describe('Dashboard Panel execution', () => {
  it('executes a parameter-free procedure and normalizes results', async () => {
    const { service, repository } = createService();
    const result = await service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid);

    expect(repository.execute).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration', [], 20);
    expect(result.procedureName).toBe('sp_dash_AVG_Calls_Duration');
    expect(result.rows).toEqual([{ total_calls: 42 }]);
    expect(result.columns).toEqual([{ name: 'total_calls', type: 'INTEGER' }]);
  });

  it('uses current result metadata instead of blocking on the stored result schema', async () => {
    const { service } = createService(
      {
        resultSchema: { oldOrInvalid: true },
      },
      [{ total_calls: '42.5', label: 'today' }],
      [
        { name: 'label', type: 'STRING' },
        { name: 'total_calls', type: 'NUMBER' },
      ],
    );

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).resolves.toMatchObject({
      columns: [
        { name: 'label', type: 'STRING' },
        { name: 'total_calls', type: 'NUMBER' },
      ],
      rows: [{ total_calls: '42.5', label: 'today' }],
    });
  });

  it('returns current result columns when a procedure has no rows', async () => {
    const { service } = createService({ resultSchema: { stale: true } }, [], [{ name: 'new_metric', type: 'NUMBER' }]);

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).resolves.toMatchObject({
      columns: [{ name: 'new_metric', type: 'NUMBER' }],
      rows: [],
      rowCount: 0,
    });
  });

  it('rejects filters not mapped by the Panel and does not execute the procedure', async () => {
    const { service, repository } = createService();

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, { serviceId: 'svc-1' }, userGuid)).rejects.toMatchObject({
      code: 'DASHBOARD_PANEL_FILTER_UNKNOWN',
      statusCode: 400,
    });
    expect(repository.execute).not.toHaveBeenCalled();
  });

  it('rejects missing required mapped values and inactive resources', async () => {
    const { repository } = createService();
    const inactive = createService({ status: 'INACTIVE' });
    await expect(inactive.service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).rejects.toMatchObject({
      code: 'DASHBOARD_PANEL_NOT_FOUND',
    });
    expect(repository.execute).not.toHaveBeenCalled();
  });

  it('executes parameter-free DEFINER procedures', async () => {
    const { service, repository } = createService({ procedureSecurityType: 'DEFINER' });
    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).resolves.toMatchObject({ rows: [{ total_calls: 42 }] });
    expect(repository.execute).toHaveBeenCalledOnce();
  });

  it('executes Panel procedure parameters using the authorized mapping', async () => {
    const parameterized = createService({
      parametersSchema: {
        schemaVersion: 1,
        parameters: [{ name: 'p_id', type: 'INTEGER', required: true }],
      },
      procedureParams: {
        schemaVersion: 1,
        parameters: [{ name: 'p_id', type: 'INTEGER', source: 'STATIC', value: 1, required: true }],
      },
    });

    await expect(parameterized.service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).resolves.toMatchObject({
      rows: [{ total_calls: 42 }],
    });
    expect(parameterized.repository.execute).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration', [1], 20);
  });

  it('authorizes and appends a requested scope when the procedure contract supports it', async () => {
    const { service, repository } = createService({
      parametersSchema: {
        schemaVersion: 1,
        parameters: [{ name: 'p_scope_id', type: 'INTEGER', required: false }],
      },
    });
    await service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, panelGuid, '42');

    expect(repository.assertDataScopeAuthorized).toHaveBeenCalledWith(company, '42', userGuid);
    expect(repository.execute).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration', ['42'], 20);
  });

  it('appends p_scope_id after the configured dashboard parameters', async () => {
    const { service, repository } = createService({
      parametersSchema: {
        schemaVersion: 1,
        parameters: [
          { name: 'p_tenant', type: 'STRING', required: true },
          { name: 'p_date_from', type: 'DATETIME', required: true },
          { name: 'p_date_to', type: 'DATETIME', required: true },
          { name: 'p_scope_id', type: 'INTEGER', required: false },
        ],
      },
      procedureParams: {
        schemaVersion: 1,
        parameters: [
          { name: 'p_tenant', type: 'STRING', source: 'STATIC', value: 'All', required: true },
          { name: 'p_date_from', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateFrom', required: true },
          { name: 'p_date_to', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateTo', required: true },
        ],
      },
    });

    await service.execute(
      company,
      dashboardGuid,
      tabGuid,
      panelGuid,
      { dateFrom: '2026-11-01 00:00:00', dateTo: '2026-11-30 23:59:59' },
      userGuid,
      panelGuid,
      42,
    );

    expect(repository.execute).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration', ['All', '2026-11-01 00:00:00', '2026-11-30 23:59:59', 42], 20);
  });

  it('passes null for a migrated procedure and preserves legacy three-argument procedures without a scope', async () => {
    const migrated = createService({
      parametersSchema: {
        schemaVersion: 1,
        parameters: [{ name: 'p_scope_id', type: 'INTEGER', required: false }],
      },
    });
    const legacy = createService();

    await migrated.service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, panelGuid, null);
    await legacy.service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, panelGuid, null);

    expect(migrated.repository.execute).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration', [null], 20);
    expect(legacy.repository.execute).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration', [], 20);
  });

  it('rejects a selected scope when a stale catalog scope is absent from the deployed procedure', async () => {
    const { service, repository } = createService(
      {
        parametersSchema: {
          schemaVersion: 1,
          parameters: [
            { name: 'p_tenant', type: 'STRING', required: true },
            { name: 'p_scope_id', type: 'INTEGER', required: false },
          ],
        },
        procedureParams: {
          schemaVersion: 1,
          parameters: [
            { name: 'p_tenant', type: 'STRING', source: 'STATIC', value: 'All', required: true },
          ],
        },
      },
      [{ total_calls: 42n }],
      [{ name: 'total_calls', type: 'INTEGER' }],
      [{ name: 'p_tenant', type: 'STRING', mode: 'IN', ordinalPosition: 1 }],
    );

    await expect(
      service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, panelGuid, 42),
    ).rejects.toMatchObject({
      code: 'COMPANY_DASHBOARD_PROCEDURE_SCOPE_PARAMETER_REQUIRED',
      statusCode: 503,
      message: expect.stringContaining('no coincide con su firma real'),
    });
    expect(repository.assertDataScopeAuthorized).not.toHaveBeenCalled();
    expect(repository.execute).not.toHaveBeenCalled();
  });

  it('does not execute a panel when the user is not authorized for its data scope', async () => {
    const { service, repository } = createService({
      parametersSchema: {
        schemaVersion: 1,
        parameters: [{ name: 'p_scope_id', type: 'INTEGER', required: false }],
      },
    });
    vi.mocked(repository.assertDataScopeAuthorized).mockRejectedValue(
      Object.assign(new Error('Forbidden'), {
        code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
        statusCode: 403,
      }),
    );

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, panelGuid, 42)).rejects.toMatchObject({
      code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
      statusCode: 403,
    });
    expect(repository.execute).not.toHaveBeenCalled();
  });

  it('requires the scope parameter migration when a reseller is selected for a legacy procedure', async () => {
    const { service, repository } = createService();

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, panelGuid, 42)).rejects.toMatchObject({
      code: 'COMPANY_DASHBOARD_PROCEDURE_SCOPE_PARAMETER_REQUIRED',
      statusCode: 503,
      message: expect.stringContaining('no coincide con su firma real'),
      context: {
        companyCode: company.code,
        procedureName: 'sp_dash_AVG_Calls_Duration',
        requiredParameter: 'p_scope_id',
        catalogParameterCount: 0,
        actualParameterNames: [],
      },
    });
    expect(repository.execute).not.toHaveBeenCalled();
  });

  it('executes with the deployed scope parameter when the catalog contract is stale', async () => {
    const { service, repository, metadataRepository } = createService(
      {
        parametersSchema: {
          schemaVersion: 1,
          parameters: [
            { name: 'p_tenant', type: 'STRING', required: true },
            { name: 'p_date_from', type: 'DATETIME', required: true },
            { name: 'p_date_to', type: 'DATETIME', required: true },
          ],
        },
        procedureParams: {
          schemaVersion: 1,
          parameters: [
            { name: 'p_tenant', type: 'STRING', source: 'STATIC', value: 'All', required: true },
            { name: 'p_date_from', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateFrom', required: true },
            { name: 'p_date_to', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateTo', required: true },
          ],
        },
      },
      [{ total_calls: 42n }],
      [{ name: 'total_calls', type: 'INTEGER' }],
      [
        { name: 'p_tenant', type: 'STRING', mode: 'IN', ordinalPosition: 1 },
        { name: 'p_date_from', type: 'DATETIME', mode: 'IN', ordinalPosition: 2 },
        { name: 'p_date_to', type: 'DATETIME', mode: 'IN', ordinalPosition: 3 },
        { name: 'p_scope_id', type: 'INTEGER', mode: 'IN', ordinalPosition: 4 },
      ],
    );

    await service.execute(
      company,
      dashboardGuid,
      tabGuid,
      panelGuid,
      { dateFrom: '2026-12-06 14:04:58', dateTo: '2026-12-07 14:04:58' },
      userGuid,
      'Llamadas en Teams',
      '7',
    );

    expect(metadataRepository.inspectProcedure).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration');
    expect(repository.assertDataScopeAuthorized).toHaveBeenCalledWith(company, '7', userGuid);
    expect(repository.execute).toHaveBeenCalledWith(company, 'sp_dash_AVG_Calls_Duration', ['All', '2026-12-06 14:04:58', '2026-12-07 14:04:58', '7'], 20);
  });

  it('preserves database error metadata for safe server-side diagnostics', async () => {
    const databaseError = Object.assign(new Error("Unknown column 'duration_seconds' in 'field list'"), {
      code: 'ER_BAD_FIELD_ERROR',
      errno: 1054,
      sqlState: '42S22',
      sqlMessage: "Unknown column 'duration_seconds' in 'field list'",
      databaseName: 'pozolito',
    });
    const { service, repository } = createService();
    vi.mocked(repository.execute).mockRejectedValue(databaseError);

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).rejects.toMatchObject({
      code: 'COMPANY_DASHBOARD_RESOURCE_SCHEMA_MISMATCH',
      cause: databaseError,
      message: expect.stringContaining('falta la columna duration_seconds'),
      context: {
        databaseError: {
          missingColumn: 'duration_seconds',
        },
      },
    });
  });

  it('preserves actionable errors already translated by the company database repository', async () => {
    const { service, repository } = createService();
    vi.mocked(repository.execute).mockRejectedValue(
      new AppError('El usuario de la base de datos de la empresa no tiene permiso para ejecutar el procedimiento.', {
        code: 'COMPANY_DASHBOARD_PROCEDURE_ACCESS_DENIED',
        statusCode: 403,
      }),
    );

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).rejects.toMatchObject({
      code: 'COMPANY_DASHBOARD_PROCEDURE_ACCESS_DENIED',
      statusCode: 403,
      message: expect.stringContaining('no tiene permiso'),
    });
  });

  it('identifies when the tenant database account lacks procedure object permissions', async () => {
    const { service, repository } = createService();
    vi.mocked(repository.execute).mockRejectedValue(
      Object.assign(new Error('SELECT command denied'), {
        code: 'ER_TABLEACCESS_DENIED_ERROR',
        errno: 1142,
        sqlState: '42000',
        databaseName: 'kor99',
      }),
    );

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).rejects.toMatchObject({
      code: 'COMPANY_DASHBOARD_PROCEDURE_ACCESS_DENIED',
      statusCode: 502,
      message: expect.stringContaining('kor99'),
      context: {
        databaseError: {
          code: 'ER_TABLEACCESS_DENIED_ERROR',
          number: 1142,
          sqlState: '42000',
        },
      },
    });
  });

  it('identifies missing tenant resources instead of returning a generic procedure error', async () => {
    const { service, repository } = createService();
    vi.mocked(repository.execute).mockRejectedValue(
      Object.assign(new Error("Table 'kor99.dashboard_calls' doesn't exist"), {
        code: 'ER_NO_SUCH_TABLE',
        errno: 1146,
        sqlState: '42S02',
        sqlMessage: "Table 'kor99.dashboard_calls' doesn't exist",
        databaseName: 'kor99',
      }),
    );

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid)).rejects.toMatchObject({
      code: 'COMPANY_DASHBOARD_RESOURCE_MISSING',
      message: expect.stringContaining('Restaura o aprovisiona ese objeto'),
      context: {
        databaseError: {
          code: 'ER_NO_SUCH_TABLE',
          missingTable: 'kor99.dashboard_calls',
        },
      },
    });
  });

  it('reports the stored procedure signature mismatch with the database and sent argument names', async () => {
    const databaseError = Object.assign(new Error('Incorrect number of arguments for PROCEDURE'), {
      code: 'ER_SP_WRONG_NO_OF_ARGS',
      errno: 1318,
      sqlState: '42000',
      databaseName: 'pozolito',
    });
    const { service, repository } = createService({
      parametersSchema: {
        schemaVersion: 1,
        parameters: [{ name: 'p_tenant', type: 'STRING', required: false }],
      },
      procedureParams: {
        schemaVersion: 1,
        parameters: [{ name: 'p_tenant', type: 'STRING', source: 'STATIC', value: '*', required: false }],
      },
    });
    vi.mocked(repository.execute).mockRejectedValue(databaseError);

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, 'Teams Summary')).rejects.toMatchObject({
      code: 'DASHBOARD_PANEL_PROCEDURE_ARGUMENT_COUNT_MISMATCH',
      statusCode: 503,
      message: expect.stringContaining('pozolito'),
      context: {
        companyCode: company.code,
        panelName: 'Teams Summary',
        procedureName: 'sp_dash_AVG_Calls_Duration',
        database: 'pozolito',
        expectedArgumentCount: 1,
        expectedArgumentNames: ['p_tenant'],
        databaseError: {
          code: 'ER_SP_WRONG_NO_OF_ARGS',
          number: 1318,
          sqlState: '42000',
        },
      },
    });
  });

  it('includes panel and procedure context in execution failures', async () => {
    const databaseError = Object.assign(new Error('Missing table'), {
      code: 'ER_NO_SUCH_TABLE',
      databaseName: 'pozolito',
      databaseUser: 'pozolito_api',
    });
    const { service, repository } = createService();
    vi.mocked(repository.execute).mockRejectedValue(databaseError);

    await expect(service.execute(company, dashboardGuid, tabGuid, panelGuid, {}, userGuid, 'Teams Calls')).rejects.toMatchObject({
      code: 'COMPANY_DASHBOARD_RESOURCE_MISSING',
      context: {
        panelName: 'Teams Calls',
        panelGuid,
        procedureName: 'sp_dash_AVG_Calls_Duration',
        database: 'pozolito',
        databaseUser: 'pozolito_api',
        parameters: [],
      },
    });
  });

  it('redacts sensitive values from failed execution diagnostics', async () => {
    const { service, repository } = createService({
      parametersSchema: {
        schemaVersion: 1,
        parameters: [
          { name: 'p_email', type: 'STRING', required: true },
          { name: 'p_status', type: 'STRING', required: true },
          { name: 'p_userGuid', type: 'STRING', required: true },
        ],
      },
      procedureParams: {
        schemaVersion: 1,
        parameters: [
          { name: 'p_email', type: 'STRING', source: 'DASHBOARD_FILTER', filter: 'email', required: true },
          { name: 'p_status', type: 'STRING', source: 'DASHBOARD_FILTER', filter: 'status', required: true },
          { name: 'p_userGuid', type: 'STRING', source: 'SYSTEM', systemKey: 'userGuid', required: true },
        ],
      },
    });
    vi.mocked(repository.execute).mockRejectedValue(
      Object.assign(new Error('Stored procedure failed'), {
        databaseName: 'pozolito',
        databaseUser: 'pozolito_api',
      }),
    );

    await expect(
      service.execute(company, dashboardGuid, tabGuid, panelGuid, { email: 'person@example.com', status: 'active' }, userGuid),
    ).rejects.toMatchObject({
      context: {
        database: 'pozolito',
        databaseUser: 'pozolito_api',
        procedureName: 'sp_dash_AVG_Calls_Duration',
        parameters: [
          { name: 'p_email', type: 'STRING', value: '[REDACTED]' },
          { name: 'p_status', type: 'STRING', value: 'active' },
          { name: 'p_userGuid', type: 'STRING', value: '[REDACTED]' },
        ],
      },
    });
  });
});
