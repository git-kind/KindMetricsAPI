import { beforeEach, describe, expect, it, vi } from 'vitest';

const { callRowsMock, executeMock } = vi.hoisted(() => ({
  callRowsMock: vi.fn(),
  executeMock: vi.fn(),
}));

vi.mock('../src/Repositories/StoredProcedures/ProcedureExecutor.js', () => ({
  callRows: callRowsMock,
}));

vi.mock('../src/Config/DatabaseConfig.js', () => ({
  pool: { execute: executeMock },
}));

import { getCompanyByIdForUser, listCompanies, listCompaniesForUser } from '../src/Repositories/CompanyManagementRepository.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('Company data scope counts', () => {
  it('counts all scope types when MySQL returns company IDs as strings', async () => {
    callRowsMock.mockResolvedValueOnce([
      {
        id: '18',
        guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
        name: 'Empresa',
        code: 'EMP',
        razon_social: 'Empresa S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        created_at: new Date('2026-10-22T00:00:00.000Z'),
        estado: 'activo',
        status: 'ACTIVE',
      },
    ]);
    executeMock.mockResolvedValueOnce([[{ company_id: '18', total: '2' }], []]);

    await expect(listCompanies()).resolves.toMatchObject([{ id: 18, reseller_count: 2 }]);
    const [query, companyIds] = executeMock.mock.calls[0];
    expect(query).toContain('FROM data_scopes');
    expect(query).not.toContain('scope_type');
    expect(companyIds).toEqual([18]);
  });

  it('filters management company records to the user’s available company IDs', async () => {
    callRowsMock.mockResolvedValueOnce([{ id: 18 }, { id: 19 }]).mockResolvedValueOnce([
      {
        id: '18',
        guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
        name: 'Asignada',
        code: 'ASIG',
        razon_social: 'Asignada S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        created_at: null,
        estado: 'activo',
        status: 'ACTIVE',
      },
      {
        id: '20',
        guid: 'a7d4a114-40f8-4a19-90f2-8ad590baf3a9',
        name: 'No asignada',
        code: 'NOASIG',
        razon_social: 'No asignada S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        created_at: null,
        estado: 'activo',
        status: 'ACTIVE',
      },
    ]);
    executeMock.mockResolvedValueOnce([[], []]);

    await expect(listCompaniesForUser('user-guid')).resolves.toMatchObject([{ id: 18, code: 'ASIG' }]);
    expect(callRowsMock).toHaveBeenNthCalledWith(1, 'sp_user_available_companies', ['user-guid']);
  });

  it('does not return company details when the user has no assignment', async () => {
    callRowsMock.mockResolvedValueOnce([{ id: 18 }]);

    await expect(getCompanyByIdForUser(19, 'user-guid')).resolves.toBeUndefined();
    expect(callRowsMock).toHaveBeenCalledOnce();
  });
});
