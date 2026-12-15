import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

const previousSecret = process.env.JWT_SECRET;

afterEach(() => {
  if (previousSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = previousSecret;
});

describe('Dashboard routes', () => {
  it('documents the dashboard endpoints and requires authentication without company context', async () => {
    process.env.JWT_SECRET = 'test-secret-with-more-than-32-bytes';
    const app = await buildApp();

    try {
      const document = await app.inject({ method: 'GET', url: '/docs/json' });
      expect(document.statusCode).toBe(200);
      const openapi = document.json();
      expect(openapi.paths['/api/v1/dashboards']).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards/{guid}/duplicate']).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards/assign-all'].post).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards/assign-all'].post.security).toEqual([{ bearerAuth: [], companyCode: [] }]);
      expect(openapi.paths['/api/v1/dashboards/{guid}/assign'].post).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards/{guid}/assign'].post.security).toEqual([{ bearerAuth: [], companyCode: [] }]);
      expect(openapi.paths['/api/v1/dashboards/{dashboardGuid}/tabs']).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards/{dashboardGuid}/tabs/{tabGuid}/panels']).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards/{dashboardGuid}/tabs/{tabGuid}/panels/{panelGuid}/execute']).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards/{dashboardGuid}/tabs/{tabGuid}/panels/layout']).toBeDefined();
      expect(openapi.paths['/api/v1/dashboard-procedures'].get).toBeDefined();
      expect(openapi.paths['/api/v1/dashboard-procedures'].get.security).toEqual([{ bearerAuth: [], companyCode: [] }]);
      expect(openapi.paths['/api/v1/dashboard-procedures/{guid}'].patch).toBeDefined();
      expect(openapi.paths['/api/v1/dashboard-metadata/schema'].get).toBeDefined();
      expect(openapi.paths['/api/v1/dashboard-metadata/procedures'].get).toBeDefined();
      expect(openapi.paths['/api/v1/dashboard-metadata/procedures/validate'].post).toBeDefined();
      expect(openapi.paths['/api/v1/dashboard-metadata/procedures/preview'].post).toBeDefined();
      expect(openapi.paths['/api/v1/dashboard-metadata/procedures'].get.security).toEqual([{ bearerAuth: [], companyCode: [] }]);
      expect(openapi.paths['/api/v1/dashboards/{dashboardGuid}/tabs/{tabGuid}/panels/{panelGuid}/execute'].post.security).toEqual([
        { bearerAuth: [], companyCode: [] },
      ]);
      expect(openapi.paths['/api/v1/dashboards/{dashboardGuid}/tabs'].get.responses['200']).toBeDefined();
      expect(openapi.paths['/api/v1/dashboards'].get.responses['503']).toBeDefined();
      expect(openapi.components.securitySchemes.companyCode.name).toBe('x-company-code');
      expect(openapi.paths['/api/v1/dashboards'].get.security).toEqual([{ bearerAuth: [] }]);

      const unauthenticated = await app.inject({ method: 'GET', url: '/api/v1/dashboards' });
      expect(unauthenticated.statusCode).toBe(401);
      const unauthenticatedAssignment = await app.inject({
        method: 'POST',
        url: '/api/v1/dashboards/af08f507-6e45-48eb-9dbb-07e5632fa8bb/assign',
      });
      expect(unauthenticatedAssignment.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });
});
