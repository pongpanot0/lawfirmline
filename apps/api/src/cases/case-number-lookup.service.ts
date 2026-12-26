import { Injectable } from '@nestjs/common';
import { AuthUser } from '@lawfirm/shared';
import { CaseAccessService } from '../common/services/case-access.service';
import { mayHoldCaseNumber, sameCaseNumber } from '../common/utils/case-number';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class CaseNumberLookupService {
  constructor(private readonly prisma: PrismaService, private readonly access: CaseAccessService) {}

  async lookup(user: AuthUser, number?: string) {
    if (typeof number !== 'string' || !sameCaseNumber(number, number)) return [];

    // Case mirrors only the current court level. Earlier numbers can still identify a duplicate.
    const numbers = { blackCaseNumber: true, redCaseNumber: true, courtName: true } as const;
    const numbered = [...mayHoldCaseNumber('blackCaseNumber', number), ...mayHoldCaseNumber('redCaseNumber', number)];
    const rows = await this.prisma.case.findMany({
      where: {
        firmId: user.firmId, deletedAt: null,
        AND: [this.access.getCaseFilterForUser(user), { OR: [...numbered, { proceedings: { some: { OR: numbered } } }] }],
      },
      select: { id: true, ownRef: true, title: true, leadLawyer: { select: { firstName: true, lastName: true } }, ...numbers, proceedings: { select: numbers } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    });
    return rows.flatMap(({ id, ownRef, title, leadLawyer, ...row }) => {
      // The same number can exist at two courts, so name the court that issued the one that matched.
      const match = [row, ...row.proceedings].find(p =>
        sameCaseNumber(p.blackCaseNumber, number) || sameCaseNumber(p.redCaseNumber, number));
      return match ? [{ id, ownRef, title, courtName: match.courtName, leadLawyerName: `${leadLawyer.firstName} ${leadLawyer.lastName}`.trim() }] : [];
    }).slice(0, 5);
  }
}
