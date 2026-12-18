import { AppError } from '../Errors/AppError.js';
import type { RowDataPacket } from 'mysql2';
import type { CompanyContext } from '../Models/Common.js';
import type { DashboardResponseDto } from '../Models/Dashboards/DashboardDto.js';
import { normalizeHourlyGroupBy } from '../Helpers/DashboardProcedureCompatibility.js';
import { CompanyDatabaseRepository } from '../Repositories/CompanyDatabaseRepository.js';
import { DashboardResourcesRepository } from '../Repositories/Dashboards/DashboardResourcesRepository.js';
import { MySqlDashboardRepository } from '../Repositories/Dashboards/MySqlDashboardRepository.js';
import { DashboardProcedureSourceRepository } from '../Repositories/DashboardProcedures/DashboardProcedureSourceRepository.js';

type DashboardResource = Awaited<ReturnType<DashboardResourcesRepository['listForDashboardId']>>[number];
type ResourceKind = 'TABLE' | 'VIEW' | 'PROCEDURE';
type ExistingKind = ResourceKind | 'FUNCTION';
type ResourceDefinition = Record<string, unknown>;
type ExistingObject = RowDataPacket & { table_name: string; table_type: string };
type ExistingColumn = RowDataPacket & { table_name: string; column_name: string };
type ExistingRoutine = RowDataPacket & { routine_name: string; routine_type: string };

export interface DashboardAssignmentResult {
  created: Record<Lowercase<ResourceKind>, number>;
  updated: Record<Lowercase<ResourceKind>, number>;
  skipped: Record<Lowercase<ResourceKind>, number>;
  failures: Array<{ type: ResourceKind; name: string; message: string }>;
}

interface DashboardCatalog {
  get(guid: string, includeInactive: boolean): Promise<unknown>;
  listDashboards(page: number, pageSize: number): Promise<{ dashboards: DashboardResponseDto[]; total: number }>;
  listResourcesForDashboard(company: CompanyContext, dashboardId: number): Promise<DashboardResource[]>;
}

interface CompanyDatabase {
  queryRows<T extends RowDataPacket>(company: CompanyContext, sql: string, params?: readonly (string | number | null | Buffer)[]): Promise<T[]>;
  executeDdl(company: CompanyContext, sql: string): Promise<void>;
  executeProcedureDdl(company: CompanyContext, sql: string): Promise<void>;
  getProcedureDdl(company: CompanyContext, procedureName: string): Promise<string | undefined>;
}

interface ProcedureSource {
  getProcedureParameters(company: CompanyContext, procedureName: string): Promise<Array<{ name: string; type: string; mode: string; ordinalPosition: number }>>;
  getProcedureDdl(company: CompanyContext, procedureName: string): Promise<string | undefined>;
}

const catalogContext: CompanyContext = {
  id: 0,
  guid: '00000000-0000-4000-8000-000000000000',
  code: 'k1ndt3ch',
};

const resourceOrder: Record<ResourceKind, number> = {
  TABLE: 0,
  VIEW: 1,
  PROCEDURE: 2,
};

function invalidDefinition(resource: DashboardResource): AppError {
  return new AppError(`La definición central del recurso "${resource.name}" no es válida para copiarla.`, {
    statusCode: 409,
    code: 'DASHBOARD_ASSIGNMENT_RESOURCE_DEFINITION_INVALID',
  });
}

function missingDependencyError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const source = error as { code?: unknown; errno?: unknown };
  return source.code === 'ER_NO_SUCH_TABLE' || source.errno === 1146;
}

function resourceCreationError(resource: DashboardResource, error: unknown): AppError {
  const source = error && typeof error === 'object' ? (error as { code?: unknown; sqlMessage?: unknown; message?: unknown }) : {};
  const code = typeof source.code === 'string' ? source.code : 'MYSQL_ERROR';
  const detail =
    typeof source.sqlMessage === 'string' ? source.sqlMessage : typeof source.message === 'string' ? source.message : 'Error no especificado por MySQL.';
  return new AppError(`No se pudo crear el recurso ${resource.type} "${resource.name}" en la base de la empresa. MySQL (${code}): ${detail}`, {
    statusCode: 503,
    code: 'DASHBOARD_ASSIGNMENT_RESOURCE_CREATE_FAILED',
    cause: error,
  });
}

