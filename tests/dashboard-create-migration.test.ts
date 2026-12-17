import { describe, expect, it, vi } from 'vitest';
import { MySqlDashboardRepository } from '../src/Repositories/Dashboards/MySqlDashboardRepository.js';
import type { KindTechDatabaseRepository } from '../src/Repositories/KindTechDatabaseRepository.js';

describe('MySqlDashboardRepository.create', () => {
  it('reports the dashboard id auto-increment migration when the table cannot generate ids', async () => {
    const database = {
      callCentralRows: vi.fn().mockRejectedValue({
        code: 'ER_NO_DEFAULT_FOR_FIELD',
        errno: 1364,
        sqlMessage: "Field 'id' doesn't have a default value",
      }),
    };
    const repository = new MySqlDashboardRepository(
      database as unknown as KindTechDatabaseRepository,
    );

    await expect(
      repository.create(
        {
          name: 'Dashboard',
          description: null,
          folderId: null,
          tags: [],
          refreshEnabled: true,
          refreshIntervalSeconds: 60,
        },
        1,
      ),
    ).rejects.toMatchObject({
      statusCode: 503,
      code: 'DASHBOARD_ID_MIGRATION_REQUIRED',
      message: expect.stringContaining(
        '0031-dashboard-id-auto-increment.sql',
      ),
    });
  });
});
