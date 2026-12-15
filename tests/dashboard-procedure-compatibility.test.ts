import { describe, expect, it } from 'vitest';
import { normalizeHourlyGroupBy } from '../src/Helpers/DashboardProcedureCompatibility.js';

describe('normalizeHourlyGroupBy', () => {
  it('groups by the full selected hourly bucket expression', () => {
    const sql = 'SELECT CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED) AS time FROM calls GROUP BY FLOOR(UNIX_TIMESTAMP(call_time) / 3600)';

    expect(normalizeHourlyGroupBy(sql)).toBe(
      'SELECT CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED) AS time FROM calls GROUP BY CAST(FLOOR(UNIX_TIMESTAMP(call_time) / 3600) * 3600 AS SIGNED)',
    );
  });

  it('supports qualified and quoted timestamp columns', () => {
    expect(normalizeHourlyGroupBy('GROUP BY FLOOR(UNIX_TIMESTAMP(c.`call_time`) / 3600)')).toBe(
      'GROUP BY CAST(FLOOR(UNIX_TIMESTAMP(c.`call_time`) / 3600) * 3600 AS SIGNED)',
    );
  });

  it('leaves other grouping expressions unchanged', () => {
    const sql = 'GROUP BY DATE(call_time)';
    expect(normalizeHourlyGroupBy(sql)).toBe(sql);
  });
});