function splitSqlList(value: string): string[] {
  const items: string[] = [];
  let start = 0;
  let depth = 0;
  let quote: "'" | '"' | '`' | undefined;
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!;
    if (quote) {
      if (character === '\\' && quote !== '`') {
        index += 1;
      } else if (character === quote) {
        if (value[index + 1] === quote) index += 1;
        else quote = undefined;
      }
      continue;
    }
    if (character === "'" || character === '"' || character === '`') {
      quote = character;
    } else if (character === '(') {
      depth += 1;
    } else if (character === ')') {
      depth -= 1;
    } else if (character === ',' && depth === 0) {
      items.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  items.push(value.slice(start).trim());
  return items.filter(Boolean);
}

function procedureSignatureParameterNames(ddl: string): string[] {
  const procedure =
    /^\s*CREATE\s+(?:DEFINER\s*=\s*(?:`[^`]*`@`[^`]*`|'[^']*'@'[^']*'|[^\s]+)\s+)?PROCEDURE\s+((?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*))?)(?=\s*\()/i.exec(
      ddl,
    );
  if (!procedure) return [];
  const openIndex = ddl.indexOf('(', procedure.index + procedure[0].length);
  if (openIndex < 0) return [];

  let depth = 1;
  let quote: "'" | '"' | '`' | undefined;
  let closeIndex = -1;
  for (let index = openIndex + 1; index < ddl.length; index += 1) {
    const character = ddl[index]!;
    if (quote) {
      if (character === '\\' && quote !== '`') index += 1;
      else if (character === quote) {
        if (ddl[index + 1] === quote) index += 1;
        else quote = undefined;
      }
    } else if (character === "'" || character === '"' || character === '`') quote = character;
    else if (character === '(') depth += 1;
    else if (character === ')') {
      depth -= 1;
      if (depth === 0) {
        closeIndex = index;
        break;
      }
    }
  }
  if (closeIndex < 0) return [];

  return splitSqlList(ddl.slice(openIndex + 1, closeIndex)).flatMap((parameter) => {
    const match = /^\s*(?:(?:IN|OUT|INOUT)\s+)?(?:`((?:``|[^`])+)`|([A-Za-z][A-Za-z0-9_$]*))\s+/i.exec(parameter);
    const name = match?.[1]?.replaceAll('``', '`') ?? match?.[2];
    return name ? [name] : [];
  });
}

function procedureBody(ddl: string): string | undefined {
  const procedure =
    /^\s*CREATE\s+(?:DEFINER\s*=\s*(?:`[^`]*`@`[^`]*`|'[^']*'@'[^']*'|[^\s]+)\s+)?PROCEDURE\s+((?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*))?)(?=\s*\()/i.exec(
      ddl,
    );
  if (!procedure) return undefined;
  const openIndex = ddl.indexOf('(', procedure.index + procedure[0].length);
  if (openIndex < 0) return undefined;

  let depth = 1;
  let quote: "'" | '"' | '`' | undefined;
  for (let index = openIndex + 1; index < ddl.length; index += 1) {
    const character = ddl[index]!;
    if (quote) {
      if (character === '\\' && quote !== '`') index += 1;
      else if (character === quote) {
        if (ddl[index + 1] === quote) index += 1;
        else quote = undefined;
      }
    } else if (character === "'" || character === '"' || character === '`') quote = character;
    else if (character === '(') depth += 1;
    else if (character === ')') {
      depth -= 1;
      if (depth === 0) return ddl.slice(index + 1);
    }
  }
  return undefined;
}

function usesScopeParameterInProcedureBody(ddl: string): boolean {
  return /\bp_scope_id\b/i.test(procedureBody(ddl) ?? '');
}

