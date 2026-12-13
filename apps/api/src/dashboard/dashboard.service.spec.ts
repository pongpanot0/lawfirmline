import { firmTaskScope } from '../common/firm-refs';
import { Test, TestingModule } from '@nestjs/testing';
import { FirmRole } from '@lawfirm/shared';
import { DashboardService } from './dashboard.service';
import { PrismaService } from '../prisma/prisma.service';
import { CaseAccessService } from '../common/services/case-access.service';
import { BillingService } from '../billing/billing.service';

describe('DashboardService', () => {
  let service: DashboardService;
  const mockPrisma = {
    user: { findMany: jest.fn().mockResolvedValue([]) },
    case: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    calendarEvent: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    task: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
      groupBy: jest.fn().mockResolvedValue([]),
    },
    expense: { count: jest.fn().mockResolvedValue(0), findMany: jest.fn().mockResolvedValue([]) },
    timeEntry: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const mockCaseAccess = {
    getCaseFilterForUser: jest.fn().mockReturnValue({ firmId: 'firm-1' }),
    getTaskFilterForUser: jest.fn().mockReturnValue({ assigneeId: 'user-1' }),
  };
  const mockBilling = { getCaseProfits: jest.fn().mockResolvedValue([]) };
  const user = {
    id: 'user-1',
    firmId: 'firm-1',
    firmName: 'Firm',
    role: 'LAWYER',
    firmRole: FirmRole.LAWYER,
  } as any;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockPrisma.case.count.mockResolvedValue(0);
    mockPrisma.calendarEvent.count.mockResolvedValue(0);
    mockPrisma.task.count.mockResolvedValue(0);
    mockPrisma.task.findMany.mockResolvedValue([]);
    mockPrisma.expense.count.mockResolvedValue(0);
    mockPrisma.case.findMany.mockResolvedValue([]);
    mockPrisma.calendarEvent.findMany.mockResolvedValue([]);
    mockPrisma.expense.findMany.mockResolvedValue([]);
    mockPrisma.timeEntry.findMany.mockResolvedValue([]);
    mockCaseAccess.getCaseFilterForUser.mockReturnValue({ firmId: 'firm-1' });
    mockCaseAccess.getTaskFilterForUser.mockReturnValue({ assigneeId: 'user-1' });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: CaseAccessService, useValue: mockCaseAccess },
        { provide: BillingService, useValue: mockBilling },
      ],
    }).compile();
    service = module.get(DashboardService);
  });

  it('counts and lists "awaiting approval" by the same definition: status PENDING', async () => {
    const owner = { ...user, firmRole: FirmRole.OWNER } as any;
    mockPrisma.expense.count.mockImplementation(async ({ where }: any) =>
      where.status === 'PENDING' ? 1 : where.status === 'APPROVED' ? 1 : 0,
    );

    const result = await service.getStats(owner);

    expect(result.stats.pendingExpenses).toBe(1);
    expect(result.stats.approvedExpenses).toBe(1);
    expect(mockPrisma.expense.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ status: 'PENDING' }) }),
    );
  });

  it('monthly revenue ignores written-off time entries', async () => {
    await service.getStats(user);
    expect(mockPrisma.timeEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ billable: true, writtenOffAt: null }) }),
    );
  });

  it('merges the role-based task filter into the overdueTasks and myTasks counts', async () => {
    await service.getStats(user);

    expect(mockPrisma.task.count).toHaveBeenCalledWith({
      where: {
        case: { firmId: 'firm-1' },
        status: { not: 'DONE' },
        dueDate: { lt: expect.any(Date) },
        assigneeId: 'user-1',
      },
    });
    expect(mockPrisma.task.count).toHaveBeenCalledWith({
      where: {
        case: { firmId: 'firm-1' },
        status: { not: 'DONE' },
        assigneeId: 'user-1',
      },
    });
  });

  it('lists only the work the caller is personally carrying, standalone todos included', async () => {
    await service.getStats(user);

    expect(mockPrisma.task.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [firmTaskScope('firm-1')],
          assigneeId: 'user-1',
          status: { in: ['IN_PROGRESS', 'PENDING_REVIEW', 'NEEDS_REVISION'] },
          OR: [{ caseId: null }, { case: { firmId: 'firm-1' } }],
        },
      }),
    );
  });

  it('reports a task as on hold only while the hold is still open', async () => {
    mockPrisma.task.findMany.mockResolvedValue([
      {
        id: 'task-waiting',
        title: 'Waiting on the court',
        status: 'IN_PROGRESS',
        dueDate: null,
        caseId: 'case-1',
        case: { id: 'case-1', ownRef: 'A-1', title: 'Case one' },
        onHold: { reason: 'Waiting for the clerk', nextFollowUpAt: null, endedAt: null },
      },
      {
        id: 'task-resumed',
        title: 'Back in motion',
        status: 'IN_PROGRESS',
        dueDate: null,
        caseId: null,
        case: null,
        onHold: { reason: 'Was waiting', nextFollowUpAt: null, endedAt: new Date() },
      },
    ]);

    const result = await service.getStats(user);

    expect(result.activeTasks).toEqual([
      {
        id: 'task-waiting',
        title: 'Waiting on the court',
        status: 'IN_PROGRESS',
        dueDate: null,
        caseId: 'case-1',
        caseRef: 'A-1',
        caseTitle: 'Case one',
        onHold: { reason: 'Waiting for the clerk', nextFollowUpAt: null },
      },
      {
        id: 'task-resumed',
        title: 'Back in motion',
        status: 'IN_PROGRESS',
        dueDate: null,
        caseId: null,
        caseRef: null,
        caseTitle: null,
        onHold: null,
      },
    ]);
  });

  it('workload attributes a hearing to the event assignee, falling back to the lead lawyer, and sorts by open tasks', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { id: 'u-light', firstName: 'Nicha', lastName: 'C' },
      { id: 'u-heavy', firstName: 'Arthit', lastName: 'T' },
    ]);
    mockPrisma.task.groupBy.mockImplementation(async ({ where }: any) =>
      where.dueDate
        ? [{ assigneeId: 'u-heavy', _count: { _all: 2 } }]
        : [
            { assigneeId: 'u-heavy', _count: { _all: 9 } },
            { assigneeId: 'u-light', _count: { _all: 3 } },
          ],
    );
    mockPrisma.case.groupBy.mockResolvedValue([
      { leadLawyerId: 'u-heavy', _count: { _all: 4 } },
    ]);
    mockPrisma.calendarEvent.findMany.mockResolvedValue([
      { assignees: [{ userId: 'u-light' }], case: { leadLawyerId: 'u-heavy' } },
      { assignees: [], case: { leadLawyerId: 'u-heavy' } },
    ]);

    const result = await service.getWorkload(user);

    expect(result.members.map((m: any) => m.id)).toEqual(['u-heavy', 'u-light']);
    expect(result.members[0]).toMatchObject({
      openTasks: 9,
      overdueTasks: 2,
      openCases: 4,
      hearingsThisWeek: 1,
    });
    expect(result.members[1]).toMatchObject({ openTasks: 3, hearingsThisWeek: 1 });
    expect(result.totals).toMatchObject({ openTasks: 12, overdueTasks: 2, hearingsThisWeek: 2 });
  });

  it('counts a hearing against every assignee on a multi-assignee event', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { id: 'u-a', firstName: 'A', lastName: 'A' },
      { id: 'u-b', firstName: 'B', lastName: 'B' },
    ]);
    mockPrisma.calendarEvent.findMany.mockResolvedValue([
      {
        assignees: [{ userId: 'u-a' }, { userId: 'u-b' }],
        case: { leadLawyerId: 'u-a' },
      },
    ]);

    const result = await service.getWorkload(user);

    const byId = Object.fromEntries(result.members.map((m: any) => [m.id, m]));
    expect(byId['u-a'].hearingsThisWeek).toBe(1);
    expect(byId['u-b'].hearingsThisWeek).toBe(1);
  });

  it('includes assistant manpower and scopes the roster to the active firm', async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      { id: 'assistant', firstName: 'ผู้ช่วย', lastName: 'สำนักงาน' },
    ]);
    const result = await service.getWorkload(user);
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { firmMembers: { some: { firmId: user.firmId } } },
    }));
    expect(result.members).toEqual([expect.objectContaining({ id: 'assistant', openTasks: 0 })]);
  });
});
