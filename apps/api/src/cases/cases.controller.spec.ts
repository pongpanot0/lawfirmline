import { CustomFieldValuesService } from '../custom-fields/custom-field-values.service';
import { CustomFieldsService } from '../custom-fields/custom-fields.service';
import { Test, TestingModule } from '@nestjs/testing';
import { CasesController } from './cases.controller';
import { CaseNumberLookupService } from './case-number-lookup.service';
import { CasesService } from './cases.service';
import { AssignmentNotifierService } from '../notifications/assignment-notifier.service';
import { IntakePrecedentAnalysisService } from '../intake/intake-precedent-analysis.service';
import { CaseCommentsService } from './case-comments.service';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CaseAccessGuard } from '../common/guards/case-access.guard';
import { FirmRoleGuard } from '../saas/guards/firm-role.guard';

describe('CasesController', () => {
  let controller: CasesController;
  const numberLookup = { lookup: jest.fn() };
  const mockCasesService = {};
  const mockAnalysisService = { listForCase: jest.fn() };
  const user = { id: 'user-1', firmId: 'firm-1' } as any;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [CasesController],
      providers: [
        { provide: CustomFieldsService, useValue: { listAllForFirm: jest.fn().mockResolvedValue([]) } },
        { provide: CustomFieldValuesService, useValue: {} },
        { provide: CaseNumberLookupService, useValue: numberLookup },
        { provide: CasesService, useValue: mockCasesService },
        { provide: IntakePrecedentAnalysisService, useValue: mockAnalysisService },
        { provide: CaseCommentsService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(CaseAccessGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(FirmRoleGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(CasesController);
  });

  it('routes number lookup before :id and passes the authenticated user', async () => {
    const methods = Object.getOwnPropertyNames(CasesController.prototype);
    expect(Reflect.getMetadata('path', CasesController.prototype.lookupNumber)).toBe('lookup-number');
    expect(methods.indexOf('lookupNumber')).toBeLessThan(methods.indexOf('findOne'));
    numberLookup.lookup.mockResolvedValue([]);
    expect(await controller.lookupNumber(user, 'ผบ1/2569')).toEqual([]);
    expect(numberLookup.lookup).toHaveBeenCalledWith(user, 'ผบ1/2569');
  });

  it('delegates case precedent-analysis listing to the service', async () => {
    mockAnalysisService.listForCase.mockResolvedValue([{ id: 'analysis-1' }]);

    const result = await controller.listPrecedentAnalyses(user, 'case-1');

    expect(mockAnalysisService.listForCase).toHaveBeenCalledWith(user, 'case-1');
    expect(result).toEqual([{ id: 'analysis-1' }]);
  });

  // The guards above are stubbed to always allow, so the delegation test cannot
  // prove access control runs. Assert on the route's declared guard metadata
  // instead — verifying CaseAccessGuard is actually wired to this handler.
  // Known limitation: the guard's own logic is covered by its unit tests, not here.
  it('declares CaseAccessGuard on the precedent-analysis route', () => {
    const guards = Reflect.getMetadata(
      '__guards__',
      CasesController.prototype.listPrecedentAnalyses,
    );
    expect(guards).toContain(CaseAccessGuard);
  });
});
