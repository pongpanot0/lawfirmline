import { AuthUser, FirmRole } from '@lawfirm/shared';
import { CaseAccessService } from '../common/services/case-access.service';
import { PrismaService } from '../prisma/prisma.module';
import { CaseNumberLookupService } from './case-number-lookup.service';

const user = { id: 'lawyer', firmId: 'firm', firmRole: FirmRole.LAWYER } as AuthUser;

function arrange() {
  const findMany = jest.fn();
  const prisma = { case: { findMany } } as unknown as PrismaService;
  const access = new CaseAccessService(prisma);
  return { service: new CaseNumberLookupService(prisma, access), findMany, access };
}

describe('case number lookup', () => {
  it.each([undefined, '', ' ', '123', 'ผิด/2569', 'ผบ1/256'])('rejects %s before querying', async number => {
    const { service, findMany } = arrange();
    expect(await service.lookup(user, number)).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  it('preserves the staffed-case filter alongside the number OR and excludes hidden cases', async () => {
    const { service, findMany, access } = arrange();
    const row = {
      firmId: user.firmId, leadLawyerId: user.id, deletedAt: null, id: 'open', ownRef: 'A', title: 'visible',
      blackCaseNumber: 'ผ.บ. ๑ / ๒๕๖๙', redCaseNumber: null, proceedings: [],
    };
    const rows = [row, { ...row, id: 'foreign', firmId: 'other' }, { ...row, id: 'hidden', leadLawyerId: 'other' },
      { ...row, id: 'deleted', deletedAt: new Date() }];
    findMany.mockImplementation(({ where }) => {
      const scope = where.AND[0];
      expect(scope).toEqual(access.getCaseFilterForUser(user));
      return rows.filter(r => r.firmId === scope.firmId && r.deletedAt === scope.deletedAt &&
        scope.OR.some((condition: { leadLawyerId?: string }) => condition.leadLawyerId === r.leadLawyerId));
    });
    expect(await service.lookup(user, 'ผบ1/2569')).toEqual([{ id: 'open', ownRef: 'A', title: 'visible' }]);
  });

  it('matches red and earlier court numbers once per case and caps after exact matching', async () => {
    const { service, findMany } = arrange();
    const row = { redCaseNumber: 'พ12/69', title: 'คดี', ownRef: 'A', proceedings: [] };
    findMany.mockResolvedValue([
      { ...row, id: 'partial', redCaseNumber: 'พ112/69' },
      { ...row, id: 'trial', redCaseNumber: null, proceedings: [row, row] },
      ...Array.from({ length: 6 }, (_, i) => ({ ...row, id: String(i) })),
    ]);
    expect((await service.lookup(user, 'พ. ๑๒ / ๖๙')).map(r => r.id)).toEqual(['trial', '0', '1', '2', '3']);
  });
});
