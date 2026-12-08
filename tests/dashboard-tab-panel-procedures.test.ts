import { describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';
import { dashboardTabPanelProcedureListApiResponseSchema } from '../src/Models/Dashboards/DashboardResourceDto.js';
import { DashboardResourcesRepository } from '../src/Repositories/Dashboards/DashboardResourcesRepository.js';
import type { KindTechDatabaseRepository } from '../src/Repositories/KindTechDatabaseRepository.js';
import { DashboardResourcesService } from '../src/Services/DashboardResourcesService.js';
import type { DashboardProceduresService } from '../src/Services/DashboardProceduresService.js';

describe('DashboardResourcesRepository.listTabPanelProcedures', () => {
  it('returns only active dashboard procedures assigned to the requested tab', async () => {
    const queryRows = vi.fn().mockResolvedValue([
      {
        guid: '5a850fa4-17e4-4f4a-9c4c-e14a94a5a102',
        procedure_name: 'sp_dash_Summary',
        description: 'Summary panel data',
        parameters_schema: JSON.stringify({
          schemaVersion: 1,
          parameters: [{ name: 'p_scope_id', type: 'INTEGER', required: false }],
        }),
        result_schema: JSON.stringify({
          schemaVersion: 1,
          columns: [{ name: 'total', type: 'INTEGER' }],
        }),
        status: 'ACTIVE',
        execution_timeout_seconds: 30,
        version: 1,
      },
    ]);
    const repository = new DashboardResourcesRepository({
      queryRows,
    } as unknown as KindTechDatabaseRepository);
    const company = {} as CompanyContext;

    const result = await repository.listTabPanelProcedures(
      company,
      'f8a7c2d0-6915-4e31-8b2a-345f470b9d1c',
      'bcaa692d-58c4-4f24-8b6a-9f4f8d087a73',
    );

    expect(result).toEqual([
      {
        guid: '5a850fa4-17e4-4f4a-9c4c-e14a94a5a102',
        procedureName: 'sp_dash_Summary',
        description: 'Summary panel data',
        parametersSchema: {
          schemaVersion: 1,
          parameters: [{ name: 'p_scope_id', type: 'INTEGER', required: false }],
        },
        resultSchema: {
          schemaVersion: 1,
          columns: [{ name: 'total', type: 'INTEGER' }],
        },
        status: 'ACTIVE',
        executionTimeoutSeconds: 30,
        version: 1,
      },
    ]);

    const [, query, parameters] = queryRows.mock.calls[0] as [
      CompanyContext,
      string,
      string[],
    ];
    expect(query).toContain('JOIN dashboard_tab_resources tr ON tr.tab_id = t.id');
    expect(query).toContain('JOIN dashboard_procedures dp ON dp.procedure_name = r.resource_name');
    expect(query).toContain("r.resource_type = 'PROCEDURE' AND r.status = 'ACTIVE'");
    expect(query).toContain("dp.status = 'ACTIVE'");
    expect(parameters).toEqual([
      'f8a7c2d0-6915-4e31-8b2a-345f470b9d1c',
      'bcaa692d-58c4-4f24-8b6a-9f4f8d087a73',
    ]);

    expect(
      dashboardTabPanelProcedureListApiResponseSchema.safeParse({
        success: true,
        message: 'ok',
        data: result,
        errors: [],
        meta: { requestId: 'test-request' },
      }).success,
    ).toBe(true);
  });
});

describe('DashboardResourcesService.listTabPanelProcedures', () => {
  it('synchronizes the authorized procedure catalog before listing TAB assignments', async () => {
    const company = {} as CompanyContext;
    const dashboardGuid = 'f8a7c2d0-6915-4e31-8b2a-345f470b9d1c';
    const tabGuid = 'bcaa692d-58c4-4f24-8b6a-9f4f8d087a73';
    const userGuid = '2a053a20-1234-4d81-9ce0-c8e0b15896bf';
    const procedures = { list: vi.fn().mockResolvedValue([]) };
    const assignedProcedures = [{ guid: '5a850fa4-17e4-4f4a-9c4c-e14a94a5a102' }];
    const repository = {
      listTabPanelProcedures: vi.fn().mockResolvedValue(assignedProcedures),
    };
    const service = new DashboardResourcesService(
      repository as unknown as DashboardResourcesRepository,
      procedures as unknown as DashboardProceduresService,
    );

    await expect(
      service.listTabPanelProcedures(company, dashboardGuid, tabGuid, userGuid),
    ).resolves.toBe(assignedProcedures);
    expect(procedures.list).toHaveBeenCalledWith(
      { ...company, code: 'k1ndt3ch' },
      userGuid,
    );
    expect(repository.listTabPanelProcedures).toHaveBeenCalledWith(
      company,
      dashboardGuid,
      tabGuid,
    );
    expect(procedures.list.mock.invocationCallOrder[0]).toBeLessThan(
      repository.listTabPanelProcedures.mock.invocationCallOrder[0],
    );
  });
});
