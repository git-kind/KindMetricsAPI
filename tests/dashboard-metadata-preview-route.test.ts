import Fastify from 'fastify';
import jwt from '@fastify/jwt';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  companyAccess: vi.fn(),
  getCompanyManagementUserProfile: vi.fn(),
  resolveCompanyByCode: vi.fn(),
  previewProcedure: vi.fn(),
}));

vi.mock('../src/Repositories/StoredProcedures/AuthRepository.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/Repositories/StoredProcedures/AuthRepository.js')>();
  return { ...actual, companyAccess: mocks.companyAccess };
});

vi.mock('../src/Repositories/CompanyManagementRepository.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/Repositories/CompanyManagementRepository.js')>();
  return {
    ...actual,
    getCompanyManagementUserProfile: mocks.getCompanyManagementUserProfile,
    resolveCompanyByCode: mocks.resolveCompanyByCode,
  };
});

vi.mock('../src/Controllers/DashboardMetadataController.js', () => ({
  dashboardMetadataController: {
    previewProcedure: mocks.previewProcedure,
  },
}));

import { dashboardMetadataRoutes } from '../src/Routes/DashboardMetadataRoutes.js';

const jwtSecret = 'test-secret-with-more-than-32-bytes';
const companyGuid = '123e4567-e89b-12d3-a456-426614174008';

describe('Dashboard metadata preview route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveCompanyByCode.mockResolvedValue({
      id: 8,
      guid: companyGuid,
      code: 'AUTHORIZED',
      status: 'ACTIVE',
    });
    mocks.companyAccess.mockResolvedValue({ id: 3 });
    mocks.getCompanyManagementUserProfile.mockResolvedValue('Editor');
    mocks.previewProcedure.mockImplementation(async (request, reply) => reply.code(200).send({
      success: true,
      message: 'Preview executed.',
      data: {
        kind: 'KindMetricsDataFrame',
        version: 1,
        columns: [{ name: 'total_calls', type: 'INTEGER' }],
        rows: [{ total_calls: 10 }],
        rowCount: 1,
        executionTimeMs: 1,
        executedAt: new Date().toISOString(),
      },
      errors: [],
      meta: { requestId: request.id },
    }));
  });

  afterEach(() => vi.restoreAllMocks());

  it('allows a company Editor to execute the preview in the selected company context', async () => {
    const app = Fastify({ logger: false });
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    await app.register(jwt, { secret: jwtSecret });
    await app.register(dashboardMetadataRoutes);

    try {
      const token = app.jwt.sign({ sub: 'user-guid', platformAdmin: false });
      const response = await app.inject({
        method: 'POST',
        url: '/dashboard-metadata/procedures/preview',
        headers: {
          authorization: `Bearer ${token}`,
          'x-company-code': 'AUTHORIZED',
        },
        payload: { procedureName: 'sp_dash_summary', parameters: {} },
      });

      expect(response.statusCode).toBe(200);
      expect(response.json().data.columns).toEqual([
        { name: 'total_calls', type: 'INTEGER' },
      ]);
      expect(mocks.previewProcedure).toHaveBeenCalledOnce();
      expect(mocks.previewProcedure.mock.calls[0]?.[0].company).toMatchObject({
        guid: companyGuid,
        code: 'AUTHORIZED',
      });
    } finally {
      await app.close();
    }
  });
});
