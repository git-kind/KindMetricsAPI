import type { RowDataPacket } from 'mysql2/promise';
import { pool } from '../Config/DatabaseConfig.js';
import { AppError } from '../Errors/AppError.js';
import type { UserCompanyResellerAccessDto, UserCompanyResellerDto } from '../Models/Companies/UserCompanyResellerAccessDto.js';

interface ResellerRow extends RowDataPacket {
  id: number | string;
  name: string;
  scope_type: 'INTERNAL' | 'RESELLER';
  status: string;
}

interface ResellerIdRow extends RowDataPacket {
  id: number | string;
}

async function assertUserHasCompanyAccess(
  connection: Awaited<ReturnType<typeof pool.getConnection>>,
  userGuid: string,
  companyId: number,
  lock = false,
): Promise<void> {
  const [rows] = await connection.execute<RowDataPacket[]>(
    `SELECT u.guid
     FROM users AS u
     INNER JOIN user_company_access AS uca
       ON uca.user_id = u.id
      AND UPPER(TRIM(uca.status)) = 'ACTIVE'
     INNER JOIN companies AS c
       ON c.id = uca.company_id
      AND UPPER(TRIM(c.status)) = 'ACTIVE'
     WHERE u.guid = ?
       AND c.id = ?
       AND UPPER(TRIM(u.status)) IN ('ACTIVE', 'ACTIVO')
     LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [userGuid, companyId],
  );
  if (!rows[0]) {
    throw new AppError('El usuario debe tener acceso a la empresa para asignar sus resellers.', {
      statusCode: 400,
      code: 'USER_COMPANY_ACCESS_REQUIRED',
    });
  }
}

async function loadAccess(
  connection: Awaited<ReturnType<typeof pool.getConnection>>,
  userGuid: string,
  companyId: number,
): Promise<UserCompanyResellerAccessDto> {
  const [rows] = await connection.execute<ResellerRow[]>(
    `SELECT ds.id, ds.name, ds.scope_type, ds.status
     FROM data_scopes AS ds
     WHERE ds.company_id = ?
     ORDER BY ds.name, ds.id`,
    [companyId],
  );
  const [assignedRows] = await connection.execute<ResellerIdRow[]>(
    `SELECT access.data_scope_id AS id
     FROM user_company_reseller_access AS access
     INNER JOIN data_scopes AS ds
       ON ds.id = access.data_scope_id
      AND ds.company_id = access.company_id
       AND UPPER(TRIM(ds.scope_type)) = 'RESELLER'
     WHERE access.user_guid = ?
       AND access.company_id = ?
       AND UPPER(TRIM(access.status)) = 'ACTIVE'`,
    [userGuid, companyId],
  );

  return {
    resellers: rows.map((row): UserCompanyResellerDto => ({
      id: Number(row.id),
      name: row.name,
      scope_type: row.scope_type.trim().toUpperCase() === 'INTERNAL' ? 'INTERNAL' : 'RESELLER',
      status: ['ACTIVE', 'ACTIVO'].includes(row.status.trim().toUpperCase()) ? 'activo' : 'inactivo',
    })),
    resellerIds: assignedRows
      .filter((row) =>
        rows.some(
          (scope) =>
            Number(scope.id) === Number(row.id) &&
            scope.scope_type.trim().toUpperCase() === 'RESELLER' &&
            ['ACTIVE', 'ACTIVO'].includes(scope.status.trim().toUpperCase()),
        ),
      )
      .map((row) => Number(row.id)),
  };
}

export async function listUserCompanyResellerAccess(userGuid: string, companyId: number): Promise<UserCompanyResellerAccessDto> {
  const connection = await pool.getConnection();
  try {
    await assertUserHasCompanyAccess(connection, userGuid, companyId);
    return await loadAccess(connection, userGuid, companyId);
  } finally {
    connection.release();
  }
}

export async function replaceUserCompanyResellerAccess(userGuid: string, companyId: number, resellerIds: number[]): Promise<UserCompanyResellerAccessDto> {
  const connection = await pool.getConnection();
  let transactionStarted = false;
  try {
    await connection.beginTransaction();
    transactionStarted = true;
    await assertUserHasCompanyAccess(connection, userGuid, companyId, true);

    const uniqueIds = [...new Set(resellerIds)];
    const [validRows] = await connection.execute<ResellerIdRow[]>(
      `SELECT id
       FROM data_scopes
       WHERE company_id = ?
         AND UPPER(TRIM(scope_type)) = 'RESELLER'
         AND UPPER(TRIM(status)) IN ('ACTIVE', 'ACTIVO')`,
      [companyId],
    );
    const validIds = new Set(validRows.map((row) => Number(row.id)));
    if (uniqueIds.some((id) => !validIds.has(id))) {
      throw new AppError('Uno o más resellers no existen, están inactivos o pertenecen a otra empresa.', {
        statusCode: 400,
        code: 'INVALID_RESELLER_ASSIGNMENT',
        field: 'resellerIds',
      });
    }

    await connection.execute(
      `UPDATE user_company_reseller_access
       SET status = 'INACTIVE'
       WHERE user_guid = ? AND company_id = ?`,
      [userGuid, companyId],
    );
    if (validRows.length > 0) {
      const grantedIds = new Set(uniqueIds);
      await connection.query(
        `INSERT INTO user_company_reseller_access
           (user_guid, company_id, data_scope_id, status)
         VALUES ${validRows.map(() => '(?, ?, ?, ?)').join(', ')}
         ON DUPLICATE KEY UPDATE status = VALUES(status)`,
        validRows.flatMap((row) => {
          const id = Number(row.id);
          return [userGuid, companyId, id, grantedIds.has(id) ? 'ACTIVE' : 'INACTIVE'];
        }),
      );
    }
    const result = await loadAccess(connection, userGuid, companyId);
    await connection.commit();
    transactionStarted = false;
    return result;
  } catch (error) {
    if (transactionStarted) {
      await connection.rollback();
    }
    throw error;
  } finally {
    connection.release();
  }
}
