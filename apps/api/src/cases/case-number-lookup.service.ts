import { Injectable } from '@nestjs/common';
import { AuthUser } from '@lawfirm/shared';
import { CaseAccessService } from '../common/services/case-access.service';
import { normalizeCaseNumber, sameCaseNumber } from '../common/utils/case-number';
import { PrismaService } from '../prisma/prisma.module';

@Injectable()
export class CaseNumberLookupService {
  constructor(private readonly prisma: PrismaService, private readonly access: CaseAccessService) {}

  async lookup(user: AuthUser, number?: string) {
    if (typeof number !== 'string' || !sameCaseNumber(number, number)) return [];

    // Case mirrors only the current court level. Earlier numbers can still identify a duplicate.
    const numbers = { blackCaseNumber: true, redCaseNumber: true, courtName: true } as const;
    // Numbers are stored as typed, so narrow on their two digit groups here and compare exactly below.
    const digits = normalizeCaseNumber(number).match(/\d+/g)!;
    const thai = digits.map(group => group.replace(/\d/g, d => String.fromCharCode(0x0e50 + Number(d))));
    const numbered = (['blackCaseNumber', 'redCaseNumber'] as const).flatMap(column =>
      [digits, thai].map(groups => ({ AND: groups.map(contains => ({ [column]: { contains } })) })));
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