function tableColumnDefinitions(ddl: string): Array<{ name: string; definition: string }> {
  const match = /^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*)\s*\.\s*)?(?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*)\s*\(/i.exec(
    ddl,
  );
  if (!match) return [];
  const openIndex = match[0].lastIndexOf('(');
  let depth = 1;
  let quote: "'" | '"' | '`' | undefined;
  let closeIndex = -1;
  for (let index = openIndex + 1; index < ddl.length; index += 1) {
    const character = ddl[index]!;
    if (quote) {
      if (character === '\\' && quote !== '`') {
        index += 1;
      } else if (character === quote) {
        if (ddl[index + 1] === quote) index += 1;
        else quote = undefined;
      }
      continue;
    }
    if (character === "'" || character === '"' || character === '`') quote = character;
    else if (character === '(') depth += 1;
    else if (character === ')' && --depth === 0) {
      closeIndex = index;
      break;
    }
  }
  if (closeIndex < 0) return [];

  const definitions: Array<{ name: string; definition: string }> = [];
  for (const clause of splitSqlList(ddl.slice(openIndex + 1, closeIndex))) {
    if (/^(?:PRIMARY|UNIQUE|KEY|INDEX|CONSTRAINT|FOREIGN|CHECK|FULLTEXT|SPATIAL)\b/i.test(clause)) continue;
    const column = /^\s*(`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*)\s+([\s\S]+)$/.exec(clause);
    if (!column?.[1] || !column[2]) continue;
    definitions.push({ name: unquoteIdentifier(column[1]), definition: clause.trim() });
  }
  return definitions;
}

function addDataScopeColumn(ddl: string): string {
  if (tableColumnDefinitions(ddl).some((column) => column.name.toLowerCase() === 'data_scope_id')) return ddl;
  const updated = ddl.replace(/\)(\s*(?:ENGINE\b|DEFAULT\s+CHARSET\b|CHARSET\b|COLLATE\b|;?\s*$))/i, ', `data_scope_id` BIGINT UNSIGNED NULL DEFAULT NULL)$1');
  if (updated === ddl) throw new Error('No se pudo agregar data_scope_id a la definición de la tabla.');
  return updated;
}

function procedureScopeReferences(sql: string, tableResourceNames: Set<string>): { sql: string; tableNames: Set<string> } {
  const aliases = new Map<string, string>();
  const tableReferences: Array<{ index: number; alias: string; tableName: string }> = [];
  const tableReferencePattern =
    /\b(?:FROM|JOIN)\s+(?:(?:`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*)\s*\.\s*)?(`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*)(?:\s+(?:AS\s+)?(`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*))?/gi;
  const reservedWords = new Set([
    'where',
    'join',
    'left',
    'right',
    'inner',
    'outer',
    'cross',
    'on',
    'using',
    'group',
    'order',
    'limit',
    'union',
    'having',
    'set',
    'values',
    'when',
    'then',
    'else',
    'end',
    'into',
    'for',
    'as',
  ]);
  for (const match of sql.matchAll(tableReferencePattern)) {
    const tableName = match[1] ? sqlIdentifier(match[1]).toLowerCase() : undefined;
    const explicitAlias = match[2] ? sqlIdentifier(match[2]).toLowerCase() : undefined;
    const alias = explicitAlias && !reservedWords.has(explicitAlias) ? explicitAlias : tableName;
    if (tableName && alias) {
      aliases.set(alias, tableName);
      tableReferences.push({ index: match.index ?? 0, alias, tableName });
    }
  }

  const scopedAliases = new Map<string, string>();
  const scopeReferencePattern = /(`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*)\s*\.\s*`?scope_id`?/gi;
  for (const match of sql.matchAll(scopeReferencePattern)) {
    const alias = match[1] ? sqlIdentifier(match[1]).toLowerCase() : undefined;
    const tableName = alias ? aliases.get(alias) : undefined;
    if (alias && tableName && tableResourceNames.has(tableName)) scopedAliases.set(alias, tableName);
  }

  const selectPositions = [...sql.matchAll(/\bSELECT\b/gi)].map((match) => match.index ?? 0);
  const unqualifiedScopeAliases = new Map<number, string>();
  const unqualifiedScopeReferencePattern = /(^|[^A-Za-z0-9_.$])`?scope_id`?(?=\s*=)/gi;
  for (const match of sql.matchAll(unqualifiedScopeReferencePattern)) {
    const index = (match.index ?? 0) + (match[1]?.length ?? 0);
    let selectIndex = -1;
    for (const position of selectPositions) {
      if (position >= index) break;
      selectIndex = position;
    }
    if (selectIndex < 0) continue;

    const references = tableReferences.filter((reference) => reference.index > selectIndex && reference.index < index);
    if (references.length !== 1) continue;

    const reference = references[0]!;
    if (!tableResourceNames.has(reference.tableName)) continue;
    scopedAliases.set(reference.alias, reference.tableName);
    unqualifiedScopeAliases.set(index, reference.alias);
  }

  let adaptedSql = sql.replace(unqualifiedScopeReferencePattern, (match, prefix: string, offset: number) => {
    const alias = unqualifiedScopeAliases.get(offset + prefix.length);
    return alias ? `${prefix}\`${alias}\`.\`data_scope_id\`` : match;
  });
  for (const alias of scopedAliases.keys()) {
    const escapedAlias = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    adaptedSql = adaptedSql.replace(new RegExp(`((?:\`${escapedAlias}\`|\\b${escapedAlias}\\b)\\s*\\.\\s*)\`?scope_id\`?`, 'gi'), '$1`data_scope_id`');
  }
  adaptedSql = normalizeHourlyGroupBy(adaptedSql);
  return { sql: adaptedSql, tableNames: new Set(scopedAliases.values()) };
}

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function sqlIdentifier(value: string): string {
  return value.startsWith('`') && value.endsWith('`') ? value.slice(1, -1).replaceAll('``', '`') : value;
}

function viewDependencies(sql: string): Set<string> {
  const sanitizedSql = sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/#[^\r\n]*/g, ' ')
    .replace(/'(?:''|\\.|[^'])*'/g, "''")
    .replace(/"(?:""|\\.|[^"])*"/g, '""');
  const cteNames = new Set<string>();
  const withPattern = /\bWITH\s+(?:RECURSIVE\s+)?/gi;
  for (const withMatch of sanitizedSql.matchAll(withPattern)) {
    let position = (withMatch.index ?? 0) + withMatch[0].length;
    while (position < sanitizedSql.length) {
      const nameMatch = /^\s*(`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*)\s+AS\s*\(/i.exec(sanitizedSql.slice(position));
      if (!nameMatch) break;
      const name = nameMatch[1];
      if (name) cteNames.add(sqlIdentifier(name).toLowerCase());
      position += nameMatch[0].length;

      let depth = 1;
      while (position < sanitizedSql.length && depth > 0) {
        if (sanitizedSql[position] === '(') depth += 1;
        if (sanitizedSql[position] === ')') depth -= 1;
        position += 1;
      }
      if (depth !== 0) break;
      const separator = /^\s*,/.exec(sanitizedSql.slice(position));
      if (!separator) break;
      position += separator[0].length;
    }
  }

  const dependencies = new Set<string>();
  const referencePattern = /\b(?:FROM|JOIN)\s+(?:(?:`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*)\s*\.\s*)?(`(?:``|[^`])+`|[A-Za-z][A-Za-z0-9_$]*)/gi;
  for (const match of sanitizedSql.matchAll(referencePattern)) {
    const rawName = match[1];
    if (!rawName) continue;
    const name = sqlIdentifier(rawName).toLowerCase();
    if (!cteNames.has(name)) dependencies.add(name);
  }
  return dependencies;
}

function definitionObject(resource: DashboardResource): ResourceDefinition {
  let definition: unknown = resource.definition;
  if (typeof definition === 'string') {
    try {
      definition = JSON.parse(definition) as unknown;
    } catch {
      throw invalidDefinition(resource);
    }
  }
  if (typeof definition !== 'object' || definition === null || Array.isArray(definition)) {
    throw invalidDefinition(resource);
  }
  return definition as ResourceDefinition;
}

function escapedIdentifier(identifier: string): string {
  return `\`${identifier.replaceAll('`', '``')}\``;
}

