import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyDashboardAccessRepository } from '../src/Repositories/CompanyDashboardAccessRepository.js';
import { CompanyDashboardAccessService } from '../src/Services/CompanyDashboardAccessService.js';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  actorId: vi.fn(),
}));

vi.mock('../src/Config/DatabaseConfig.js', () => ({
  pool: { execute: mocks.execute },
}));

vi.mock('../src/Repositories/StoredProcedures/ActorRepository.js', () => ({
  actorId: mocks.actorId,
}));

describe('CompanyDashboardAccessService', () => {
  const companyId = 24;
  const dashboardId = 18;
  const dashboardGuid = 'af08f507-6e45-48eb-9dbb-07e5632fa8bb';
  const userGuid = '123e4567-e89b-12d3-a456-426614174008';

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.execute.mockResolvedValue([[{ id: companyId, guid: userGuid, code: 'ACME', status: 'ACTIVE', db_name: 'ACMEBD' }], []]);
    mocks.actorId.mockResolvedValue(1);
  });

  it('does not grant Dashboard access when resource provisioning reports failures', async () => {
    const repository = {
      findDashboardById: vi.fn().mockResolvedValue({ id: dashboardId, guid: dashboardGuid, name: 'Dashboard' }),
      withTransaction: vi.fn(),
      grant: vi.fn(),
      listForCompany: vi.fn(),
    } as unknown as CompanyDashboardAccessRepository;
    const assignDashboardResources = vi.fn().mockResolvedValue({
      created: { table: 0, view: 0, procedure: 0 },
      updated: { table: 0, view: 0, procedure: 0 },
      skipped: { table: 0, view: 0, procedure: 0 },
      failures: [{ type: 'PROCEDURE', name: 'sp_dash_calls', message: 'DDL failed' }],
    });
    const service = new CompanyDashboardAccessService(repository, assignDashboardResources);

    await expect(service.assign(companyId, dashboardId, userGuid)).rejects.toMatchObject({
      statusCode: 503,
      code: 'COMPANY_DASHBOARD_RESOURCES_PROVISION_FAILED',
      context: {
        companyId,
        dashboardGuid,
        failures: [{ name: 'sp_dash_calls', message: 'DDL failed' }],
      },
    });

    expect(repository.withTransaction).not.toHaveBeenCalled();
    expect(repository.grant).not.toHaveBeenCalled();
    expect(mocks.actorId).not.toHaveBeenCalled();
  });
});
