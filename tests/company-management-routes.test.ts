import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const serviceMocks = vi.hoisted(() => ({
  getUserProfile: vi.fn(),
  list: vi.fn(),
  listForUser: vi.fn(),
  getById: vi.fn(),
  getByIdForUser: vi.fn(),
  createAndProvision: vi.fn(),
}));

vi.mock('../src/Services/CompanyManagementService.js', () => ({
  CompanyManagementService: class {
    getUserProfile = serviceMocks.getUserProfile;
    list = serviceMocks.list;
    listForUser = serviceMocks.listForUser;
    getById = serviceMocks.getById;
    getByIdForUser = serviceMocks.getByIdForUser;
    createAndProvision = serviceMocks.createAndProvision;
  },
}));

vi.mock('../src/Middleware/CompanyManagementAccess.js', () => ({
  requireCompanyManagementProfile: () => async () => {},
}));

import { buildApp } from '../src/app.js';

const previousSecret = process.env.JWT_SECRET;

afterEach(() => {
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
});

beforeEach(() => {
  vi.clearAllMocks();
  process.env.JWT_SECRET = 'test-secret-with-more-than-32-bytes';
});

describe('Company management routes', () => {
  it('limits company listings for Visor users to their assigned companies', async () => {
    serviceMocks.getUserProfile.mockResolvedValue('Visor');
    serviceMocks.listForUser.mockResolvedValue([]);
    const app = await buildApp();

    try {
      const token = app.jwt.sign({ sub: 'visor-user-guid', platformAdmin: false });
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/companies/management',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(200);
      expect(serviceMocks.listForUser).toHaveBeenCalledWith('visor-user-guid');
      expect(serviceMocks.list).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('preserves unrestricted company listings for Admin users', async () => {
    serviceMocks.getUserProfile.mockResolvedValue('Admin');
    serviceMocks.list.mockResolvedValue([]);
    const app = await buildApp();

    try {
      const token = app.jwt.sign({ sub: 'admin-user-guid', platformAdmin: false });
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/companies/management',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(200);
      expect(serviceMocks.list).toHaveBeenCalledOnce();
      expect(serviceMocks.listForUser).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('uses the assigned-company lookup for Visor company detail requests', async () => {
    serviceMocks.getUserProfile.mockResolvedValue('Visor');
    serviceMocks.getByIdForUser.mockResolvedValue(undefined);
    const app = await buildApp();

    try {
      const token = app.jwt.sign({ sub: 'visor-user-guid', platformAdmin: false });
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/companies/management/99',
        headers: { authorization: `Bearer ${token}` },
      });

      expect(response.statusCode).toBe(404);
      expect(serviceMocks.getByIdForUser).toHaveBeenCalledWith(99, 'visor-user-guid');
      expect(serviceMocks.getById).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('identifies required company fields missing from the provisioning request', async () => {
    process.env.JWT_SECRET = 'test-secret-with-more-than-32-bytes';
    const app = await buildApp();

    try {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/companies/management',
        payload: {},
      });

      expect(response.statusCode).toBe(400);
      expect(response.json().errors.map((error: { field?: string }) => error.field)).toEqual(['name', 'code', 'razon_social']);
    } finally {
      await app.close();
    }
  });

  it('creates and provisions a company through one request', async () => {
    serviceMocks.createAndProvision.mockResolvedValue({
      id: 8,
      guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
      created_at: new Date('2026-10-22T00:00:00.000Z').toISOString(),
      reseller_count: 0,
      estado: 'activo',
    });
    const app = await buildApp();

    try {
      const token = app.jwt.sign({ sub: 'admin-user-guid', platformAdmin: false });
      const payload = {
        name: 'Empresa',
        code: 'EMP',
        razon_social: 'Empresa S.A.',
        database_name: 'empresa_01',
        database_user: 'empresa_user',
        database_password: 'password',
      };
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/companies/management/provision',
        headers: { authorization: `Bearer ${token}` },
        payload,
      });

      expect(response.statusCode).toBe(201);
      expect(serviceMocks.createAndProvision).toHaveBeenCalledWith({
        ...payload,
        rfc: null,
        direccion: null,
        telefono: null,
      });
    } finally {
      await app.close();
    }
  });

  it('documents the error responses returned by company management operations', async () => {
    process.env.JWT_SECRET = 'test-secret-with-more-than-32-bytes';
    const app = await buildApp();

    try {
      const document = await app.inject({ method: 'GET', url: '/docs/json' });
      expect(document.statusCode).toBe(200);
      const paths = document.json().paths;

      expect(paths['/api/v1/companies/management'].post.responses['422']).toBeDefined();
      expect(paths['/api/v1/companies/management'].post.responses['503']).toBeDefined();
      expect(paths['/api/v1/companies/management'].post.requestBody).toBeDefined();
      expect(paths['/api/v1/companies/management/provision'].post.responses['503']).toBeDefined();
      expect(paths['/api/v1/companies/management/provision'].post.requestBody).toBeDefined();
      expect(paths['/api/v1/companies/management/{id}/database'].post.responses['201']).toBeDefined();
      expect(paths['/api/v1/companies/management/{id}/database'].post.requestBody).toBeDefined();
      expect(paths['/api/v1/companies/management/{id}'].put.responses['422']).toBeDefined();
      expect(paths['/api/v1/companies/management/{id}'].delete.responses['503']).toBeDefined();
    } finally {
      await app.close();
    }
  });
});
