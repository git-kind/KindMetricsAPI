import { beforeEach, describe, expect, it, vi } from 'vitest';

const { connectionMock, executeMock, queryMock, getConnectionMock } = vi.hoisted(() => {
  const executeMock = vi.fn();
  const queryMock = vi.fn();
  const connectionMock = {
    beginTransaction: vi.fn(),
    commit: vi.fn(),
    rollback: vi.fn(),
    release: vi.fn(),
    execute: executeMock,
    query: queryMock,
  };
  const getConnectionMock = vi.fn().mockResolvedValue(connectionMock);
  return { connectionMock, executeMock, queryMock, getConnectionMock };
});

vi.mock('../src/Config/DatabaseConfig.js', () => ({
  pool: { getConnection: getConnectionMock },
}));

import { listUserCompanyResellerAccess, replaceUserCompanyResellerAccess } from '../src/Repositories/UserCompanyResellerAccessRepository.js';

const userGuid = '7614a76c-c822-4c91-ad4b-5ed0a931ea8e';

describe('User company reseller access', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lists all company scopes but assigns only active reseller scopes', async () => {
    executeMock
      .mockResolvedValueOnce([[{ guid: userGuid }], []])
      .mockResolvedValueOnce([
        [
          { id: '12', name: 'Reseller Norte', scope_type: 'RESELLER', status: 'ACTIVE' },
          { id: '13', name: 'Reseller Sur', scope_type: 'RESELLER', status: 'INACTIVO' },
          { id: '14', name: 'Pozolito', scope_type: 'INTERNAL', status: 'ACTIVE' },
        ],
        [],
      ])
      .mockResolvedValueOnce([[{ id: '12' }, { id: '13' }, { id: '14' }], []]);

    await expect(listUserCompanyResellerAccess(userGuid, 8)).resolves.toEqual({
      resellers: [
        { id: 12, name: 'Reseller Norte', scope_type: 'RESELLER', status: 'activo' },
        { id: 13, name: 'Reseller Sur', scope_type: 'RESELLER', status: 'inactivo' },
        { id: 14, name: 'Pozolito', scope_type: 'INTERNAL', status: 'activo' },
      ],
      resellerIds: [12],
    });
    expect(executeMock.mock.calls[1][0]).toContain('ds.scope_type');
    expect(executeMock.mock.calls[1][0]).not.toContain("UPPER(TRIM(ds.scope_type)) = 'RESELLER'");
    expect(executeMock.mock.calls[1][0]).not.toContain('AND UPPER(TRIM(ds.status))');
    expect(connectionMock.release).toHaveBeenCalledOnce();
  });

  it('replaces user reseller assignments transactionally', async () => {
    executeMock
      .mockResolvedValueOnce([[{ guid: userGuid }], []])
      .mockResolvedValueOnce([[{ id: '12' }, { id: '13' }], []])
      .mockResolvedValueOnce([{ affectedRows: 1 }, []])
      .mockResolvedValueOnce([
        [
          { id: '12', name: 'Reseller Norte', scope_type: 'RESELLER', status: 'ACTIVE' },
          { id: '13', name: 'Reseller Sur', scope_type: 'RESELLER', status: 'ACTIVE' },
        ],
        [],
      ])
      .mockResolvedValueOnce([[{ id: '12' }], []]);
    queryMock.mockResolvedValueOnce([{ affectedRows: 2 }, []]);

    await expect(replaceUserCompanyResellerAccess(userGuid, 8, [12, 12])).resolves.toEqual({
      resellers: [
        { id: 12, name: 'Reseller Norte', scope_type: 'RESELLER', status: 'activo' },
        { id: 13, name: 'Reseller Sur', scope_type: 'RESELLER', status: 'activo' },
      ],
      resellerIds: [12],
    });
    expect(connectionMock.beginTransaction).toHaveBeenCalledOnce();
    expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('ON DUPLICATE KEY UPDATE status ='), [
      userGuid,
      8,
      12,
      'ACTIVE',
      userGuid,
      8,
      13,
      'INACTIVE',
    ]);
    expect(connectionMock.commit).toHaveBeenCalledOnce();
    expect(connectionMock.rollback).not.toHaveBeenCalled();
  });

  it('rejects reseller IDs that do not belong to the selected company', async () => {
    executeMock.mockResolvedValueOnce([[{ guid: userGuid }], []]).mockResolvedValueOnce([[{ id: '12' }], []]);

    await expect(replaceUserCompanyResellerAccess(userGuid, 8, [12, 13])).rejects.toMatchObject({
      code: 'INVALID_RESELLER_ASSIGNMENT',
      statusCode: 400,
    });
    expect(connectionMock.rollback).toHaveBeenCalledOnce();
    expect(connectionMock.commit).not.toHaveBeenCalled();
  });
});
