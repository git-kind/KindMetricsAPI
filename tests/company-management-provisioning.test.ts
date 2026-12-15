import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

const { callRowsMock, encryptMock, initializeMock, assignAllMock, closeCompanyPoolMock, cleanupConnection, getCleanupConnectionMock } = vi.hoisted(() => {
  const cleanupConnection = {
    beginTransaction: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    release: vi.fn(),
    execute: vi.fn(),
    query: vi.fn(),
  };
  return {
    callRowsMock: vi.fn(),
    encryptMock: vi.fn(() => Buffer.from('encrypted-password')),
    initializeMock: vi.fn(),
    assignAllMock: vi.fn(),
    closeCompanyPoolMock: vi.fn(),
    cleanupConnection,
    getCleanupConnectionMock: vi.fn(async () => cleanupConnection),
  };
});

vi.mock('../src/Config/DatabaseConfig.js', () => ({
  pool: { getConnection: getCleanupConnectionMock },
}));

vi.mock('../src/Repositories/StoredProcedures/ProcedureExecutor.js', () => ({
  callRows: callRowsMock,
}));

vi.mock('../src/Services/CompanyCredentialService.js', () => ({
  companyCredentialService: { encrypt: encryptMock },
}));

vi.mock('../src/Services/CompanyDatabaseInitializer.js', () => ({
  companyDatabaseInitializer: { initialize: initializeMock },
}));

vi.mock('../src/Services/DashboardAssignmentService.js', () => ({
  dashboardAssignmentService: { assignAll: assignAllMock },
}));

vi.mock('../src/Services/CompanyConnectionManager.js', () => ({
  companyConnectionManager: { close: closeCompanyPoolMock },
}));

import { createAndProvisionCompany, createCompany, provisionCompanyDatabase } from '../src/Repositories/CompanyManagementRepository.js';

const previousMysqlUser = process.env.MYSQL_USER;
const previousMysqlDatabase = process.env.MYSQL_DATABASE;

afterEach(() => {
  vi.clearAllMocks();
  cleanupConnection.beginTransaction.mockReset();
  cleanupConnection.commit.mockReset();
  cleanupConnection.rollback.mockReset();
  cleanupConnection.release.mockReset();
  cleanupConnection.execute.mockReset();
  cleanupConnection.query.mockReset();
  if (previousMysqlUser === undefined) delete process.env.MYSQL_USER;
  else process.env.MYSQL_USER = previousMysqlUser;
  if (previousMysqlDatabase === undefined) delete process.env.MYSQL_DATABASE;
  else process.env.MYSQL_DATABASE = previousMysqlDatabase;
});

