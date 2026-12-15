import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql from 'mysql2/promise';
import type { Connection, ConnectionOptions } from 'mysql2/promise';
import type { RowDataPacket } from 'mysql2';
import { AppError } from '../Errors/AppError.js';

const migrationFiles = [
  '0001-dashboards-schema.sql',
  '0002-dashboards-procedures.sql',
  '0003-dashboard-tabs-panels-schema.sql',
  '0004-dashboard-tabs-panels-procedures.sql',
  '0005-dashboard-tabs-seed-and-duplication.sql',
  '0006-dashboard-refresh-settings.sql',
  '0007-dashboard-procedure-catalog.sql',
  '0008-dashboard-panel-procedure-link.sql',
  '0009-dashboard-duplication-procedure-links.sql',
  '0010-dashboard-time-series.sql',
  '0011-dashboard-dummy-panels.sql',
  '0012-dashboard-procedure-id-auto-increment.sql',
  '0013-dashboard-tab-id-auto-increment.sql',
  '0017-dashboard-panel-create-half-row-position.sql',
  '01_Create_Data_Scopes.sql',
  '02_Initialize_Internal_Data_Scopes.sql',
];

export interface CompanyDatabaseInitializationConfig {
  database: string;
  username: string;
  password: string;
  scopeCode: string;
  scopeName: string;
}

type ConnectionFactory = (options: ConnectionOptions) => Promise<Connection>;

function getMigrationDirectory(): string {
  const candidates = [resolve(process.cwd(), 'DataBaseScripts'), resolve(dirname(fileURLToPath(import.meta.url)), '../../DataBaseScripts')];
  const directory = candidates.find((candidate) => migrationFiles.every((file) => existsSync(resolve(candidate, file))));
  if (!directory) {
    throw new AppError('No se encontraron los scripts para inicializar la base de la empresa.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_MIGRATIONS_UNAVAILABLE',
    });
  }
  return directory;
}

function connectionOptions(config: CompanyDatabaseInitializationConfig): ConnectionOptions {
  const host = process.env.DB_COMPANY_HOST?.trim();
  const port = Number(process.env.DB_COMPANY_PORT ?? 3306);
  const sslValue = (process.env.DB_COMPANY_SSL ?? 'false').toLowerCase();
  if (!host || !Number.isInteger(port) || port < 1 || port > 65_535 || !['true', 'false'].includes(sslValue)) {
    throw new AppError('La configuración de conexión a la base de la empresa es inválida.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_CONFIGURATION_INVALID',
    });
  }
  return {
    host,
    port,
    database: config.database,
    user: config.username,
    password: config.password,
    connectTimeout: 5_000,
    multipleStatements: false,
    ...(sslValue === 'true' ? { ssl: {} } : {}),
  };
}

export function splitSqlStatements(script: string): string[] {
  let delimiter = ';';
  let buffer = '';
  const statements: string[] = [];

  for (const line of stripSqlComments(script).split(/\r?\n/)) {
    const delimiterDirective = line.match(/^\s*DELIMITER\s+(\S+)\s*$/i);
    if (delimiterDirective) {
      const nextDelimiter = delimiterDirective[1];
      if (nextDelimiter) delimiter = nextDelimiter;
      continue;
    }

    buffer += `${line}\n`;
    let delimiterIndex = buffer.indexOf(delimiter);
    while (delimiterIndex >= 0) {
      const statement = buffer.slice(0, delimiterIndex).trim();
      if (statement) statements.push(statement);
      buffer = buffer.slice(delimiterIndex + delimiter.length);
      delimiterIndex = buffer.indexOf(delimiter);
    }
  }

  const remaining = buffer.trim();
  if (remaining) statements.push(remaining);
  return statements;
}

function stripSqlComments(script: string): string {
  let result = '';
  let quote: "'" | '"' | '`' | undefined;
  let lineComment = false;
  let blockComment = false;

  for (let index = 0; index < script.length; index += 1) {
    const character = script[index]!;
    const next = script[index + 1];

    if (lineComment) {
      if (character === '\n') {
        lineComment = false;
        result += character;
      }
      continue;
    }

    if (blockComment) {
      if (character === '*' && next === '/') {
        blockComment = false;
        index += 1;
      } else if (character === '\n') {
        result += character;
      }
      continue;
    }

    if (quote) {
      result += character;
      if (character === '\\' && quote !== '`' && next !== undefined) {
        result += next;
        index += 1;
      } else if (character === quote) {
        if (next === quote) {
          result += next;
          index += 1;
        } else {
          quote = undefined;
        }
      }
      continue;
    }

    if (character === "'" || character === '"' || character === '`') {
      quote = character;
      result += character;
    } else if (character === '-' && next === '-' && (script[index + 2] ?? '').trim() === '') {
      lineComment = true;
      index += 1;
    } else if (character === '#') {
      lineComment = true;
    } else if (character === '/' && next === '*') {
      blockComment = true;
      index += 1;
    } else {
      result += character;
    }
  }

  return result;
}

