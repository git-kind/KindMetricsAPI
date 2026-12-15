import type { RowDataPacket } from 'mysql2';
import type { CompanyContext } from '../../Models/Common.js';
import { dashboardProcedureSourcePool } from '../../Config/DatabaseConfig.js';
import {
  executeReadOnlyProcedureWithMetadata as executeProcedureWithMetadata,
  logDatabaseConnection,
} from '../../Database/SqlExecutor.js';
import type { ProcedureParameter } from '../CompanyDatabaseRepository.js';

export class DashboardProcedureSourceRepository {
  async getProcedureParameters(_company: CompanyContext, procedureName: string) {
    if (!/^sp_dash_[a-zA-Z0-9_]{1,112}$/.test(procedureName)) {
      throw new Error('Invalid dashboard procedure name');
    }
    const [rows] = await dashboardProcedureSourcePool.execute<RowDataPacket[]>(
      `SELECT PARAMETER_NAME AS parameter_name, DATA_TYPE AS data_type,
              PARAMETER_MODE AS parameter_mode, ORDINAL_POSITION AS ordinal_position
       FROM information_schema.PARAMETERS
       WHERE SPECIFIC_SCHEMA = DATABASE() AND SPECIFIC_NAME = ?
       ORDER BY ORDINAL_POSITION`,
      [procedureName],
    );
    return rows.map((row) => ({
      name: row.parameter_name == null ? '' : String(row.parameter_name),
      type: String(row.data_type).toLowerCase(),
      mode: row.parameter_mode == null ? 'IN' : String(row.parameter_mode).toUpperCase(),
      ordinalPosition: Number(row.ordinal_position),
    }));
  }

  async getProcedureDdl(_company: CompanyContext, procedureName: string): Promise<string | undefined> {
    if (!/^sp_dash_[a-zA-Z0-9_]{1,112}$/.test(procedureName)) {
      throw new Error('Invalid dashboard procedure name');
    }
    const quotedName = `\`${procedureName}\``;
    let rows: RowDataPacket[];
    try {
      [rows] = await dashboardProcedureSourcePool.query<RowDataPacket[]>(`SHOW CREATE PROCEDURE ${quotedName}`);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_SP_DOES_NOT_EXIST') {
        return undefined;
      }
      throw error;
    }
    const row = rows[0] as (RowDataPacket & { 'Create Procedure'?: unknown }) | undefined;
    return typeof row?.['Create Procedure'] === 'string' ? row['Create Procedure'] : undefined;
  }

  async logConnection(_company: CompanyContext, message: string, requestId?: string): Promise<void> {
    logDatabaseConnection(
      dashboardProcedureSourcePool,
      message,
      requestId ? { requestId } : {},
    );
  }

  async queryRows<T extends RowDataPacket>(
    _company: CompanyContext,
    sql: string,
    params: readonly ProcedureParameter[] = [],
  ): Promise<T[]> {
    const [rows] = await dashboardProcedureSourcePool.execute<T[]>(sql, [...params]);
    return rows;
  }

  async executeReadOnlyProcedureWithMetadata(
    _company: CompanyContext,
    procedure: string,
    params: readonly ProcedureParameter[],
    timeoutSeconds: number,
  ) {
    return executeProcedureWithMetadata(
      dashboardProcedureSourcePool,
      procedure,
      params,
      timeoutSeconds,
    );
  }
}
