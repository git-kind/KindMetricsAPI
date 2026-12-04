import { describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';
import { createDashboardPanelSchema, updateDashboardPanelSchema } from '../src/Models/Dashboards/DashboardPanelDto.js';
import type { DashboardPanelsRepository } from '../src/Repositories/Dashboards/DashboardPanelsRepository.js';
import type { DashboardProcedureRepository } from '../src/Repositories/DashboardProcedures/DashboardProcedureRepository.js';
import { DashboardPanelsService } from '../src/Services/DashboardPanelsService.js';

vi.mock('../src/Repositories/StoredProcedures/ActorRepository.js', () => ({
  actorId: vi.fn().mockResolvedValue(11),
}));

const company: CompanyContext = { id: 7, guid: 'e23c9c24-39ba-48cf-9f22-4fc6a52ff3dd', code: 'DEV' };
const dashboardGuid = '94e4562a-0f47-420f-963d-f137fa7b8858';
const tabGuid = '117a615c-e7f0-4c6a-9bcb-6d89239fa7cb';
const panelGuid = 'a52c3b4e-bb4f-4da9-8d56-91508d8ac9fd';
const procedureGuid = '379cdbb6-251a-4a2d-b6d2-8e648943693a';

const procedure = {
  status: 'ACTIVE',
  parametersSchema: { schemaVersion: 1, parameters: [] },
};
const parameterMapping = {
  schemaVersion: 1,
  parameters: [],
};
const visualizationConfig = { schemaVersion: 1 as const, properties: { valueField: 'total_calls' } };

describe('Dashboard Panel Service', () => {
  it('reports the half-row position migration when a saved layout position is rounded', async () => {
    const panelsRepository = {
      saveLayout: vi.fn().mockResolvedValue([{ guid: panelGuid, gridY: 2, gridH: 2, minH: 2 }]),
    } as unknown as DashboardPanelsRepository;
    const proceduresRepository = {} as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);
    const layout = [{ guid: panelGuid, gridX: 0, gridY: 1.5, gridW: 6, gridH: 2, minH: 2, expectedVersion: 1 }];

    await expect(service.saveLayout(company, dashboardGuid, tabGuid, layout, 'user-guid')).rejects.toMatchObject({
      code: 'DASHBOARD_PANEL_LAYOUT_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });

  it('reports the half-row position migration when a move is rounded by the database', async () => {
    const panelsRepository = {
      move: vi.fn().mockResolvedValue({ guid: panelGuid, gridY: 2 }),
    } as unknown as DashboardPanelsRepository;
    const proceduresRepository = {} as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);

    await expect(
      service.move(
        company,
        dashboardGuid,
        tabGuid,
        panelGuid,
        { targetTabGuid: tabGuid, gridX: 0, gridY: 1.5, expectedVersion: 1 },
        'user-guid',
      ),
    ).rejects.toMatchObject({
      code: 'DASHBOARD_PANEL_LAYOUT_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });

  it('requires the half-row migration when the database rounds a fractional panel height', async () => {
    const panelsRepository = {
      saveLayout: vi.fn().mockResolvedValue([{ guid: panelGuid, gridH: 2, minH: 1 }]),
    } as unknown as DashboardPanelsRepository;
    const proceduresRepository = {} as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);
    const layout = [{ guid: panelGuid, gridX: 0, gridY: 0, gridW: 6, gridH: 1.5, minH: 1.5, expectedVersion: 1 }];

    await expect(service.saveLayout(company, dashboardGuid, tabGuid, layout, 'user-guid')).rejects.toMatchObject({
      code: 'DASHBOARD_PANEL_LAYOUT_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });

  it('creates a Panel with matching procedure parameter mappings', async () => {
    const panelsRepository = { create: vi.fn().mockResolvedValue({ guid: panelGuid }) } as unknown as DashboardPanelsRepository;
    const proceduresRepository = {
      get: vi.fn().mockResolvedValue({
        status: 'ACTIVE',
        parametersSchema: {
          schemaVersion: 1,
          parameters: [
            { name: 'p_tenant', type: 'STRING', required: true },
            { name: 'p_date_from', type: 'DATETIME', required: true },
            { name: 'p_date_to', type: 'DATETIME', required: true },
          ],
        },
      }),
    } as unknown as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);
    const input = createDashboardPanelSchema.parse({
      title: 'Calls',
      panelType: 'NUMBER',
      dashboardProcedureGuid: procedureGuid,
      procedureParams: {
        schemaVersion: 1,
        parameters: [
          { name: 'p_tenant', type: 'STRING', source: 'STATIC', value: 'All', required: true },
          { name: 'p_date_from', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateFrom', required: true },
          { name: 'p_date_to', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateTo', required: true },
        ],
      },
      visualizationConfig: { schemaVersion: 1, properties: { valueField: 'Total Calls' } },
      gridX: 0,
      gridY: 0,
      gridW: 6,
      gridH: 4,
    });

    await expect(service.create(company, dashboardGuid, tabGuid, input, 'user-guid')).resolves.toEqual({ guid: panelGuid });
    expect(panelsRepository.create).toHaveBeenCalledWith(company, dashboardGuid, tabGuid, input, 11);
  });

  it('creates a Panel without mapping the automatically injected data scope parameter', async () => {
    const panelsRepository = { create: vi.fn().mockResolvedValue({ guid: panelGuid }) } as unknown as DashboardPanelsRepository;
    const proceduresRepository = {
      get: vi.fn().mockResolvedValue({
        status: 'ACTIVE',
        parametersSchema: {
          schemaVersion: 1,
          parameters: [
            { name: 'p_tenant', type: 'STRING', required: true },
            { name: 'p_date_from', type: 'DATETIME', required: true },
            { name: 'p_date_to', type: 'DATETIME', required: true },
            { name: 'p_scope_id', type: 'INTEGER', required: false },
          ],
        },
      }),
    } as unknown as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);
    const input = createDashboardPanelSchema.parse({
      title: 'Calls',
      panelType: 'NUMBER',
      dashboardProcedureGuid: procedureGuid,
      procedureParams: {
        schemaVersion: 1,
        parameters: [
          { name: 'p_tenant', type: 'STRING', source: 'STATIC', value: 'All', required: true },
          { name: 'p_date_from', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateFrom', required: true },
          { name: 'p_date_to', type: 'DATETIME', source: 'DASHBOARD_FILTER', filter: 'dateTo', required: true },
        ],
      },
      visualizationConfig: { schemaVersion: 1, properties: { valueField: 'Total Calls' } },
      gridX: 0,
      gridY: 0,
      gridW: 6,
      gridH: 4,
    });

    await expect(service.create(company, dashboardGuid, tabGuid, input, 'user-guid')).resolves.toEqual({ guid: panelGuid });
    expect(panelsRepository.create).toHaveBeenCalledWith(company, dashboardGuid, tabGuid, input, 11);
  });

  it('creates and updates a Dummy data Panel without a procedure', async () => {
    const dummyVisualizationConfig = {
      schemaVersion: 1 as const,
      properties: {
        xField: 'timestamp',
        yFields: ['total_calls'],
        series: [{ field: 'total_calls', color: '#5470C6' }],
        chartMode: 'lines',
      },
    };
    const panelsRepository = {
      create: vi.fn().mockResolvedValue({ guid: panelGuid }),
      get: vi.fn().mockResolvedValue({
        guid: panelGuid,
        panelType: 'TIME_SERIES',
        dashboardProcedureGuid: null,
        procedureParams: null,
        visualizationConfig: dummyVisualizationConfig,
      }),
      update: vi.fn().mockResolvedValue({ guid: panelGuid }),
    } as unknown as DashboardPanelsRepository;
    const proceduresRepository = {
      get: vi.fn(),
    } as unknown as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);
    const input = createDashboardPanelSchema.parse({
      title: 'Dummy time series',
      panelType: 'TIME_SERIES',
      dashboardProcedureGuid: null,
      visualizationConfig: dummyVisualizationConfig,
      gridX: 0,
      gridY: 0,
      gridW: 6,
      gridH: 3,
    });

    await expect(service.create(company, dashboardGuid, tabGuid, input, 'user-guid'))
      .resolves.toEqual({ guid: panelGuid });
    const update = updateDashboardPanelSchema.parse({
      dashboardProcedureGuid: null,
      procedureParams: null,
      visualizationConfig: dummyVisualizationConfig,
      expectedVersion: 1,
    });
    await expect(service.update(company, dashboardGuid, tabGuid, panelGuid, update, 'user-guid'))
      .resolves.toEqual({ guid: panelGuid });
    expect(proceduresRepository.get).not.toHaveBeenCalled();
  });

  it('rejects Panel mappings that do not match the stored procedure contract', async () => {
    const panelsRepository = { create: vi.fn() } as unknown as DashboardPanelsRepository;
    const proceduresRepository = {
      get: vi.fn().mockResolvedValue({
        status: 'ACTIVE',
        parametersSchema: {
          schemaVersion: 1,
          parameters: [{ name: 'p_tenant', type: 'STRING', required: true }],
        },
      }),
    } as unknown as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);
    const input = createDashboardPanelSchema.parse({
      title: 'Calls',
      panelType: 'NUMBER',
      dashboardProcedureGuid: procedureGuid,
      procedureParams: {
        schemaVersion: 1,
        parameters: [{ name: 'p_wrong', type: 'STRING', source: 'STATIC', value: 'All', required: true }],
      },
      visualizationConfig,
      gridX: 0,
      gridY: 0,
      gridW: 6,
      gridH: 4,
    });

    const result = service.create(company, dashboardGuid, tabGuid, input, 'user-guid');
    await expect(result).rejects.toMatchObject({
      code: 'DASHBOARD_PANEL_PARAMETER_CONTRACT_MISMATCH',
      statusCode: 400,
      field: 'procedureParams.parameters',
    });
    await expect(result).rejects.toThrow('p_tenant');
    await expect(result).rejects.toThrow('p_wrong');
    expect(panelsRepository.create).not.toHaveBeenCalled();
  });

  it('allows a visualization-only update when it matches the persisted Panel type', async () => {
    const currentPanel = {
      guid: panelGuid,
      panelType: 'NUMBER',
      dashboardProcedureGuid: procedureGuid,
      procedureParams: parameterMapping,
      visualizationConfig,
    };
    const panelsRepository = {
      get: vi.fn().mockResolvedValue(currentPanel),
      update: vi.fn().mockResolvedValue(currentPanel),
    } as unknown as DashboardPanelsRepository;
    const proceduresRepository = { get: vi.fn().mockResolvedValue(procedure) } as unknown as DashboardProcedureRepository;
    const service = new DashboardPanelsService(panelsRepository, proceduresRepository);
    const input = updateDashboardPanelSchema.parse({
      visualizationConfig: { schemaVersion: 1, properties: { valueField: 'completed_calls', decimals: 0 } },
      expectedVersion: 1,
    });

    await expect(service.update(company, dashboardGuid, tabGuid, panelGuid, input, 'user-guid')).resolves.toBe(currentPanel);
    expect(panelsRepository.update).toHaveBeenCalledOnce();
  });
});
