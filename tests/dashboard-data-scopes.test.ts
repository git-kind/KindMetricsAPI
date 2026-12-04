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
    const database = { queryRows } as unknown as KindTechDatabaseRepository;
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
    expect(queryRows).toHaveBeenCalledWith(
      company,
      expect.stringContaining("scope_type = 'RESELLER'"),
      [company.id],
    );
    expect(queryRows).toHaveBeenCalledWith(
      company,
      expect.stringContaining("status = 'ACTIVE'"),
      [company.id],
    );
  });

  it('validates that a selected reseller belongs to the active company', async () => {
    const queryRows = vi.fn().mockResolvedValue([{ id: '42' }]);
    const database = { queryRows } as unknown as KindTechDatabaseRepository;
    const repository = new DashboardDataScopesRepository(database);

    await expect(repository.isActiveResellerForCompany(company, '42')).resolves.toBe(true);
    expect(queryRows).toHaveBeenCalledWith(
      company,
      expect.stringContaining('company_id = ?'),
      ['42', company.id],
    );
  });
});
