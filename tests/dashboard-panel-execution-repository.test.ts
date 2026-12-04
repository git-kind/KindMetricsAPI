import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';

const { companyQueryRowsMock, centralQueryRowsMock } = vi.hoisted(() => ({
  companyQueryRowsMock: vi.fn(),
  centralQueryRowsMock: vi.fn(),
}));

vi.mock('../src/Repositories/CompanyDatabaseRepository.js', () => ({
  CompanyDatabaseRepository: class {
    queryRows = companyQueryRowsMock;
  },
}));

vi.mock('../src/Repositories/KindTechDatabaseRepository.js', () => ({
  KindTechDatabaseRepository: class {
    queryRows = centralQueryRowsMock;
  },
}));

import { DashboardPanelExecutionRepository } from '../src/Repositories/Dashboards/DashboardPanelExecutionRepository.js';

const company: CompanyContext = {
  id: 8,
  guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
  code: 'EMP',
};
const userGuid = '7614a76c-c822-4c91-ad4b-5ed0a931ea8e';

describe('DashboardPanelExecutionRepository data-scope authorization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('checks the company-owned central reseller and user assignment in the company database', async () => {
    centralQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]);
    companyQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]);
    const repository = new DashboardPanelExecutionRepository();

    await repository.assertDataScopeAuthorized(company, '42', userGuid);

    expect(centralQueryRowsMock).toHaveBeenCalledWith(
      company,
      expect.stringContaining("scope_type = 'RESELLER'"),
      ['42', company.id],
    );
    expect(companyQueryRowsMock).toHaveBeenCalledWith(
      company,
      expect.stringContaining("ds.type = 'RESELLER' AND usa.user_guid IS NOT NULL"),
      [userGuid, '42'],
    );
    expect(companyQueryRowsMock).toHaveBeenCalledWith(
      company,
      expect.stringContaining("ds.status = 'ACTIVE'"),
      [userGuid, '42'],
    );
  });

  it('rejects scopes that are missing, inactive, or not assigned to the user', async () => {
    centralQueryRowsMock.mockResolvedValueOnce([]);
    const repository = new DashboardPanelExecutionRepository();

    await expect(
      repository.assertDataScopeAuthorized(company, 42, userGuid),
    ).rejects.toMatchObject({
      code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
      statusCode: 403,
    });
  });

  it('reports an explicit migration error when central scope metadata is absent', async () => {
    centralQueryRowsMock.mockRejectedValueOnce({ code: 'ER_NO_SUCH_TABLE' });
    const repository = new DashboardPanelExecutionRepository();

    await expect(
      repository.assertDataScopeAuthorized(company, 42, userGuid),
    ).rejects.toMatchObject({
      code: 'DASHBOARD_DATA_SCOPES_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });

  it('reports an explicit migration error when company scope metadata is absent', async () => {
    centralQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]);
    companyQueryRowsMock.mockRejectedValueOnce({ code: 'ER_NO_SUCH_TABLE' });
    const repository = new DashboardPanelExecutionRepository();

    await expect(
      repository.assertDataScopeAuthorized(company, 42, userGuid),
    ).rejects.toMatchObject({
      code: 'COMPANY_DATA_SCOPE_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });
});