describe('Company provisioning', () => {
  it('only creates the tenant database and user, then grants that user access', () => {
    const sql = readFileSync('DataBaseScripts/0033-company-provisioning-only.sql', 'utf8');
    const procedureStart = sql.indexOf('CREATE DEFINER =');
    const procedureEnd = sql.indexOf('\nEND', procedureStart);
    const procedure = sql.slice(procedureStart, procedureEnd);
    const databaseCreation = procedure.indexOf("'CREATE DATABASE '");
    const userCreation = procedure.indexOf("'CREATE USER '");
    const grant = procedure.indexOf("'GRANT ALL PRIVILEGES ON '");

    expect(databaseCreation).toBeGreaterThanOrEqual(0);
    expect(userCreation).toBeGreaterThan(databaseCreation);
    expect(grant).toBeGreaterThan(userCreation);
    expect(procedure).toContain('QUOTE(p_database_user)');
    expect(procedure).not.toContain('p_application_user');
    expect(procedure).not.toContain('INSERT INTO');
    expect(procedure).not.toContain('data_scopes');
    expect(procedure).not.toContain('dashboard');
    expect(procedure.match(/\bIN\s+p_[a-z_]+/g)).toHaveLength(5);
    expect(sql).not.toMatch(/^\s*DELIMITER\b/m);
    expect(sql).not.toContain('$$');
  });

  it('uses the application definer only for database provisioning', () => {
    const sql = readFileSync('DataBaseScripts/0010-management-stored-procedures.sql', 'utf8');
    const procedureSecurity = new Map<string, string>();
    const procedurePattern = /CREATE(?: DEFINER = [^\n]+)?\s+PROCEDURE\s+(\w+)\s*\([\s\S]*?\)\s*(SQL SECURITY (?:INVOKER|DEFINER))?\s*BEGIN/g;

    for (const match of sql.matchAll(procedurePattern)) {
      procedureSecurity.set(match[1], match[2] ?? 'SQL SECURITY DEFINER');
    }

    expect(procedureSecurity.get('sp_company_management_provision_database')).toBe('SQL SECURITY DEFINER');
    expect(procedureSecurity.get('sp_company_management_create')).toBe('SQL SECURITY INVOKER');
    expect(procedureSecurity.get('sp_company_management_update')).toBe('SQL SECURITY INVOKER');
    for (const [name, security] of procedureSecurity) {
      if (name !== 'sp_company_management_provision_database') {
        expect(security, name).toBe('SQL SECURITY INVOKER');
      }
    }
  });

  it('keeps company catalog procedures invoker-secured in the provisioning migration', () => {
    const sql = readFileSync('DataBaseScripts/0011-company-provisioning-procedure.sql', 'utf8');

    for (const name of ['sp_company_management_create', 'sp_company_management_update']) {
      expect(sql).toMatch(new RegExp(`CREATE PROCEDURE ${name}\\([\\s\\S]*?\\)\\s*SQL SECURITY INVOKER\\b`));
    }
    expect(sql).toMatch(/CREATE DEFINER = 'kindmetrics'@'%' PROCEDURE sp_company_management_provision_database\([\s\S]*?\)\s*SQL SECURITY DEFINER\b/);
    expect(sql).toMatch(/db_password_encrypted = p_password_encrypted,[\s\S]*?status = 'INACTIVE'/);
    expect(sql).toMatch(/db_username = p_database_user,[\s\S]*?db_password_encrypted IS NOT NULL/);
  });

  it('registers company information without provisioning a database', async () => {
    callRowsMock.mockResolvedValueOnce([
      {
        id: 8,
        guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
        name: 'Empresa',
        code: 'EMP',
        razon_social: 'Empresa S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        created_at: new Date('2026-10-22T00:00:00.000Z'),
        estado: 'inactivo',
        status: 'INACTIVE',
      },
    ]);

    await createCompany({
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
    });

    expect(callRowsMock).toHaveBeenCalledWith('sp_company_management_create', [expect.any(String), expect.any(String)]);
    expect(encryptMock).not.toHaveBeenCalled();
  });

  it('creates an empty company database with only its dedicated user and database grant', () => {
    const sql = readFileSync('DataBaseScripts/0033-company-provisioning-only.sql', 'utf8');
    const createProcedure = sql.slice(sql.indexOf('CREATE PROCEDURE sp_company_management_create'));
    const provisionProcedure = sql.slice(sql.indexOf('CREATE DEFINER ='), sql.indexOf('END$$', sql.indexOf('CREATE DEFINER =')));

    expect(createProcedure).not.toContain('INSERT INTO data_scopes');
    expect(createProcedure).not.toContain('dashboard');
    expect(provisionProcedure).toContain("'CREATE DATABASE '");
    expect(provisionProcedure).toContain("'CREATE USER '");
    expect(provisionProcedure).toContain("'GRANT ALL PRIVILEGES ON '");
    expect(provisionProcedure).toContain('QUOTE(p_database_user)');
    expect(provisionProcedure).not.toContain('p_application_user');
    expect(provisionProcedure).not.toContain('kindmetrics_app');
    expect(provisionProcedure).not.toContain('INSERT INTO');
    expect(provisionProcedure).not.toContain('dashboard');
  });

  it('only removes failed inactive companies and their tenant database', () => {
    const sql = readFileSync('DataBaseScripts/0031-failed-company-provisioning-cleanup.sql', 'utf8');

    expect(sql).toContain("CREATE DEFINER = 'kindmetrics'@'%' PROCEDURE sp_company_management_discard_failed_provisioning");
    expect(sql).toContain("ELSEIF UPPER(TRIM(v_company_status)) = 'INACTIVE' THEN");
    expect(sql).toContain('DROP DATABASE IF EXISTS');
    expect(sql).toContain('DROP USER IF EXISTS');
    expect(sql).toContain('DELETE FROM user_company_access');
    expect(sql).toContain("AND UPPER(TRIM(status)) = 'INACTIVE'");
  });

  it('does not initialize tenant schemas or copy dashboards during company provisioning', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';
    const company = {
      id: 8,
      guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
      created_at: new Date('2026-10-22T00:00:00.000Z'),
      estado: 'inactivo',
      status: 'INACTIVE',
    };
    const activeCompany = { ...company, estado: 'activo', status: 'ACTIVE' };
    callRowsMock.mockResolvedValueOnce([company]).mockResolvedValueOnce([company]).mockResolvedValueOnce([activeCompany]);

    await expect(
      createAndProvisionCompany({
        name: 'Empresa',
        code: 'EMP',
        razon_social: 'Empresa S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        database_name: 'empresa_01',
        database_user: 'empresa_user',
        database_password: 'plaintext-password',
      }),
    ).resolves.toMatchObject({ id: company.id, estado: 'activo' });

    expect(callRowsMock).toHaveBeenCalledTimes(3);
    expect(callRowsMock).toHaveBeenNthCalledWith(2, 'sp_company_management_provision_database', [
      company.id,
      'empresa_01',
      'empresa_user',
      expect.any(Buffer),
      'plaintext-password',
    ]);
    expect(initializeMock).not.toHaveBeenCalled();
    expect(assignAllMock).not.toHaveBeenCalled();
    expect(cleanupConnection.execute).not.toHaveBeenCalled();
  });

  it('removes an unprovisioned company if the cleanup procedure is missing', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';
    const company = {
      id: 8,
      guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
      created_at: new Date('2026-10-22T00:00:00.000Z'),
      estado: 'inactivo',
      status: 'INACTIVE',
    };
    callRowsMock.mockResolvedValueOnce([company]).mockRejectedValueOnce({ code: 'ER_USER_EXISTS' }).mockRejectedValueOnce({ code: 'ER_SP_DOES_NOT_EXIST' });
    cleanupConnection.beginTransaction.mockResolvedValue(undefined);
    cleanupConnection.execute
      .mockResolvedValueOnce([[{ status: 'INACTIVE', db_name: null, db_username: null, db_password_encrypted: null }], []])
      .mockResolvedValueOnce([[{ status: 'INACTIVE', db_name: null, db_username: null, db_password_encrypted: null }], []])
      .mockResolvedValueOnce([{ affectedRows: 0 }, []])
      .mockResolvedValueOnce([{ affectedRows: 1 }, []]);
    cleanupConnection.commit.mockResolvedValue(undefined);

    await expect(
      createAndProvisionCompany({
        name: 'Empresa',
        code: 'EMP',
        razon_social: 'Empresa S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        database_name: 'empresa_01',
        database_user: 'empresa_user',
        database_password: 'plaintext-password',
      }),
    ).rejects.toMatchObject({
      code: 'COMPANY_DATABASE_USER_ALREADY_EXISTS',
      statusCode: 409,
    });

    expect(cleanupConnection.execute).toHaveBeenNthCalledWith(1, expect.stringContaining('SELECT status, db_name, db_username, db_password_encrypted'), [
      company.id,
    ]);
    expect(cleanupConnection.execute).toHaveBeenNthCalledWith(3, 'DELETE FROM user_company_access WHERE company_id = ?', [company.id]);
    expect(cleanupConnection.execute).toHaveBeenNthCalledWith(4, expect.stringContaining('DELETE FROM companies'), [company.id, null, null, null]);
    expect(cleanupConnection.commit).toHaveBeenCalledOnce();
    expect(cleanupConnection.release).toHaveBeenCalledOnce();
  });

  it('removes database resources when the cleanup procedure is missing', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';
    const company = {
      id: 8,
      guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
      created_at: new Date('2026-10-22T00:00:00.000Z'),
      estado: 'inactivo',
      status: 'INACTIVE',
    };
    callRowsMock.mockResolvedValueOnce([company]).mockRejectedValueOnce({ code: 'ER_USER_EXISTS' }).mockRejectedValueOnce({ code: 'ER_SP_DOES_NOT_EXIST' });
    cleanupConnection.beginTransaction.mockResolvedValue(undefined);
    const companyWithDatabase = {
      status: 'INACTIVE',
      db_name: 'empresa_01',
      db_username: 'empresa_user',
      db_password_encrypted: Buffer.from('encrypted-password'),
    };
    cleanupConnection.execute
      .mockResolvedValueOnce([[companyWithDatabase], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[{ quoted_value: "'empresa_user'" }], []])
      .mockResolvedValueOnce([[companyWithDatabase], []])
      .mockResolvedValueOnce([{ affectedRows: 0 }, []])
      .mockResolvedValueOnce([{ affectedRows: 1 }, []]);
    cleanupConnection.query.mockResolvedValue([[], []]);
    cleanupConnection.beginTransaction.mockResolvedValue(undefined);
    cleanupConnection.commit.mockResolvedValue(undefined);

    await expect(
      createAndProvisionCompany({
        name: 'Empresa',
        code: 'EMP',
        razon_social: 'Empresa S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        database_name: 'empresa_01',
        database_user: 'empresa_user',
        database_password: 'plaintext-password',
      }),
    ).rejects.toMatchObject({
      code: 'COMPANY_DATABASE_USER_ALREADY_EXISTS',
      statusCode: 409,
    });

    expect(cleanupConnection.query).toHaveBeenCalledWith("DROP USER IF EXISTS 'empresa_user'@'%'");
    expect(cleanupConnection.commit).toHaveBeenCalledOnce();
    expect(cleanupConnection.rollback).not.toHaveBeenCalled();
  });

  it('removes the failed company from the catalog even if tenant resource cleanup fails', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';
    const company = {
      id: 8,
      guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
      created_at: new Date('2026-10-22T00:00:00.000Z'),
      estado: 'inactivo',
      status: 'INACTIVE',
    };
    const companyWithDatabase = {
      status: 'INACTIVE',
      db_name: 'empresa_01',
      db_username: 'empresa_user',
      db_password_encrypted: Buffer.from('encrypted-password'),
    };
    callRowsMock
      .mockResolvedValueOnce([company])
      .mockResolvedValueOnce([company])
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce({ code: 'ER_SP_DOES_NOT_EXIST' });
    cleanupConnection.execute
      .mockResolvedValueOnce([[companyWithDatabase], []])
      .mockResolvedValueOnce([[], []])
      .mockResolvedValueOnce([[{ quoted_value: "'empresa_user'" }], []])
      .mockResolvedValueOnce([[{ status: 'INACTIVE' }], []])
      .mockResolvedValueOnce([{ affectedRows: 0 }, []])
      .mockResolvedValueOnce([{ affectedRows: 1 }, []]);
    cleanupConnection.query.mockRejectedValueOnce(new Error('permission denied'));
    cleanupConnection.beginTransaction.mockResolvedValue(undefined);
    cleanupConnection.commit.mockResolvedValue(undefined);

    await expect(
      createAndProvisionCompany({
        name: 'Empresa',
        code: 'EMP',
        razon_social: 'Empresa S.A.',
        rfc: null,
        direccion: null,
        telefono: null,
        database_name: 'empresa_01',
        database_user: 'empresa_user',
        database_password: 'plaintext-password',
      }),
    ).rejects.toMatchObject({
      code: 'COMPANY_PROVISIONING_RESOURCES_CLEANUP_FAILED',
      message: expect.stringContaining('fue retirado del catálogo'),
    });

    expect(cleanupConnection.execute).toHaveBeenNthCalledWith(6, expect.stringContaining('DELETE FROM companies'), [company.id]);
    expect(cleanupConnection.commit).toHaveBeenCalledOnce();
  });

  it('provisions database credentials separately for a registered company', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';
    const companyRow = {
      id: 8,
      guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
      created_at: new Date('2026-10-22T00:00:00.000Z'),
      estado: 'activo',
      status: 'ACTIVE',
    };
    callRowsMock.mockResolvedValueOnce([{ ...companyRow, estado: 'inactivo', status: 'INACTIVE' }]).mockResolvedValueOnce([companyRow]);

    await provisionCompanyDatabase(8, {
      database_name: 'empresa_01',
      database_user: 'empresa_user',
      database_password: 'plaintext-password',
    });

    expect(callRowsMock).toHaveBeenCalledWith('sp_company_management_provision_database', [
      8,
      'empresa_01',
      'empresa_user',
      expect.any(Buffer),
      'plaintext-password',
    ]);
    expect(initializeMock).not.toHaveBeenCalled();
    expect(assignAllMock).not.toHaveBeenCalled();
    expect(callRowsMock).toHaveBeenLastCalledWith('sp_company_management_update', [8, JSON.stringify({ estado: 'activo' }), null]);
    expect(encryptMock).toHaveBeenCalledWith('plaintext-password');
  });

  it('activates the company after the database and dedicated user are provisioned', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';
    const activeCompany = {
      id: 8,
      guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
      name: 'Empresa',
      code: 'EMP',
      razon_social: 'Empresa S.A.',
      rfc: null,
      direccion: null,
      telefono: null,
      created_at: new Date('2026-10-22T00:00:00.000Z'),
      estado: 'activo',
      status: 'ACTIVE',
    };
    callRowsMock.mockResolvedValueOnce([activeCompany]).mockResolvedValueOnce([activeCompany]);

    await expect(
      provisionCompanyDatabase(8, {
        database_name: 'empresa_01',
        database_user: 'empresa_user',
        database_password: 'plaintext-password',
      }),
    ).resolves.toMatchObject({ id: 8, estado: 'activo' });

    expect(initializeMock).not.toHaveBeenCalled();
    expect(assignAllMock).not.toHaveBeenCalled();
    expect(callRowsMock).toHaveBeenCalledTimes(2);
  });

  it('rejects reusing the KindMetrics account as the tenant account', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';

    await expect(
      provisionCompanyDatabase(8, {
        database_name: 'empresa_01',
        database_user: 'KINDMETRICS_APP',
        database_password: 'plaintext-password',
      }),
    ).rejects.toMatchObject({
      code: 'COMPANY_DATABASE_USER_CONFLICTS_WITH_APPLICATION_USER',
      statusCode: 422,
    });

    expect(callRowsMock).not.toHaveBeenCalled();
  });

  it('reports the procedure migration when MySQL still has the old signature', async () => {
    process.env.MYSQL_USER = 'kindmetrics_app';
    process.env.MYSQL_DATABASE = 'kindmetrics';
    callRowsMock.mockRejectedValueOnce({ code: 'ER_SP_WRONG_NO_OF_ARGS' });

    await expect(
      provisionCompanyDatabase(8, {
        database_name: 'empresa_01',
        database_user: 'empresa_user',
        database_password: 'plaintext-password',
      }),
    ).rejects.toMatchObject({
      code: 'COMPANY_PROCEDURE_MIGRATION_REQUIRED',
      statusCode: 503,
      message: expect.stringMatching(/0033-company-provisioning-only\.sql[\s\S]*Alt\+X/),
      context: {
        database: 'kindmetrics',
        procedure: 'sp_company_management_provision_database',
        expectedParameters: 5,
      },
    });
  });
});
