import { AsyncLocalStorage } from 'node:async_hooks';

export interface DatabaseParameterDiagnostic {
  position: number;
  type: 'STRING' | 'NUMBER' | 'NULL' | 'BINARY';
  value: '[REDACTED]';
}

export interface DatabaseOperationDiagnostic {
  database: string | null;
  databaseUser: string | null;
  procedureName: string;
  parameters: DatabaseParameterDiagnostic[];
}

interface RequestDatabaseContext {
  operations: DatabaseOperationDiagnostic[];
}

const requestDatabaseContext = new AsyncLocalStorage<RequestDatabaseContext>();

export function runWithRequestDatabaseContext<T>(callback: () => T): T {
  return requestDatabaseContext.run({ operations: [] }, callback);
}

export function recordDatabaseProcedure(
  connection: { database?: string; user?: string },
  procedureName: string,
  parameters: readonly (string | number | null | Buffer)[],
): void {
  const context = requestDatabaseContext.getStore();
  if (!context) return;

  context.operations.push({
    database: connection.database ?? null,
    databaseUser: connection.user ?? null,
    procedureName,
    parameters: parameters.map((value, index) => ({
      position: index + 1,
      type: Buffer.isBuffer(value)
        ? 'BINARY'
        : value === null
          ? 'NULL'
          : typeof value === 'number'
            ? 'NUMBER'
            : 'STRING',
      value: '[REDACTED]',
    })),
  });
  if (context.operations.length > 10) context.operations.shift();
}

export function getLastDatabaseOperation(): DatabaseOperationDiagnostic | undefined {
  return requestDatabaseContext.getStore()?.operations.at(-1);
}
