import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CompanyContext } from '../src/Models/Common.js';

const { listResellers } = vi.hoisted(() => ({
  listResellers: vi.fn(),
}));

vi.mock('../src/Services/DashboardDataScopesService.js', () => ({
  DashboardDataScopesService: class {
    listResellers = listResellers;
  },
}));

import { dashboardDataScopesController } from '../src/Controllers/DashboardDataScopesController.js';

const company: CompanyContext = {
  id: 8,
  guid: 'c7d4a114-40f8-4a19-90f2-8ad590baf3a9',
  code: 'EMP',
};

function makeReply() {
  const reply = {
    code: vi.fn(),
    send: vi.fn(),
  };
  reply.code.mockReturnValue(reply);
  reply.send.mockReturnValue(reply);
  return reply;
}

describe('DashboardDataScopesController reseller authorization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes the authenticated Visor identity for reseller assignment filtering', async () => {
    const reply = makeReply();
    const request = {
      id: 'request-id',
      company,
      dashboardCanManage: false,
      principal: { sub: 'visor-user-guid', platformAdmin: false },
    };

    await dashboardDataScopesController.listResellers(request as never, reply as never);

    expect(listResellers).toHaveBeenCalledWith(company, 'visor-user-guid');
  });

  it('filters reseller lists for Admin users with user-specific assignments', async () => {
    const reply = makeReply();
    const request = {
      id: 'request-id',
      company,
      dashboardCanManage: true,
      dashboardProfile: 'Admin',
      principal: { sub: 'admin-user-guid', platformAdmin: false },
    };

    await dashboardDataScopesController.listResellers(request as never, reply as never);

    expect(listResellers).toHaveBeenCalledWith(company, 'admin-user-guid');
  });

  it('keeps reseller lists unrestricted for platform administrators', async () => {
    const reply = makeReply();
    const request = {
      id: 'request-id',
      company,
      dashboardCanManage: true,
      dashboardProfile: 'Admin',
      principal: { sub: 'platform-admin-guid', platformAdmin: true },
    };

    await dashboardDataScopesController.listResellers(request as never, reply as never);

    expect(listResellers).toHaveBeenCalledWith(company, undefined);
  });

  it('filters reseller lists for Editor users who can manage dashboards', async () => {
    const reply = makeReply();
    const request = {
      id: 'request-id',
      company,
      dashboardCanManage: true,
      dashboardProfile: 'Editor',
      principal: { sub: 'editor-user-guid', platformAdmin: false },
    };

    await dashboardDataScopesController.listResellers(request as never, reply as never);

    expect(listResellers).toHaveBeenCalledWith(company, 'editor-user-guid');
  });
});
