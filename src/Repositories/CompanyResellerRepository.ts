import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../Config/DatabaseConfig.js';
import type { CompanyResellerDto, CreateCompanyResellerInput, UpdateCompanyResellerInput } from '../Models/Companies/CompanyResellerDto.js';

interface ResellerRow extends RowDataPacket {
  guid: string;
  company_id: number | string;
  scope_type: 'INTERNAL' | 'RESELLER';
  name: string;
  created_at: Date | string;
  status: string;
}

function toDto(row: ResellerRow): CompanyResellerDto {
  return {
    guid: row.guid,
    company_id: Number(row.company_id),
    scope_type: row.scope_type,
    name: row.name,
    created_at: new Date(row.created_at).toISOString(),
    status: row.status.trim().toLowerCase() === 'inactivo' || row.status.toUpperCase() === 'INACTIVE' ? 'inactivo' : 'activo',
  };
}

export class CompanyResellerRepository {
  async list(companyId: number): Promise<CompanyResellerDto[] | null> {
    const [companyRows] = await pool.execute<(RowDataPacket & { id: number })[]>('SELECT id FROM companies WHERE id = ? LIMIT 1', [companyId]);
    if (!companyRows[0]) return null;

    const [rows] = await pool.execute<ResellerRow[]>(
      `SELECT guid, company_id, scope_type, name, created_at, status
       FROM data_scopes
       WHERE company_id = ?
       ORDER BY created_at DESC, name`,
      [companyId],
    );
    return rows.map(toDto);
  }

  async create(companyId: number, input: CreateCompanyResellerInput): Promise<CompanyResellerDto | null> {
    const connection = await pool.getConnection();
    try {
      const [companyRows] = await connection.execute<(RowDataPacket & { id: number })[]>('SELECT id FROM companies WHERE id = ? LIMIT 1', [companyId]);
      if (!companyRows[0]) return null;

      const guid = randomUUID();
      await connection.execute(
        `INSERT INTO data_scopes (guid, company_id, scope_type, name, status)
         VALUES (?, ?, ?, ?, ?)`,
        [guid, companyId, input.scope_type, input.name, input.status],
      );
      const [rows] = await connection.execute<ResellerRow[]>(
        `SELECT guid, company_id, scope_type, name, created_at, status
         FROM data_scopes WHERE guid = ? LIMIT 1`,
        [guid],
      );
      return rows[0] ? toDto(rows[0]) : null;
    } finally {
      connection.release();
    }
  }

  async update(companyId: number, resellerGuid: string, input: UpdateCompanyResellerInput): Promise<CompanyResellerDto | null> {
    const fields: string[] = [];
    const values: (string | null)[] = [];
    const mapping = {
      name: 'name',
      scope_type: 'scope_type',
      status: 'status',
    } as const;
    for (const [key, column] of Object.entries(mapping) as [keyof UpdateCompanyResellerInput, string][]) {
      if (key in input) {
        const value = input[key];
        if (value !== undefined) {
          fields.push(`${column} = ?`);
          values.push(value);
        }
      }
    }

    await pool.execute(
      `UPDATE data_scopes SET ${fields.join(', ')}
       WHERE company_id = ? AND guid = ?`,
      [...values, companyId, resellerGuid],
    );

    const [rows] = await pool.execute<ResellerRow[]>(
      `SELECT guid, company_id, scope_type, name, created_at, status
       FROM data_scopes
       WHERE company_id = ? AND guid = ?
       LIMIT 1`,
      [companyId, resellerGuid],
    );
    return rows[0] ? toDto(rows[0]) : null;
  }

  async delete(companyId: number, resellerGuid: string): Promise<boolean> {
    const [result] = await pool.execute(
      `DELETE FROM data_scopes
       WHERE company_id = ? AND guid = ?`,
      [companyId, resellerGuid],
    );
    return 'affectedRows' in result && result.affectedRows > 0;
  }
}
