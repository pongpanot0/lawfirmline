import { Injectable } from '@nestjs/common';
import { AuthUser } from '@lawfirm/shared';
import { CaseAccessService } from '../common/services/case-access.service';
import { sameCaseNumber } from '../common/utils/case-number';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class CaseNumberLookupService {
  constructor(private readonly prisma: PrismaService, private readonly access: CaseAccessService) {}

  async lookup(user: AuthUser, number?: string) {
    if (typeof number !== 'string' || !sameCaseNumber(number, number)) return [];

    // Case mirrors only the current court level. Earlier numbers can still identify a duplicate.
    const numbers = { blackCaseNumber: true, redCaseNumber: true } as const;
    const numbered = [{ blackCaseNumber: { contains: '/' } }, { redCaseNumber: { contains: '/' } }];
    const rows = await this.prisma.case.findMany({
      where: {
        firmId: user.firmId, deletedAt: null,
        AND: [this.access.getCaseFilterForUser(user), { OR: [...numbered, { proceedings: { some: { OR: numbered } } }] }],
      },
      select: { id: true, ownRef: true, title: true, ...numbers, proceedings: { select: numbers } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    return rows.filter(row => [row, ...row.proceedings].some(p =>
      sameCaseNumber(p.blackCaseNumber, number) || sameCaseNumber(p.redCaseNumber, number),
    )).slice(0, 5).map(({ id, ownRef, title }) => ({ id, ownRef, title }));
  }
}
