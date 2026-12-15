import { randomUUID } from 'node:crypto';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { pool } from '../Config/DatabaseConfig.js';
import { AppError } from '../Errors/AppError.js';
import type { CompanyManagementDto } from '../Models/Companies/CompanyManagementDto.js';
import { companyCredentialService } from '../Services/CompanyCredentialService.js';
import { companyConnectionManager } from '../Services/CompanyConnectionManager.js';
import { callRows } from './StoredProcedures/ProcedureExecutor.js';
import { listAvailableCompanies } from './UserCompanyAccessRepository.js';

type CompanyRow = RowDataPacket & {
  id: number | string;
  guid: string;
  name: string;
  code: string;
  razon_social: string;
  rfc: string | null;
  direccion: string | null;
  telefono: string | null;
  created_at: Date | string | null;
  estado: 'activo' | 'inactivo' | null;
  status: string;
};

type PendingCompanyCleanupRow = RowDataPacket & {
  status: string;
  db_name: string | null;
  db_username: string | null;
  db_password_encrypted: Buffer | null;
};

type CompanyProfileRow = RowDataPacket & {
  perfil: 'Admin' | 'Editor' | 'Visor';
};

type CompanyCodeRow = RowDataPacket & {
  id: number;
  guid: string;
  code: string;
  status: string;
};

type CompanyInput = {
  name: string;
  code: string;
  razon_social: string;
  rfc: string | null;
  direccion: string | null;
  telefono: string | null;
};

type CompanyDatabaseInput = {
  database_name: string;
  database_user: string;
  database_password: string;
};

export type CreateAndProvisionCompanyInput = CompanyInput & CompanyDatabaseInput;

type CompanyUpdateInput = Partial<CompanyInput> & {
  estado?: 'activo' | 'inactivo';
};

function toDto(row: CompanyRow): CompanyManagementDto {
  return {
    id: Number(row.id),
    guid: row.guid,
    name: row.name,
    code: row.code,
    razon_social: row.razon_social,
    rfc: row.rfc,
    direccion: row.direccion,
    telefono: row.telefono,
    created_at: row.created_at ? new Date(row.created_at).toISOString() : null,
    reseller_count: 0,
    estado: row.estado?.toLowerCase() === 'inactivo' || row.status.toUpperCase() === 'INACTIVE' ? 'inactivo' : 'activo',
  };
}