function unquoteIdentifier(identifier: string): string {
  const trimmed = identifier.trim();
  if (trimmed.startsWith('`') && trimmed.endsWith('`')) {
    return trimmed.slice(1, -1).replaceAll('``', '`');
  }
  return trimmed;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_$]{0,127}$/.test(value);
}

function structuredTableDdl(resource: DashboardResource, definition: ResourceDefinition): string {
  if (!/^[A-Za-z][A-Za-z0-9_$]{0,127}$/.test(resource.name) || !Array.isArray(definition.fields) || definition.fields.length === 0) {
    throw invalidDefinition(resource);
  }
  const fieldNames = new Set<string>();
  const columns = definition.fields.map((field) => {
    if (typeof field !== 'object' || field === null || Array.isArray(field)) throw invalidDefinition(resource);
    const value = field as Record<string, unknown>;
    if (
      !validIdentifier(value.name) ||
      typeof value.columnType !== 'string' ||
      !/^[A-Za-z][A-Za-z0-9]*(?:\(\d+(?:,\s*\d+)?\))?(?:\s+UNSIGNED)?$/i.test(value.columnType) ||
      fieldNames.has(value.name.toLowerCase())
    ) {
      throw invalidDefinition(resource);
    }
    fieldNames.add(value.name.toLowerCase());
    const parts = [escapedIdentifier(value.name), value.columnType];
    if (value.nullable === false) parts.push('NOT NULL');
    if (Object.hasOwn(value, 'defaultValue')) {
      const defaultValue = value.defaultValue;
      if (defaultValue === null) parts.push('DEFAULT NULL');
      else if (typeof defaultValue === 'string') {
        parts.push(`DEFAULT '${defaultValue.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`);
      } else if (typeof defaultValue === 'number' && Number.isFinite(defaultValue)) {
        parts.push(`DEFAULT ${defaultValue}`);
      } else if (typeof defaultValue === 'boolean') {
        parts.push(`DEFAULT ${defaultValue ? 1 : 0}`);
      } else {
        throw invalidDefinition(resource);
      }
    }
    if (value.autoIncrement === true) parts.push('AUTO_INCREMENT');
    return parts.join(' ');
  });
  const primaryKeys = definition.fields.flatMap((field) => {
    if (typeof field !== 'object' || field === null || Array.isArray(field)) throw invalidDefinition(resource);
    const value = field as Record<string, unknown>;
    if (value.primaryKey !== true) return [];
    if (!validIdentifier(value.name)) throw invalidDefinition(resource);
    return [escapedIdentifier(value.name)];
  });
  if (primaryKeys.length) columns.push(`PRIMARY KEY (${primaryKeys.join(', ')})`);

  if (definition.indexes !== undefined) {
    if (!Array.isArray(definition.indexes)) throw invalidDefinition(resource);
    for (const index of definition.indexes) {
      if (typeof index !== 'object' || index === null || Array.isArray(index)) throw invalidDefinition(resource);
      const value = index as Record<string, unknown>;
      if (
        !validIdentifier(value.name) ||
        !Array.isArray(value.columns) ||
        value.columns.length === 0 ||
        !value.columns.every((column) => validIdentifier(column) && fieldNames.has(column.toLowerCase()))
      ) {
        throw invalidDefinition(resource);
      }
      const columnsSql = value.columns.map((column) => escapedIdentifier(column as string)).join(', ');
      columns.push(`${value.unique === true ? 'UNIQUE ' : ''}KEY ${escapedIdentifier(value.name)} (${columnsSql})`);
    }
  }
  return `CREATE TABLE IF NOT EXISTS ${escapedIdentifier(resource.name)} (${columns.join(', ')}) ENGINE=InnoDB`;
}

function stripTerminatingSemicolon(sql: string): string {
  const trimmed = sql.trim();
  if (trimmed.endsWith(';')) return trimmed.slice(0, -1).trimEnd();
  return trimmed;
}

function normalizedTableDdl(resource: DashboardResource, definition: ResourceDefinition): string {
  if (definition.ddl === undefined) return structuredTableDdl(resource, definition);
  if (!/^[A-Za-z][A-Za-z0-9_$]{0,127}$/.test(resource.name)) throw invalidDefinition(resource);
  if (typeof definition.ddl !== 'string') throw invalidDefinition(resource);
  const ddl = stripTerminatingSemicolon(definition.ddl);
  if (ddl.includes(';')) throw invalidDefinition(resource);
  const match = ddl.match(/^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*))?)/i);
  if (!match?.[1]) throw invalidDefinition(resource);
  const sourceName = unquoteIdentifier(match[1].split('.').at(-1) ?? '');
  if (sourceName.toLowerCase() !== resource.name.toLowerCase()) throw invalidDefinition(resource);
  return `CREATE TABLE IF NOT EXISTS ${escapedIdentifier(resource.name)}${ddl.slice(match[0].length)}`;
}

