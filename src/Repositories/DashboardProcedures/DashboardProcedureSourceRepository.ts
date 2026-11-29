import type { RowDataPacket } from 'mysql2';
import type { CompanyContext } from '../../Models/Common.js';
import { dashboardProcedureSourcePool } from '../../Config/DatabaseConfig.js';
import {
  executeReadOnlyProcedureWithMetadata as executeProcedureWithMetadata,
  logDatabaseConnection,
} from '../../Database/SqlExecutor.js';
import type { ProcedureParameter } from '../CompanyDatabaseRepository.js';

export class DashboardProcedureSourceRepository {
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
