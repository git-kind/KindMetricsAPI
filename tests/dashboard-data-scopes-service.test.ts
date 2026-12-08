import { describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';
import type { DashboardDataScopesRepository } from '../src/Repositories/Dashboards/DashboardDataScopesRepository.js';
import { DashboardDataScopesService } from '../src/Services/DashboardDataScopesService.js';

const company: CompanyContext = {
  id: 8,
  guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
  code: 'EMP',
};

describe('DashboardDataScopesService migration errors', () => {
  it('identifies when the user reseller access migration is missing', async () => {
    const repository = {
      getConnectionDetails: () => ({ database: 'kindmetrics', databaseUser: 'api' }),
      listResellers: vi.fn().mockRejectedValue(
        Object.assign(new Error("Table 'kindmetrics.user_company_reseller_access' doesn't exist"), {
          code: 'ER_NO_SUCH_TABLE',
        }),
      ),
    } as unknown as DashboardDataScopesRepository;
    const service = new DashboardDataScopesService(repository);

    await expect(service.listResellers(company, 'user-guid')).rejects.toMatchObject({
      message: expect.stringMatching(/kindmetrics.*0029-user-company-reseller-access\.sql/),
      code: 'USER_COMPANY_RESELLER_ACCESS_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });

  it('identifies when the central data scopes migrations are missing', async () => {
    const repository = {
      getConnectionDetails: () => ({ database: 'kindmetrics', databaseUser: 'api' }),
      listResellers: vi.fn().mockRejectedValue(
        Object.assign(new Error("Table 'kindmetrics.data_scopes' doesn't exist"), {
          code: 'ER_NO_SUCH_TABLE',
        }),
      ),
    } as unknown as DashboardDataScopesRepository;
    const service = new DashboardDataScopesService(repository);

    await expect(service.listResellers(company, 'user-guid')).rejects.toMatchObject({
      message: expect.stringContaining('0030-reconcile-company-data-scopes.sql'),
      code: 'DASHBOARD_DATA_SCOPES_MIGRATION_REQUIRED',
      statusCode: 503,
    });
  });

  it('reports the exact central schema error instead of suggesting migrations for bad columns', async () => {
    const repository = {
      getConnectionDetails: () => ({ database: 'kindmetrics_prod', databaseUser: 'api' }),
      listResellers: vi.fn().mockRejectedValue(
        Object.assign(new Error("Unknown column 'ds.company_id' in 'where clause'"), {
          code: 'ER_BAD_FIELD_ERROR',
          sqlMessage: "Unknown column 'ds.company_id' in 'where clause'",
        }),
      ),
    } as unknown as DashboardDataScopesRepository;
    const service = new DashboardDataScopesService(repository);

    await expect(service.listResellers(company, 'user-guid')).rejects.toMatchObject({
      message: expect.stringMatching(/kindmetrics_prod.*0030-reconcile-company-data-scopes\.sql/),
      code: 'DASHBOARD_DATA_SCOPES_SCHEMA_INVALID',
      statusCode: 503,
    });
  });
});
