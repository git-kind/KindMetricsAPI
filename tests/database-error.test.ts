import Fastify from 'fastify';
import { serializerCompiler } from 'fastify-type-provider-zod';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError } from '../src/Errors/AppError.js';
import { recordDatabaseProcedure, runWithRequestDatabaseContext } from '../src/Database/RequestDatabaseContext.js';
import { handleApiError } from '../src/Middleware/ErrorHandler.js';

describe('database connection errors', () => {
  it('returns a clear 503 instead of exposing the socket error', async () => {
    const app = Fastify({ logger: false });
    app.setErrorHandler(handleApiError);
    app.get('/login', async () => {
      throw Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:3306'), {
        code: 'ECONNREFUSED',
      });
    });

    try {
      const response = await app.inject({ method: 'GET', url: '/login' });
      const body = response.json();

      expect(response.statusCode).toBe(503);
      expect(body).toMatchObject({
        success: false,
        message: 'No se pudo conectar con la base de datos. Verifica que MySQL esté iniciado y que el host y puerto sean correctos.',
        errors: [{ code: 'DATABASE_UNAVAILABLE' }],
      });
      expect(response.body).not.toContain('ECONNREFUSED');
    } finally {
      await app.close();
    }
  });

  it('includes safe execution context in structured application errors', async () => {
    const app = Fastify({ logger: false });
    app.setErrorHandler(handleApiError);
    app.get('/panel', async () => {
      throw new AppError('Panel execution failed.', {
        statusCode: 502,
        code: 'DASHBOARD_PANEL_EXECUTION_FAILED',
        context: {
          panelName: 'Teams Calls',
          procedureName: 'sp_dash_Teams_Calls',
          database: 'pozolito',
          parameters: [{ name: 'p_from', value: '2026-11-24' }],
        },
      });
    });

    try {
      const response = await app.inject({ method: 'GET', url: '/panel' });
      expect(response.statusCode).toBe(502);
      expect(response.json().errors[0]).toMatchObject({
        code: 'DASHBOARD_PANEL_EXECUTION_FAILED',
        context: {
          panelName: 'Teams Calls',
          procedureName: 'sp_dash_Teams_Calls',
          database: 'pozolito',
          parameters: [{ name: 'p_from', value: '2026-11-24' }],
        },
      });
    } finally {
      await app.close();
    }
  });

  it('adds database procedure diagnostics when response serialization fails', async () => {
    const app = Fastify({ logger: false });
    app.setErrorHandler(handleApiError);
    app.setSerializerCompiler(serializerCompiler);
    app.addHook('onRequest', (request, _reply, done) => {
      runWithRequestDatabaseContext(() => done());
    });
    app.get(
      '/panels/:panelGuid',
      {
        schema: {
          response: {
            200: z.object({ data: z.string() }),
          },
        },
      },
      async (request) => {
        recordDatabaseProcedure(
          { database: 'KindMetricsData', user: 'kindmetrics_api' },
          'sp_dashboard_panel_get',
          [String((request.params as { panelGuid: string }).panelGuid), 17],
        );
        return { data: 17 };
      },
    );

    try {
      const response = await app.inject({
        method: 'GET',
        url: '/panels/5b99d3d5-fd9c-47b6-9fa0-7ee86bd3a891',
      });
      expect(response.statusCode).toBe(500);
      expect(response.json()).toMatchObject({
        success: false,
        errors: [
          {
            code: 'RESPONSE_SCHEMA_MISMATCH',
            context: {
              database: 'KindMetricsData',
              databaseUser: 'kindmetrics_api',
              procedureName: 'sp_dashboard_panel_get',
              parameters: [
                { position: 1, type: 'STRING', value: '[REDACTED]' },
                { position: 2, type: 'NUMBER', value: '[REDACTED]' },
              ],
              validationIssues: [
                {
                  field: 'data',
                  message: expect.any(String),
                },
              ],
            },
          },
        ],
      });
      expect(response.body).not.toContain('5b99d3d5-fd9c-47b6-9fa0-7ee86bd3a891');
    } finally {
      await app.close();
    }
  });
});
