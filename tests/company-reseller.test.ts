import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  companyResellerParamsSchema,
  companyResellerResponseSchema,
  createCompanyResellerSchema,
  updateCompanyResellerSchema,
} from '../src/Models/Companies/CompanyResellerDto.js';

describe('Company reseller contracts', () => {
  it('accepts reseller records with either scope type', () => {
    const result = createCompanyResellerSchema.safeParse({
      name: 'Distribuidor Norte',
      scope_type: 'RESELLER',
    });

    expect(result.success).toBe(true);
    if (result.success) expect(result.data.status).toBe('activo');
    expect(
      createCompanyResellerSchema.safeParse({
        name: 'Operación interna',
        scope_type: 'INTERNAL',
      }).success,
    ).toBe(true);
    expect(createCompanyResellerSchema.parse({ name: 'Reseller por defecto' }).scope_type).toBe('RESELLER');
    expect(
      createCompanyResellerSchema.safeParse({
        name: 'Reseller',
        contact: 'Este campo se retiró',
      }).success,
    ).toBe(false);
  });

  it('requires a valid company and reseller GUID for management routes', () => {
    expect(
      companyResellerParamsSchema.safeParse({
        companyId: '4',
        resellerGuid: '94e4562a-0f47-420f-963d-f137fa7b8858',
      }).success,
    ).toBe(true);
    expect(companyResellerParamsSchema.safeParse({ companyId: 'invalid' }).success).toBe(false);
  });

  it('requires at least one valid field when updating', () => {
    expect(updateCompanyResellerSchema.safeParse({ status: 'inactivo' }).success).toBe(true);
    expect(updateCompanyResellerSchema.safeParse({ scope_type: 'INTERNAL' }).success).toBe(true);
    expect(updateCompanyResellerSchema.safeParse({}).success).toBe(false);
  });

  it('distinguishes INTERNAL and RESELLER data scopes in API records', () => {
    const record = {
      guid: '94e4562a-0f47-420f-963d-f137fa7b8858',
      company_id: 1,
      scope_type: 'RESELLER',
      name: 'Distribuidor Norte',
      created_at: '2026-12-03T00:00:00.000Z',
      status: 'activo',
    };

    expect(companyResellerResponseSchema.safeParse(record).success).toBe(true);
    expect(
      companyResellerResponseSchema.safeParse({
        ...record,
        contact: null,
      }).success,
    ).toBe(false);
    expect(
      companyResellerResponseSchema.safeParse({
        ...record,
        scope_type: 'EXTERNAL',
      }).success,
    ).toBe(false);
    expect(
      companyResellerResponseSchema.safeParse({
        ...record,
        scope_type: 'INTERNAL',
      }).success,
    ).toBe(true);
  });

  it('removes only contact, email, and phone columns from data_scopes', () => {
    const migration = readFileSync('DataBaseScripts/0027-remove-data-scope-contact-fields.sql', 'utf8');

    for (const column of ['contact', 'email', 'phone']) {
      expect(migration).toContain(`DROP COLUMN \`${column}\``);
    }
    expect(migration).not.toContain('DROP COLUMN `name`');
    expect(migration).not.toContain('DROP COLUMN `status`');
  });
});