function normalizedViewDdl(resource: DashboardResource, definition: ResourceDefinition): string {
  if (typeof definition.sql !== 'string') throw invalidDefinition(resource);
  const sql = stripTerminatingSemicolon(definition.sql);
  if (sql.includes(';')) throw invalidDefinition(resource);
  const match = sql.match(
    /^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:ALGORITHM\s*=\s*(?:UNDEFINED|MERGE|TEMPTABLE)\s+)?(?:DEFINER\s*=\s*(?:`[^`]*`@`[^`]*`|'[^']*'@'[^']*'|[^\s]+)\s+)?(?:SQL\s+SECURITY\s+(?:DEFINER|INVOKER)\s+)?VIEW\s+((?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*))?)\s+AS\s+([\s\S]+)$/i,
  );
  if (!match?.[1] || !match[2] || !/^(?:SELECT|WITH)\b/i.test(match[2].trim())) {
    throw invalidDefinition(resource);
  }
  const sourceName = unquoteIdentifier(match[1].split('.').at(-1) ?? '');
  if (sourceName.toLowerCase() !== resource.name.toLowerCase()) throw invalidDefinition(resource);
  return `CREATE VIEW ${escapedIdentifier(resource.name)} AS ${match[2].trim()}`;
}

function normalizedProcedureDdl(resource: DashboardResource, ddl: string): string {
  if (!/^sp_dash_[a-zA-Z0-9_]{1,112}$/.test(resource.name)) throw invalidDefinition(resource);
  const withoutDefiner = ddl.replace(/^(\s*CREATE\s+)DEFINER\s*=\s*(?:`[^`]*`@`[^`]*`|'[^']*'@'[^']*'|[^\s]+)\s+/i, '$1');
  const match = withoutDefiner.match(/^\s*CREATE\s+PROCEDURE\s+((?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*)(?:\s*\.\s*(?:`[^`]+`|[A-Za-z][A-Za-z0-9_$]*))?)(?=\s*\()/i);
  if (!match?.[1]) throw invalidDefinition(resource);
  const sourceName = unquoteIdentifier(match[1].split('.').at(-1) ?? '');
  if (sourceName.toLowerCase() !== resource.name.toLowerCase()) throw invalidDefinition(resource);
  const start = match.index ?? 0;
  const nameOffset = match[0].lastIndexOf(match[1]);
  return `${withoutDefiner.slice(0, start + nameOffset)}${escapedIdentifier(resource.name)}${withoutDefiner.slice(start + nameOffset + match[1].length)}`.trim();
}

function procedureDefinitionDdl(resource: DashboardResource, definition: ResourceDefinition): string | undefined {
  if (typeof definition.sql !== 'string') return undefined;
  if (/^\s*CREATE\s+(?:DEFINER\s*=\s*(?:`[^`]*`@`[^`]*`|'[^']*'@'[^']*'|[^\s]+)\s+)?PROCEDURE\b/i.test(definition.sql)) {
    return normalizedProcedureDdl(resource, definition.sql);
  }
  if (!/^sp_dash_[a-zA-Z0-9_]{1,112}$/.test(resource.name)) throw invalidDefinition(resource);

  const parametersSchema = definition.parametersSchema;
  if (
    typeof parametersSchema !== 'object' ||
    parametersSchema === null ||
    Array.isArray(parametersSchema) ||
    !Array.isArray((parametersSchema as Record<string, unknown>).parameters)
  ) {
    return undefined;
  }

  const parameterTypes: Record<string, string> = {
    STRING: 'VARCHAR(255)',
    NUMBER: 'DECIMAL(18,6)',
    INTEGER: 'BIGINT',
    BOOLEAN: 'TINYINT(1)',
    DATE: 'DATE',
    DATETIME: 'DATETIME',
  };
  const parameters = (parametersSchema as { parameters: unknown[] }).parameters.map((parameter) => {
    if (typeof parameter !== 'object' || parameter === null || Array.isArray(parameter)) throw invalidDefinition(resource);
    const value = parameter as Record<string, unknown>;
    if (
      typeof value.name !== 'string' ||
      !/^p_[a-z][a-z0-9_]{0,62}$/.test(value.name) ||
      typeof value.type !== 'string' ||
      !Object.hasOwn(parameterTypes, value.type)
    ) {
      throw invalidDefinition(resource);
    }
    return `IN ${escapedIdentifier(value.name)} ${parameterTypes[value.type]}`;
  });
  const body = definition.sql.trim();
  if (!body) throw invalidDefinition(resource);
  return `CREATE PROCEDURE ${escapedIdentifier(resource.name)}(${parameters.join(', ')}) ${body}`;
}

function resourceDefinitionDdl(resource: DashboardResource, definition: ResourceDefinition): string | undefined {
  if (resource.type === 'TABLE') return normalizedTableDdl(resource, definition);
  if (resource.type === 'VIEW') return normalizedViewDdl(resource, definition);
  if (resource.type === 'PROCEDURE') return procedureDefinitionDdl(resource, definition);
  return undefined;
}

function existingObjectType(value: string): ResourceKind | undefined {
  if (value === 'BASE TABLE') return 'TABLE';
  if (value === 'VIEW') return 'VIEW';
  if (value === 'PROCEDURE') return 'PROCEDURE';
  return undefined;
}

export class DashboardAssignmentService {
  constructor(
    private readonly catalog: DashboardCatalog = new (class implements DashboardCatalog {
      private readonly dashboardRepository = new MySqlDashboardRepository();
      private readonly resourceRepository = new DashboardResourcesRepository();
      listDashboards(page: number, pageSize: number) {
        return this.dashboardRepository.list(
          {
            page,
            pageSize,
            sortBy: 'name',
            sortDirection: 'ASC',
          },
          true,
        );
      }
      get(guid: string, includeInactive: boolean) {
        return this.dashboardRepository.get(guid, includeInactive);
      }
      listResourcesForDashboard(company: CompanyContext, dashboardId: number) {
        return this.resourceRepository.listForDashboardId(company, dashboardId);
      }
    })(),
    private readonly companyDatabase: CompanyDatabase = new CompanyDatabaseRepository(),
    private readonly procedureSource: ProcedureSource = new DashboardProcedureSourceRepository(),
  ) {}

  async assign(company: CompanyContext, dashboardGuid: string): Promise<DashboardAssignmentResult> {
    this.assertTargetCompany(company);
    const dashboard = await this.catalog.get(dashboardGuid, true);
    if (!dashboard || typeof dashboard !== 'object' || !('id' in dashboard) || !Number.isSafeInteger(Number(dashboard.id))) {
      throw new AppError('El Dashboard solicitado no existe.', {
        statusCode: 404,
        code: 'DASHBOARD_NOT_FOUND',
      });
    }

    return this.copyDashboardResources(company, Number(dashboard.id));
  }

  async assignAll(company: CompanyContext): Promise<DashboardAssignmentResult> {
    this.assertTargetCompany(company);
    const result: DashboardAssignmentResult = {
      created: { table: 0, view: 0, procedure: 0 },
      updated: { table: 0, view: 0, procedure: 0 },
      skipped: { table: 0, view: 0, procedure: 0 },
      failures: [],
    };
    const pageSize = 100;
    let page = 1;
    let total = 0;

    do {
      const batch = await this.catalog.listDashboards(page, pageSize);
      total = batch.total;
      for (const dashboard of batch.dashboards) {
        if (dashboard.status !== 'ACTIVE') continue;
        const assigned = await this.copyDashboardResources(company, dashboard.id);
        for (const kind of ['table', 'view', 'procedure'] as const) {
          result.created[kind] += assigned.created[kind];
          result.updated[kind] += assigned.updated[kind];
          result.skipped[kind] += assigned.skipped[kind];
        }
        result.failures.push(...assigned.failures);
      }
      page += 1;
    } while ((page - 1) * pageSize < total);

    return result;
  }

  private assertTargetCompany(company: CompanyContext): void {
    if (!company.code || company.code.toLowerCase() === 'k1ndt3ch') {
      throw new AppError('Selecciona una empresa válida para asignar el Dashboard.', {
        statusCode: 400,
        code: 'DASHBOARD_ASSIGNMENT_TARGET_INVALID',
      });
    }
  }

  private async copyDashboardResources(company: CompanyContext, dashboardId: number): Promise<DashboardAssignmentResult> {
    const resources = await this.catalog.listResourcesForDashboard(catalogContext, dashboardId);
    const created: DashboardAssignmentResult['created'] = { table: 0, view: 0, procedure: 0 };
    const updated: DashboardAssignmentResult['updated'] = { table: 0, view: 0, procedure: 0 };
    const skipped: DashboardAssignmentResult['skipped'] = { table: 0, view: 0, procedure: 0 };
    const failures: DashboardAssignmentResult['failures'] = [];
    const [tablesAndViews, columns, routines] = await Promise.all([
      this.companyDatabase.queryRows<ExistingObject>(
        company,
        `SELECT TABLE_NAME AS table_name, TABLE_TYPE AS table_type
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE()`,
      ),
      this.companyDatabase.queryRows<ExistingColumn>(
        company,
        `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE()`,
      ),
      this.companyDatabase.queryRows<ExistingRoutine>(
        company,
        `SELECT ROUTINE_NAME AS routine_name, ROUTINE_TYPE AS routine_type
         FROM information_schema.ROUTINES
         WHERE ROUTINE_SCHEMA = DATABASE()`,
      ),
    ]);
    const existing = new Map<string, ExistingKind>();
    const existingColumns = new Map<string, Set<string>>();
    for (const object of tablesAndViews) {
      const kind = existingObjectType(object.table_type);
      if (kind) existing.set(object.table_name.toLowerCase(), kind);
    }
    for (const routine of routines) {
      if (routine.routine_type === 'PROCEDURE' || routine.routine_type === 'FUNCTION') {
        existing.set(routine.routine_name.toLowerCase(), routine.routine_type);
      }
    }
    for (const column of columns) {
      const tableName = column.table_name.toLowerCase();
      const tableColumns = existingColumns.get(tableName) ?? new Set<string>();
      tableColumns.add(column.column_name.toLowerCase());
      existingColumns.set(tableName, tableColumns);
    }

    const orderedResources = [...resources].sort((left, right) => resourceOrder[left.type] - resourceOrder[right.type]);
    const dashboardResourceNames = new Set(orderedResources.map((resource) => resource.name.toLowerCase()));
    const tableResourceNames = new Set(orderedResources.filter((resource) => resource.type === 'TABLE').map((resource) => resource.name.toLowerCase()));
    const companyScopedTableNames = new Set(tableResourceNames);
    for (const [tableName, columnsForTable] of existingColumns) {
      if (columnsForTable.has('data_scope_id') && !columnsForTable.has('scope_id')) {
        companyScopedTableNames.add(tableName);
      }
    }
    const scopedTableNames = new Set<string>();
    const procedureDdls = new Map<string, string>();
    const procedureDefinitionErrors = new Map<string, unknown>();
    for (const resource of orderedResources) {
      if (resource.type !== 'PROCEDURE') continue;
      try {
        const definition = definitionObject(resource);
        const ddl = await this.resolveProcedureDdl(resource, definition);
        const scopeReferences = procedureScopeReferences(ddl, companyScopedTableNames);
        procedureDdls.set(resource.name.toLowerCase(), scopeReferences.sql);
        for (const tableName of scopeReferences.tableNames) {
          scopedTableNames.add(tableName);
        }
      } catch (error) {
        procedureDefinitionErrors.set(resource.name.toLowerCase(), error);
      }
    }
    const pending: Array<{ resource: DashboardResource; ddl: string }> = [];
    for (const resource of orderedResources) {
      try {
        const key = resource.name.toLowerCase();
        const alreadyExists = existing.get(key);
        const skippedKey = resource.type.toLowerCase() as Lowercase<ResourceKind>;
        const definition = definitionObject(resource);
        let ddl = resourceDefinitionDdl(resource, definition);
        if (resource.type === 'PROCEDURE') {
          if (procedureDefinitionErrors.has(key)) throw procedureDefinitionErrors.get(key);
          ddl = procedureDdls.get(key);
        } else if (resource.type === 'TABLE' && scopedTableNames.has(key)) {
          if (ddl) ddl = addDataScopeColumn(ddl);
        }
        if (!ddl) throw invalidDefinition(resource);

        if (alreadyExists) {
          if (alreadyExists !== resource.type) {
            throw new AppError(`El objeto "${resource.name}" ya existe en la empresa como ${alreadyExists}. No se modificó.`, {
              statusCode: 409,
              code: 'DASHBOARD_ASSIGNMENT_OBJECT_CONFLICT',
            });
          }
          if (resource.type === 'TABLE') {
            const currentColumns = existingColumns.get(key) ?? new Set<string>();
            let addedColumn = false;
            for (const column of tableColumnDefinitions(ddl)) {
              if (currentColumns.has(column.name.toLowerCase())) continue;
              await this.companyDatabase.executeDdl(company, `ALTER TABLE ${escapedIdentifier(resource.name)} ADD COLUMN ${column.definition}`);
              currentColumns.add(column.name.toLowerCase());
              addedColumn = true;
            }
            existingColumns.set(key, currentColumns);
            if (addedColumn) {
              updated.table += 1;
              continue;
            }
          }
          if (resource.type === 'PROCEDURE' && (await this.updateProcedureIfDefinitionChanged(company, resource, ddl))) {
            updated.procedure += 1;
            continue;
          }
          skipped[skippedKey] += 1;
          continue;
        }

        if (resource.type === 'VIEW' && typeof definition.sql === 'string') {
          const missingDependencies = [...viewDependencies(definition.sql)].filter((name) => !dashboardResourceNames.has(name) && !existing.has(name));
          if (missingDependencies.length > 0) {
            throw new AppError(
              `La vista requiere objetos no registrados en este Dashboard ni existentes en la empresa: ${missingDependencies.map((name) => `"${name}"`).join(', ')}.`,
              { statusCode: 409, code: 'DASHBOARD_ASSIGNMENT_VIEW_DEPENDENCY_MISSING' },
            );
          }
        }
        pending.push({ resource, ddl });
      } catch (error) {
        failures.push({ type: resource.type, name: resource.name, message: failureMessage(error) });
      }
    }

    while (pending.length > 0) {
      const deferred: Array<{ resource: DashboardResource; ddl: string; error: unknown }> = [];
      let installedInPass = 0;
      for (const item of pending) {
        try {
          await this.executeResourceDdl(company, item.resource.type, item.ddl);
          existing.set(item.resource.name.toLowerCase(), item.resource.type);
          created[item.resource.type.toLowerCase() as Lowercase<ResourceKind>] += 1;
          installedInPass += 1;
        } catch (error) {
          if (missingDependencyError(error)) deferred.push({ ...item, error });
          else {
            failures.push({
              type: item.resource.type,
              name: item.resource.name,
              message: failureMessage(resourceCreationError(item.resource, error)),
            });
          }
        }
      }
      if (deferred.length === 0) break;
      if (installedInPass === 0) {
        failures.push(
          ...deferred.map(({ resource, error }) => ({
            type: resource.type,
            name: resource.name,
            message: failureMessage(resourceCreationError(resource, error)),
          })),
        );
        break;
      }
      pending.splice(0, pending.length, ...deferred.map(({ resource, ddl }) => ({ resource, ddl })));
    }

    return { created, updated, skipped, failures };
  }

  private async updateProcedureIfDefinitionChanged(company: CompanyContext, resource: DashboardResource, centralDdl: string): Promise<boolean> {
    const previousDdl = await this.companyDatabase.getProcedureDdl(company, resource.name);
    if (!previousDdl) {
      throw new AppError(`No se pudo respaldar la definición actual del procedimiento "${resource.name}".`, {
        statusCode: 503,
        code: 'DASHBOARD_ASSIGNMENT_PROCEDURE_BACKUP_FAILED',
      });
    }
    const normalizedPreviousDdl = normalizedProcedureDdl(resource, previousDdl);
    const canonicalize = (ddl: string) => ddl.replaceAll('`', '').replace(/\s+/g, '').toLowerCase();
    if (canonicalize(normalizedPreviousDdl) === canonicalize(centralDdl)) return false;

    await this.companyDatabase.executeProcedureDdl(company, `DROP PROCEDURE ${escapedIdentifier(resource.name)}`);
    try {
      await this.companyDatabase.executeProcedureDdl(company, centralDdl);
    } catch (installError) {
      try {
        await this.companyDatabase.executeProcedureDdl(company, normalizedPreviousDdl);
      } catch (restoreError) {
        throw new AppError(
          `No se pudo instalar la definición central de "${resource.name}" y tampoco restaurar la definición anterior. Error de instalación: ${String(installError)}. Error de restauración: ${String(restoreError)}.`,
          {
            statusCode: 503,
            code: 'DASHBOARD_ASSIGNMENT_PROCEDURE_RESTORE_FAILED',
            cause: restoreError,
          },
        );
      }
      throw installError;
    }
    return true;
  }

  private async resolveProcedureDdl(resource: DashboardResource, definition: ResourceDefinition): Promise<string> {
    const ddl = resourceDefinitionDdl(resource, definition);
    if (!ddl) {
      const sourceDdl = await this.procedureSource.getProcedureDdl(catalogContext, resource.name);
      if (!sourceDdl) {
        throw new AppError(`No se encontró la definición central del procedimiento "${resource.name}".`, {
          statusCode: 503,
          code: 'DASHBOARD_ASSIGNMENT_PROCEDURE_SOURCE_NOT_FOUND',
        });
      }
      return normalizedProcedureDdl(resource, sourceDdl);
    }

    const resourceParameters = procedureSignatureParameterNames(ddl);
    const resourceHasScope = resourceParameters.at(-1)?.toLowerCase() === 'p_scope_id' && usesScopeParameterInProcedureBody(ddl);
    if (resourceHasScope) return ddl;

    const sourceParameters = await this.procedureSource.getProcedureParameters(catalogContext, resource.name);
    const sourceScope = sourceParameters.at(-1);
    const scopeTypes = new Set(['bigint', 'int', 'integer', 'mediumint', 'smallint', 'tinyint']);
    const sourceParameterNames = sourceParameters.map((parameter) => parameter.name);
    const sourceHasScope = sourceParameters.some((parameter) => parameter.name.toLowerCase() === 'p_scope_id');
    if (!sourceHasScope) return ddl;

    const resourceParametersMatch =
      sourceParameterNames.length === resourceParameters.length + 1 &&
      sourceParameterNames.at(-1)?.toLowerCase() === 'p_scope_id' &&
      sourceParameterNames.slice(0, -1).every((name, index) => name === resourceParameters[index]);
    if (!resourceParametersMatch || sourceScope?.mode !== 'IN' || !scopeTypes.has(sourceScope.type.toLowerCase())) {
      throw new AppError(`La firma central con scope del procedimiento "${resource.name}" no coincide con la definición del Dashboard.`, {
        statusCode: 503,
        code: 'DASHBOARD_ASSIGNMENT_SCOPED_PROCEDURE_CONTRACT_MISMATCH',
      });
    }

    const sourceDdl = await this.procedureSource.getProcedureDdl(catalogContext, resource.name);
    if (!sourceDdl) {
      throw new AppError(`No se encontró la definición central con scope del procedimiento "${resource.name}".`, {
        statusCode: 503,
        code: 'DASHBOARD_ASSIGNMENT_SCOPED_PROCEDURE_SOURCE_NOT_FOUND',
      });
    }
    const normalizedSourceDdl = normalizedProcedureDdl(resource, sourceDdl);
    const normalizedSourceParameters = procedureSignatureParameterNames(normalizedSourceDdl);
    if (
      normalizedSourceParameters.length !== sourceParameterNames.length ||
      normalizedSourceParameters.some((name, index) => name !== sourceParameterNames[index]) ||
      !usesScopeParameterInProcedureBody(normalizedSourceDdl)
    ) {
      throw new AppError(`La definición central del procedimiento "${resource.name}" no coincide con su contrato de scope.`, {
        statusCode: 503,
        code: 'DASHBOARD_ASSIGNMENT_SCOPED_PROCEDURE_DEFINITION_MISMATCH',
      });
    }
    return normalizedSourceDdl;
  }

  private executeResourceDdl(company: CompanyContext, type: ResourceKind, ddl: string): Promise<void> {
    return type === 'PROCEDURE' ? this.companyDatabase.executeProcedureDdl(company, ddl) : this.companyDatabase.executeDdl(company, ddl);
  }
}

export const dashboardAssignmentService = new DashboardAssignmentService();
