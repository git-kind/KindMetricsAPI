import { describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';
import type { KindTechDatabaseRepository } from '../src/Repositories/KindTechDatabaseRepository.js';
import { DashboardDataScopesRepository } from '../src/Repositories/Dashboards/DashboardDataScopesRepository.js';

const company: CompanyContext = {
  id: 8,
  guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
  code: 'EMP',
};

describe('Dashboard Data Scopes repository', () => {
  it('lists only active reseller scopes for the selected company', async () => {
    const queryRows = vi.fn().mockResolvedValue([
      {
        id: '42',
        guid: '6a479282-3fce-4a19-8f5a-b41fb9029ab7',
        company_id: 8,
        scope_type: 'RESELLER',
        name: 'Distribuidor Norte',
        status: 'ACTIVE',
      },
    ]);
    const database = {
      queryRows,
      getConnectionDetails: () => ({ database: 'KindMetrics', databaseUser: 'api' }),
    } as unknown as KindTechDatabaseRepository;
    const repository = new DashboardDataScopesRepository(database);

    await expect(repository.listResellers(company)).resolves.toEqual([
      {
        id: '42',
        guid: '6a479282-3fce-4a19-8f5a-b41fb9029ab7',
        companyId: 8,
        scopeType: 'RESELLER',
        name: 'Distribuidor Norte',
        status: 'ACTIVE',
      },
    ]);
    expect(queryRows).toHaveBeenCalledWith(company, expect.stringContaining("scope_type = 'RESELLER'"), [company.id]);
    expect(queryRows).toHaveBeenCalledWith(company, expect.stringContaining("IN ('ACTIVE', 'ACTIVO')"), [company.id]);
    expect(queryRows.mock.calls[0][1]).toContain('FROM data_scopes AS ds');
  });

  it('limits a configured user to their active reseller assignments', async () => {
    const userGuid = '7614a76c-c822-4c91-ad4b-5ed0a931ea8e';
    const queryRows = vi.fn().mockResolvedValue([
      {
        id: '42',
        guid: '6a479282-3fce-4a19-8f5a-b41fb9029ab7',
        company_id: 8,
        scope_type: 'RESELLER',
        name: 'Distribuidor Norte',
        status: 'ACTIVE',
      },
    ]);
    const database = {
      queryRows,
      getConnectionDetails: () => ({ database: 'KindMetrics', databaseUser: 'api' }),
    } as unknown as KindTechDatabaseRepository;
    const repository = new DashboardDataScopesRepository(database);

    await repository.listResellers(company, userGuid);

    expect(queryRows).toHaveBeenCalledWith(company, expect.stringContaining('user_company_reseller_access AS configured'), [company.id, userGuid, userGuid]);
    expect(queryRows).toHaveBeenCalledWith(company, expect.stringContaining("UPPER(TRIM(access.status)) = 'ACTIVE'"), [company.id, userGuid, userGuid]);
    expect(queryRows.mock.calls[0][1]).toContain('FROM data_scopes AS ds');
  });

  it('keeps unrestricted reseller lists unchanged for dashboard managers', async () => {
    const queryRows = vi.fn().mockResolvedValue([]);
    const database = {
      queryRows,
      getConnectionDetails: () => ({ database: 'kindmetrics', databaseUser: 'api' }),
    } as unknown as KindTechDatabaseRepository;
    const repository = new DashboardDataScopesRepository(database);

    await repository.listResellers(company);

    const [, query, parameters] = queryRows.mock.calls[0] as [CompanyContext, string, unknown[]];
    expect(query).not.toContain('user_company_reseller_access');
    expect(parameters).toEqual([company.id]);
  });

  it('validates that a selected reseller belongs to the active company', async () => {
    const queryRows = vi.fn().mockResolvedValue([{ id: '42' }]);
    const database = {
      queryRows,
      getConnectionDetails: () => ({ database: 'KindMetrics', databaseUser: 'api' }),
    } as unknown as KindTechDatabaseRepository;
    const repository = new DashboardDataScopesRepository(database);

    await expect(repository.isActiveResellerForCompany(company, '42')).resolves.toBe(true);
    expect(queryRows).toHaveBeenCalledWith(company, expect.stringContaining('company_id = ?'), ['42', company.id]);
  });

  it('refuses to query reseller scopes when the central pool targets a tenant database', async () => {
    const queryRows = vi.fn();
    const database = {
      queryRows,
      getConnectionDetails: () => ({ database: 'Pozolito', databaseUser: 'api' }),
    } as unknown as KindTechDatabaseRepository;
    const repository = new DashboardDataScopesRepository(database);

    await expect(repository.listResellers(company)).rejects.toMatchObject({
      code: 'DASHBOARD_CENTRAL_DATABASE_MISCONFIGURED',
      statusCode: 503,
      message: expect.stringContaining('KindMetrics'),
    });
    expect(queryRows).not.toHaveBeenCalled();
  });
});
