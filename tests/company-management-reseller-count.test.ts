import { describe, expect, it, vi } from 'vitest';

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

import { listCompanies } from '../src/Repositories/CompanyManagementRepository.js';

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
});