function throwIfDuplicateCompanyCode(error: unknown): never {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  const sqlMessage = error && typeof error === 'object' && 'sqlMessage' in error ? error.sqlMessage : undefined;

  if (code === 'ER_SP_WRONG_NO_OF_ARGS') {
    const database = process.env.MYSQL_DATABASE?.trim() || 'kindmetrics';
    throw new AppError(
      `MySQL todavía tiene la versión anterior del procedimiento de aprovisionamiento. Ejecuta el script completo DataBaseScripts/0033-company-provisioning-only.sql en la base central "${database}" con “Ejecutar script” (Alt+X), verifica que finalice sin errores y reinicia el API.`,
      {
        statusCode: 503,
        code: 'COMPANY_PROCEDURE_MIGRATION_REQUIRED',
        context: {
          database,
          procedure: 'sp_company_management_provision_database',
          expectedParameters: 5,
        },
      },
    );
  }

  if (code === 'ER_DUP_ENTRY') {
    throw new AppError('Ya existe una empresa registrada con ese código.', {
      statusCode: 409,
      code: 'COMPANY_CODE_ALREADY_EXISTS',
      field: 'code',
    });
  }

  if (sqlMessage === 'COMPANY_NOT_FOUND') {
    throw new AppError('La empresa no existe.', {
      statusCode: 404,
      code: 'COMPANY_NOT_FOUND',
      field: 'id',
    });
  }

  if (sqlMessage === 'COMPANY_DATABASE_ALREADY_PROVISIONED') {
    throw new AppError('La empresa ya tiene una base de datos aprovisionada.', {
      statusCode: 409,
      code: 'COMPANY_DATABASE_ALREADY_PROVISIONED',
    });
  }

  if (sqlMessage === 'COMPANY_DATABASE_NOT_PROVISIONED') {
    throw new AppError('No se puede activar una empresa antes de aprovisionar su base de datos.', {
      statusCode: 409,
      code: 'COMPANY_DATABASE_NOT_PROVISIONED',
      field: 'estado',
    });
  }

  if (code === 'ER_DB_CREATE_EXISTS' || sqlMessage === 'COMPANY_DATABASE_ALREADY_EXISTS') {
    throw new AppError('Ya existe una base de datos con ese nombre.', {
      statusCode: 409,
      code: 'COMPANY_DATABASE_ALREADY_EXISTS',
      field: 'database_name',
    });
  }

  if (code === 'ER_USER_EXISTS' || code === 'ER_CANNOT_USER') {
    throw new AppError('Ya existe una cuenta MySQL con ese usuario y host.', {
      statusCode: 409,
      code: 'COMPANY_DATABASE_USER_ALREADY_EXISTS',
      field: 'database_user',
    });
  }

  if (sqlMessage === 'COMPANY_DATABASE_NAME_INVALID') {
    throw new AppError('El nombre de la base de datos no es válido.', {
      statusCode: 422,
      code: 'COMPANY_DATABASE_NAME_INVALID',
      field: 'database_name',
    });
  }

  if (sqlMessage === 'COMPANY_DATABASE_USER_INVALID') {
    throw new AppError('El usuario MySQL no es válido.', {
      statusCode: 422,
      code: 'COMPANY_DATABASE_USER_INVALID',
      field: 'database_user',
    });
  }

  if (sqlMessage === 'COMPANY_DATABASE_PASSWORD_REQUIRED') {
    throw new AppError('La contraseña de la base de datos es obligatoria.', {
      statusCode: 422,
      code: 'COMPANY_DATABASE_PASSWORD_REQUIRED',
      field: 'database_password',
    });
  }

  if (sqlMessage === 'COMPANY_DATABASE_USER_CONFLICTS_WITH_APPLICATION_USER') {
    throw new AppError('El usuario de la base de datos debe ser distinto al usuario de KindMetrics.', {
      statusCode: 422,
      code: 'COMPANY_DATABASE_USER_CONFLICTS_WITH_APPLICATION_USER',
      field: 'database_user',
    });
  }

  if (sqlMessage === 'COMPANY_APPLICATION_DATABASE_USER_INVALID') {
    throw new AppError('MYSQL_USER no tiene un nombre válido para conceder acceso a KindMetrics.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_CONFIGURATION_INVALID',
    });
  }

  if (
    code === 'ER_DBACCESS_DENIED_ERROR' ||
    code === 'ER_SPECIFIC_ACCESS_DENIED_ERROR' ||
    (error && typeof error === 'object' && 'errno' in error && (error.errno === 1044 || error.errno === 1227))
  ) {
    throw new AppError('El DEFINER del procedimiento no tiene permisos para aprovisionar la base de datos de la empresa.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_PROVISIONING_PERMISSION_DENIED',
    });
  }

  if (code === 'ER_CANT_CREATE_USER_WITH_GRANT' || (error && typeof error === 'object' && 'errno' in error && error.errno === 1410)) {
    throw new AppError('La cuenta de aplicación de KindMetrics no está configurada para recibir permisos sobre la base.', {
      statusCode: 503,
      code: 'COMPANY_APPLICATION_DATABASE_ACCOUNT_NOT_READY',
    });
  }

  throw error;
}

export async function listCompanies(): Promise<CompanyManagementDto[]> {
  const rows = await callRows<CompanyRow>('sp_company_management_list');
  const companies = rows.map(toDto);
  if (companies.length === 0) return companies;

  const placeholders = companies.map(() => '?').join(', ');
  let counts: (RowDataPacket & { company_id: number | string; total: number | string })[];
  try {
    [counts] = await pool.execute<(RowDataPacket & { company_id: number | string; total: number | string })[]>(
      `SELECT company_id, COUNT(*) AS total
       FROM data_scopes
       WHERE company_id IN (${placeholders})
       GROUP BY company_id`,
      companies.map((company) => company.id),
    );
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ER_NO_SUCH_TABLE') {
      return companies;
    }
    throw error;
  }
  const countByCompany = new Map(counts.map((row) => [Number(row.company_id), Number(row.total)]));
  return companies.map((company) => ({
    ...company,
    reseller_count: countByCompany.get(Number(company.id)) ?? 0,
  }));
}

export async function listCompaniesForUser(userGuid: string): Promise<CompanyManagementDto[]> {
  const availableCompanies = await listAvailableCompanies(userGuid);
  if (availableCompanies.length === 0) return [];

  const availableCompanyIds = new Set(availableCompanies.map((company) => company.id));
  return (await listCompanies()).filter((company) => availableCompanyIds.has(company.id));
}

