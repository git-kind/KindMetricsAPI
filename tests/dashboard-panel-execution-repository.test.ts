import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';

const { companyQueryRowsMock, centralQueryRowsMock, getConnectionDetailsMock } = vi.hoisted(() => ({
  companyQueryRowsMock: vi.fn(),
  centralQueryRowsMock: vi.fn(),
  getConnectionDetailsMock: vi.fn(() => ({ database: 'kindmetrics', databaseUser: 'api' })),
}));

vi.mock('../src/Repositories/CompanyDatabaseRepository.js', () => ({
  CompanyDatabaseRepository: class {
    queryRows = companyQueryRowsMock;
  },
}));

vi.mock('../src/Repositories/KindTechDatabaseRepository.js', () => ({
  KindTechDatabaseRepository: class {
    queryRows = centralQueryRowsMock;
    getConnectionDetails = getConnectionDetailsMock;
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
    centralQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]).mockResolvedValueOnce([]);
    companyQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]);
    const repository = new DashboardPanelExecutionRepository();

    await repository.assertDataScopeAuthorized(company, '42', userGuid);

    expect(centralQueryRowsMock).toHaveBeenCalledWith(company, expect.stringContaining("scope_type = 'RESELLER'"), ['42', company.id]);
    expect(companyQueryRowsMock).toHaveBeenCalledWith(company, expect.stringContaining("ds.type = 'RESELLER' AND usa.user_guid IS NOT NULL"), [userGuid, '42']);
    expect(companyQueryRowsMock).toHaveBeenCalledWith(company, expect.stringContaining("ds.status = 'ACTIVE'"), [userGuid, '42']);
  });

  it('accepts reseller access assigned through the user-company access screen', async () => {
    centralQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]).mockResolvedValueOnce([{ configured: 1, allowed: 1 }]);
    const repository = new DashboardPanelExecutionRepository();

    await repository.assertDataScopeAuthorized(company, '42', userGuid);

    expect(centralQueryRowsMock).toHaveBeenNthCalledWith(2, company, expect.stringContaining('user_company_reseller_access'), [
      userGuid,
      company.id,
      userGuid,
      company.id,
      '42',
    ]);
    expect(companyQueryRowsMock).not.toHaveBeenCalled();
  });

  it('does not fall back to legacy access after reseller access was configured and revoked', async () => {
    centralQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]).mockResolvedValueOnce([{ configured: 1, allowed: 0 }]);
    const repository = new DashboardPanelExecutionRepository();

    await expect(repository.assertDataScopeAuthorized(company, '42', userGuid)).rejects.toMatchObject({
      code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
      statusCode: 403,
    });
    expect(companyQueryRowsMock).not.toHaveBeenCalled();
  });

  it('fails with the required migration when central reseller assignments are unavailable', async () => {
    centralQueryRowsMock
      .mockResolvedValueOnce([{ id: '42' }])
      .mockRejectedValueOnce(Object.assign(new Error("Table 'kindmetrics.user_company_reseller_access' doesn't exist"), { code: 'ER_NO_SUCH_TABLE' }));
    const repository = new DashboardPanelExecutionRepository();

    await expect(repository.assertDataScopeAuthorized(company, '42', userGuid)).rejects.toMatchObject({
      code: 'USER_COMPANY_RESELLER_ACCESS_MIGRATION_REQUIRED',
      statusCode: 503,
    });

    expect(companyQueryRowsMock).not.toHaveBeenCalled();
  });

  it('rejects scopes that are missing, inactive, or not assigned to the user', async () => {
    centralQueryRowsMock.mockResolvedValueOnce([]);
    const repository = new DashboardPanelExecutionRepository();

    await expect(repository.assertDataScopeAuthorized(company, 42, userGuid)).rejects.toMatchObject({
      code: 'DASHBOARD_DATA_SCOPE_FORBIDDEN',
      statusCode: 403,
    });
  });

  it('reports the configured central database when scope metadata is absent', async () => {
    centralQueryRowsMock.mockRejectedValueOnce({ code: 'ER_NO_SUCH_TABLE' });
    const repository = new DashboardPanelExecutionRepository();

    await expect(repository.assertDataScopeAuthorized(company, 42, userGuid)).rejects.toMatchObject({
      code: 'DASHBOARD_DATA_SCOPES_MIGRATION_REQUIRED',
      statusCode: 503,
      message: expect.stringContaining('"kindmetrics"'),
    });
  });

  it('identifies when the central reseller access migration is missing', async () => {
    centralQueryRowsMock
      .mockResolvedValueOnce([{ id: '42' }])
      .mockRejectedValueOnce(Object.assign(new Error("Table 'kindmetrics.user_company_reseller_access' doesn't exist"), { code: 'ER_NO_SUCH_TABLE' }));
    const repository = new DashboardPanelExecutionRepository();

    await expect(repository.assertDataScopeAuthorized(company, 42, userGuid)).rejects.toMatchObject({
      code: 'USER_COMPANY_RESELLER_ACCESS_MIGRATION_REQUIRED',
      statusCode: 503,
      message: expect.stringContaining('0029-user-company-reseller-access.sql'),
    });
  });

  it('reports an explicit migration error when company scope metadata is absent', async () => {
    centralQueryRowsMock.mockResolvedValueOnce([{ id: '42' }]).mockResolvedValueOnce([]);
    companyQueryRowsMock.mockRejectedValueOnce({ code: 'ER_NO_SUCH_TABLE' });
    const repository = new DashboardPanelExecutionRepository();

    await expect(repository.assertDataScopeAuthorized(company, 42, userGuid)).rejects.toMatchObject({
      code: 'COMPANY_DATA_SCOPE_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });
});