function triggerCreationStatement(statement: string): { name: string; sql: string } | undefined {
  const match = statement.match(/^\s*CREATE\s+TRIGGER\s+IF\s+NOT\s+EXISTS\s+(`(?:``|[^`])+`|[A-Za-z0-9_$]+)(?=\s|\()/i);
  if (!match?.[1]) return undefined;
  const name = match[1].startsWith('`') ? match[1].slice(1, -1).replaceAll('``', '`') : match[1];
  return {
    name,
    sql: statement.replace(/^(\s*CREATE\s+TRIGGER)\s+IF\s+NOT\s+EXISTS\b/i, '$1'),
  };
}

function migrationError(file: string, error: unknown): AppError {
  const source =
    error && typeof error === 'object' ? (error as { code?: unknown; errno?: unknown; sqlState?: unknown; sqlMessage?: unknown; message?: unknown }) : {};
  const databaseCode = typeof source.code === 'string' ? source.code : typeof source.errno === 'number' ? String(source.errno) : undefined;
  const databaseMessage = typeof source.sqlMessage === 'string' ? source.sqlMessage : typeof source.message === 'string' ? source.message : undefined;
  const details = [databaseCode, databaseMessage].filter(Boolean).join(': ');
  return new AppError(`No se pudo ejecutar la migración "${file}"${details ? ` (${details})` : ''}.`, {
    statusCode: 503,
    code: 'COMPANY_DATABASE_MIGRATION_FAILED',
    cause: error,
    context: {
      migration: file,
      ...(databaseCode ? { databaseErrorCode: databaseCode } : {}),
      ...(typeof source.sqlState === 'string' ? { databaseSqlState: source.sqlState } : {}),
      ...(databaseMessage ? { databaseErrorMessage: databaseMessage } : {}),
    },
  });
}

export class CompanyDatabaseInitializer {
  constructor(
    private readonly createConnection: ConnectionFactory = mysql.createConnection,
    private readonly migrationDirectory = getMigrationDirectory(),
  ) {}

  async initialize(config: CompanyDatabaseInitializationConfig): Promise<void> {
    const connection = await this.createConnection(connectionOptions(config));
    try {
      const [identityRows] = await connection.query<(RowDataPacket & { database_name: string | null; lower_case_table_names: number | string })[]>(
        'SELECT DATABASE() AS database_name, @@lower_case_table_names AS lower_case_table_names',
      );
      const selectedDatabase = identityRows[0]?.database_name;
      const lowerCaseTableNames = Number(identityRows[0]?.lower_case_table_names);
      const databaseMatches =
        selectedDatabase !== null &&
        selectedDatabase !== undefined &&
        (lowerCaseTableNames > 0 ? selectedDatabase.toLowerCase() === config.database.toLowerCase() : selectedDatabase === config.database);
      if (!databaseMatches) {
        throw new AppError(
          `La conexión seleccionó la base "${selectedDatabase ?? '(ninguna)'}" en lugar de "${config.database}". Verifica que DB_COMPANY_HOST y DB_COMPANY_PORT apunten al mismo servidor MySQL donde se creó la base.`,
          {
            statusCode: 503,
            code: 'COMPANY_DATABASE_INITIALIZATION_FAILED',
          },
        );
      }
      if (!config.scopeCode.trim() || config.scopeCode.length > 100 || !config.scopeName.trim() || config.scopeName.length > 150) {
        throw new AppError('La identidad de la empresa para crear su ámbito INTERNAL es inválida.', {
          statusCode: 503,
          code: 'COMPANY_DATABASE_INITIALIZATION_FAILED',
        });
      }

      for (const file of migrationFiles) {
        if (file === '02_Initialize_Internal_Data_Scopes.sql') {
          await connection.query('SET @data_scope_company_code = ?, @data_scope_company_name = ?', [config.scopeCode, config.scopeName]);
        }
        const script = await readFile(resolve(this.migrationDirectory, file), 'utf8');
        for (const statement of splitSqlStatements(script)) {
          const trigger = triggerCreationStatement(statement);
          try {
            if (trigger) {
              const [existingTriggers] = await connection.query<RowDataPacket[]>(
                'SELECT TRIGGER_NAME FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() AND TRIGGER_NAME = ? LIMIT 1',
                [trigger.name],
              );
              if (existingTriggers.length > 0) continue;
              await connection.query(trigger.sql);
            } else {
              await connection.query(statement);
            }
          } catch (error) {
            const databaseCode = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
            if (trigger && databaseCode === 'ER_BINLOG_CREATE_ROUTINE_NEED_SUPER') {
              console.warn('Skipping tenant data-scope trigger creation because MySQL requires SUPER privileges while binary logging is enabled.', {
                migration: file,
                trigger: trigger.name,
              });
              continue;
            }
            throw migrationError(file, error);
          }
        }
      }
    } finally {
      await connection.end();
    }
  }
}

export const companyDatabaseInitializer = new CompanyDatabaseInitializer();
