import { describe, expect, it } from 'vitest';
import {
  createDashboardResourceSchema,
  replaceDashboardTabResourcesSchema,
  updateDashboardResourceSchema,
} from '../src/Models/Dashboards/DashboardResourceDto.js';

describe('dashboard resource DTOs', () => {
  it('accepts a table definition stored as original DDL', () => {
    const result = createDashboardResourceSchema.safeParse({
      type: 'TABLE',
      name: 'dashboard_calls',
      definition: {
        ddl: 'CREATE TABLE `dashboard_calls` (`id` BIGINT NOT NULL, PRIMARY KEY (`id`))',
      },
    });

    expect(result.success).toBe(true);
  });

  it('rejects table definitions that are not CREATE TABLE scripts', () => {
    const result = createDashboardResourceSchema.safeParse({
      type: 'TABLE',
      name: 'dashboard_calls',
      definition: { ddl: 'SELECT 1' },
    });

    expect(result.success).toBe(false);
  });

  it('keeps accepting legacy structured table definitions', () => {
    const result = createDashboardResourceSchema.safeParse({
      type: 'TABLE',
      name: 'dashboard_calls',
      definition: {
        fields: [
          { name: 'id', columnType: 'BIGINT UNSIGNED', nullable: false, primaryKey: true },
          { name: 'created_at', columnType: 'DATETIME(3)', nullable: false },
        ],
        indexes: [{ name: 'idx_created_at', columns: ['created_at'], unique: false }],
      },
    });

    expect(result.success).toBe(true);
  });

  it('rejects table indexes that reference missing fields', () => {
    const result = createDashboardResourceSchema.safeParse({
      type: 'TABLE',
      name: 'dashboard_calls',
      definition: {
        fields: [{ name: 'id', columnType: 'BIGINT', nullable: false }],
        indexes: [{ name: 'idx_missing', columns: ['missing'], unique: false }],
      },
    });

    expect(result.success).toBe(false);
  });

  it('accepts view and procedure scripts with optional sample output', () => {
    expect(
      createDashboardResourceSchema.safeParse({
        type: 'VIEW',
        name: 'vw_dashboard_calls',
        definition: { sql: 'CREATE VIEW vw_dashboard_calls AS SELECT 1 AS count' },
      }).success,
    ).toBe(true);
    expect(
      createDashboardResourceSchema.safeParse({
        type: 'PROCEDURE',
        name: 'sp_dash_calls',
        definition: {
          sql: 'BEGIN SELECT 1 AS count; END',
          parametersSchema: { schemaVersion: 1, parameters: [] },
          resultSchema: { schemaVersion: 1, columns: [{ name: 'count', type: 'INTEGER' }] },
          exampleOutput: [{ count: 1 }],
          executionTimeoutSeconds: 30,
        },
      }).success,
    ).toBe(true);
  });

  it('rejects malformed sample output', () => {
    const result = createDashboardResourceSchema.safeParse({
      type: 'PROCEDURE',
      name: 'sp_dash_calls',
      definition: {
        sql: 'CREATE PROCEDURE sp_dash_calls() BEGIN SELECT 1; END',
        parametersSchema: { schemaVersion: 1, parameters: [] },
        resultSchema: { schemaVersion: 1, columns: [] },
        exampleOutput: 'not-an-array',
      },
    });

    expect(result.success).toBe(false);
  });

  it('rejects definitions whose shape does not match the resource type', () => {
    expect(
      createDashboardResourceSchema.safeParse({
        type: 'VIEW',
        name: 'vw_invalid',
        definition: { fields: [{ name: 'id', columnType: 'INT' }] },
      }).success,
    ).toBe(false);
  });

  it('requires unique procedure resource GUIDs when assigning a tab', () => {
    const guid = '8d2b64aa-65b4-4c0f-a0dc-4535fd437e22';
    expect(replaceDashboardTabResourcesSchema.safeParse({ resourceGuids: [guid] }).success).toBe(true);
    expect(replaceDashboardTabResourcesSchema.safeParse({ resourceGuids: [guid, guid] }).success).toBe(false);
  });

  it('requires an expected version for resource updates', () => {
    expect(
      updateDashboardResourceSchema.safeParse({
        name: 'renamed_table',
        expectedVersion: 1,
      }).success,
    ).toBe(true);
    expect(updateDashboardResourceSchema.safeParse({ name: 'renamed_table' }).success).toBe(false);
  });
});