export async function getCompanyManagementUserProfile(guid: string): Promise<'Admin' | 'Editor' | 'Visor' | undefined> {
  const [row] = await callRows<CompanyProfileRow>('sp_company_management_user_profile', [guid]);
  return row?.perfil;
}

export async function resolveCompanyByCode(code: string) {
  try {
    const [row] = await callRows<CompanyCodeRow>('sp_company_management_get_by_code', [code]);
    return row;
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ER_SP_DOES_NOT_EXIST') {
      throw new AppError('El catálogo de empresas requiere actualizar sus procedimientos almacenados.', {
        statusCode: 503,
        code: 'COMPANY_CATALOG_MIGRATION_REQUIRED',
      });
    }
    throw error;
  }
}

export async function getCompanyById(id: number): Promise<CompanyManagementDto | undefined> {
  const [row] = await callRows<CompanyRow>('sp_company_management_get_by_id', [id]);
  return row ? toDto(row) : undefined;
}

export async function getCompanyByIdForUser(id: number, userGuid: string): Promise<CompanyManagementDto | undefined> {
  const availableCompanies = await listAvailableCompanies(userGuid);
  if (!availableCompanies.some((company) => company.id === id)) return undefined;
  return getCompanyById(id);
}

function hasDatabaseErrorCode(error: unknown, expectedCode: string): boolean {
  let current = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth += 1) {
    if ('code' in current && current.code === expectedCode) return true;
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

async function quoteMysqlValue(connection: PoolConnection, value: string): Promise<string> {
  const [rows] = await connection.execute<(RowDataPacket & { quoted_value: string })[]>('SELECT QUOTE(?) AS quoted_value', [value]);
  const quotedValue = rows[0]?.quoted_value;
  if (!quotedValue) {
    throw new AppError('No fue posible preparar la limpieza segura de los recursos de la empresa.', {
      statusCode: 503,
      code: 'COMPANY_PROVISIONING_CLEANUP_FAILED',
    });
  }
  return quotedValue;
}

async function discardFailedCompanyProvisioning(companyId: number): Promise<boolean> {
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    const [rows] = await connection.execute<PendingCompanyCleanupRow[]>(
      `SELECT status, db_name, db_username, db_password_encrypted
       FROM companies
       WHERE id = ?`,
      [companyId],
    );
    const company = rows[0];
    if (!company) return true;
    if (company.status.trim().toUpperCase() !== 'INACTIVE') return false;

    if (company.db_name !== null) {
      if (!/^[A-Za-z0-9_$-]{1,64}$/.test(company.db_name)) {
        throw new AppError('No se puede limpiar la base de datos asociada porque su nombre no es válido.', {
          statusCode: 503,
          code: 'COMPANY_PROVISIONING_CLEANUP_FAILED',
        });
      }

      const [databaseRows] = await connection.execute<(RowDataPacket & { database_name: string })[]>(
        'SELECT schema_name AS database_name FROM information_schema.schemata WHERE schema_name = ? LIMIT 1',
        [company.db_name],
      );
      if (databaseRows.length > 0) {
        const applicationUser = process.env.MYSQL_USER?.trim();
        if (applicationUser && applicationUser.length <= 32) {
          const quotedApplicationUser = await quoteMysqlValue(connection, applicationUser);
          await connection.query(`REVOKE ALL PRIVILEGES, GRANT OPTION ON \`${company.db_name}\`.* FROM ${quotedApplicationUser}@'%'`);
        }
        await connection.query(`DROP DATABASE IF EXISTS \`${company.db_name}\``);
      }
    }

    if (company.db_username !== null) {
      if (!company.db_username.trim() || company.db_username.length > 32) {
        throw new AppError('No se puede limpiar la cuenta asociada porque su nombre no es válido.', {
          statusCode: 503,
          code: 'COMPANY_PROVISIONING_CLEANUP_FAILED',
        });
      }
      const quotedDatabaseUser = await quoteMysqlValue(connection, company.db_username);
      await connection.query(`DROP USER IF EXISTS ${quotedDatabaseUser}@'%'`);
    }

    await connection.beginTransaction();
    transactionStarted = true;
    const [currentRows] = await connection.execute<PendingCompanyCleanupRow[]>(
      `SELECT status, db_name, db_username, db_password_encrypted
       FROM companies
       WHERE id = ?
       FOR UPDATE`,
      [companyId],
    );
    const currentCompany = currentRows[0];
    if (
      !currentCompany ||
      currentCompany.status.trim().toUpperCase() !== 'INACTIVE' ||
      currentCompany.db_name !== company.db_name ||
      currentCompany.db_username !== company.db_username ||
      !Buffer.from(currentCompany.db_password_encrypted ?? []).equals(Buffer.from(company.db_password_encrypted ?? []))
    ) {
      await connection.rollback();
      transactionStarted = false;
      return false;
    }

    await connection.execute('DELETE FROM user_company_access WHERE company_id = ?', [companyId]);
    const [result] = await connection.execute(
      `DELETE FROM companies
       WHERE id = ?
         AND UPPER(TRIM(status)) = 'INACTIVE'
         AND db_name <=> ?
         AND db_username <=> ?
         AND db_password_encrypted <=> ?`,
      [companyId, company.db_name, company.db_username, company.db_password_encrypted],
    );
    await connection.commit();
    transactionStarted = false;
    return 'affectedRows' in result && result.affectedRows === 1;
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function removeFailedCompanyCatalogEntry(companyId: number): Promise<boolean> {
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    const [rows] = await connection.execute<(RowDataPacket & { status: string })[]>('SELECT status FROM companies WHERE id = ? FOR UPDATE', [companyId]);
    const company = rows[0];
    if (!company) {
      await connection.commit();
      transactionStarted = false;
      return true;
    }
    if (company.status.trim().toUpperCase() !== 'INACTIVE') {
      await connection.rollback();
      transactionStarted = false;
      return false;
    }

    await connection.execute('DELETE FROM user_company_access WHERE company_id = ?', [companyId]);
    const [result] = await connection.execute("DELETE FROM companies WHERE id = ? AND UPPER(TRIM(status)) = 'INACTIVE'", [companyId]);
    await connection.commit();
    transactionStarted = false;
    return 'affectedRows' in result && result.affectedRows === 1;
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

export async function createCompany(input: CompanyInput): Promise<CompanyManagementDto> {
  const payload = {
    name: input.name,
    code: input.code,
    razon_social: input.razon_social,
    rfc: input.rfc,
    direccion: input.direccion,
    telefono: input.telefono,
  };

  try {
    const [row] = await callRows<CompanyRow>('sp_company_management_create', [randomUUID(), JSON.stringify(payload)]);
    if (!row) {
      throw new AppError('No se pudo recuperar la empresa recién registrada.', {
        code: 'COMPANY_CREATE_FAILED',
      });
    }
    return toDto(row);
  } catch (error) {
    return throwIfDuplicateCompanyCode(error);
  }
}

export async function provisionCompanyDatabase(companyId: number, input: CompanyDatabaseInput): Promise<CompanyManagementDto> {
  const applicationUser = process.env.MYSQL_USER?.trim();
  if (!applicationUser) {
    throw new AppError('MYSQL_USER no está configurado para la conexión central de KindMetrics.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_CONFIGURATION_INVALID',
    });
  }
  if (applicationUser.length > 32) {
    throw new AppError('MYSQL_USER supera el límite permitido para una cuenta MySQL.', {
      statusCode: 503,
      code: 'COMPANY_DATABASE_CONFIGURATION_INVALID',
    });
  }
  if (applicationUser.toLowerCase() === input.database_user.toLowerCase()) {
    throw new AppError('El usuario dedicado de la empresa debe ser distinto al usuario de conexión central de KindMetrics.', {
      statusCode: 422,
      code: 'COMPANY_DATABASE_USER_CONFLICTS_WITH_APPLICATION_USER',
      field: 'database_user',
    });
  }

  const encryptedPassword = companyCredentialService.encrypt(input.database_password);

  let provisionedCompany: CompanyRow | undefined;
  try {
    [provisionedCompany] = await callRows<CompanyRow>('sp_company_management_provision_database', [
      companyId,
      input.database_name,
      input.database_user,
      encryptedPassword,
      input.database_password,
    ]);
  } catch (error) {
    return throwIfDuplicateCompanyCode(error);
  }

  if (!provisionedCompany) {
    throw new AppError('La empresa no existe o no fue posible aprovisionar su base de datos.', {
      statusCode: 404,
      code: 'COMPANY_NOT_FOUND',
    });
  }

  try {
    const [activeCompany] = await callRows<CompanyRow>('sp_company_management_update', [companyId, JSON.stringify({ estado: 'activo' }), null]);
    if (!activeCompany) {
      throw new AppError('No fue posible activar la empresa después de crear su base de datos.', {
        statusCode: 503,
        code: 'COMPANY_DATABASE_ACTIVATION_FAILED',
      });
    }
    return toDto(activeCompany);
  } catch (error) {
    return throwIfDuplicateCompanyCode(error);
  }
}

export async function createAndProvisionCompany(input: CreateAndProvisionCompanyInput): Promise<CompanyManagementDto> {
  const company = await createCompany({
    name: input.name,
    code: input.code,
    razon_social: input.razon_social,
    rfc: input.rfc,
    direccion: input.direccion,
    telefono: input.telefono,
  });

  try {
    return await provisionCompanyDatabase(company.id, {
      database_name: input.database_name,
      database_user: input.database_user,
      database_password: input.database_password,
    });
  } catch (provisioningError) {
    try {
      let poolCloseError: unknown;
      try {
        await companyConnectionManager.close(company.id);
      } catch (error) {
        poolCloseError = error;
      }

      let discarded = false;
      try {
        const [cleanupResult] = await callRows<{ discarded: number | string }>('sp_company_management_discard_failed_provisioning', [
          company.id,
          process.env.MYSQL_USER?.trim() || null,
        ]);
        discarded = Number(cleanupResult?.discarded) === 1;
      } catch (cleanupError) {
        if (!hasDatabaseErrorCode(cleanupError, 'ER_SP_DOES_NOT_EXIST')) throw cleanupError;
        discarded = await discardFailedCompanyProvisioning(company.id);
      }
      if (!discarded) {
        throw new AppError('La limpieza fue rechazada porque la empresa ya no está pendiente de aprovisionamiento o ya tiene una base de datos asociada.', {
          statusCode: 409,
          code: 'COMPANY_PROVISIONING_CLEANUP_NOT_ALLOWED',
        });
      }
      if (poolCloseError) {
        throw new AppError('La empresa se retiró, pero no fue posible cerrar su pool de conexiones.', {
          statusCode: 503,
          code: 'COMPANY_POOL_CLOSE_FAILED',
          cause: poolCloseError,
        });
      }
    } catch (cleanupError) {
      const provisioningMessage = provisioningError instanceof Error ? provisioningError.message : 'Error desconocido durante el aprovisionamiento.';
      const cleanupMessage = cleanupError instanceof Error ? cleanupError.message : 'Error desconocido durante la limpieza.';
      let catalogEntryRemoved = false;
      try {
        catalogEntryRemoved = await removeFailedCompanyCatalogEntry(company.id);
      } catch (catalogCleanupError) {
        const catalogCleanupMessage =
          catalogCleanupError instanceof Error ? catalogCleanupError.message : 'Error desconocido al retirar el registro del catálogo.';
        throw new AppError(`${provisioningMessage} No se pudo retirar del catálogo el registro de la empresa: ${catalogCleanupMessage}.`, {
          statusCode: 503,
          code: 'COMPANY_PROVISIONING_CLEANUP_FAILED',
          cause: provisioningError,
          context: { companyId: company.id, cleanupError: cleanupMessage, catalogCleanupError: catalogCleanupMessage },
        });
      }
      if (catalogEntryRemoved) {
        throw new AppError(
          `${provisioningMessage} El registro de empresa fue retirado del catálogo, pero no se pudo completar la limpieza de recursos: ${cleanupMessage}.`,
          {
            statusCode: 503,
            code: 'COMPANY_PROVISIONING_RESOURCES_CLEANUP_FAILED',
            cause: provisioningError,
            context: { companyId: company.id, cleanupError: cleanupMessage },
          },
        );
      }
      throw new AppError(`${provisioningMessage} Además, no se pudo completar la limpieza de la empresa: ${cleanupMessage}.`, {
        statusCode: 503,
        code: 'COMPANY_PROVISIONING_CLEANUP_FAILED',
        cause: provisioningError,
        context: {
          companyId: company.id,
          cleanupError: cleanupMessage,
        },
      });
    }
    throw provisioningError;
  }
}

export async function updateCompany(id: number, input: CompanyUpdateInput): Promise<CompanyManagementDto | undefined> {
  try {
    const [row] = await callRows<CompanyRow>('sp_company_management_update', [id, JSON.stringify(input), null]);
    return row ? toDto(row) : undefined;
  } catch (error) {
    return throwIfDuplicateCompanyCode(error);
  }
}

export async function deactivateCompany(id: number): Promise<CompanyManagementDto | undefined> {
  const [row] = await callRows<CompanyRow>('sp_company_management_deactivate', [id]);
  return row ? toDto(row) : undefined;
}
