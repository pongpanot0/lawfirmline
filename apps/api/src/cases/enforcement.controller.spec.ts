import { RequestMethod } from '@nestjs/common';
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CaseAccessGuard } from '../common/guards/case-access.guard';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { CourtWorkflowController } from './court-workflow.controller';
import {
  CreateEnforcementAssetDto, CreateEnforcementRecoveryDto, UpdateEnforcementAssetDto, VoidEnforcementRecoveryDto,
} from './dto/enforcement.dto';
import { EnforcementController } from './enforcement.controller';

describe('enforcement API', () => {
  it('protects the whole controller like court workflow, including all writes', () => {
    expect(Reflect.getMetadata(PATH_METADATA, EnforcementController)).toBe('cases/:caseId/enforcement');
    const guards = Reflect.getMetadata(GUARDS_METADATA, EnforcementController);
    expect(guards).toEqual([JwtAuthGuard, CaseAccessGuard]);
    expect(guards).toEqual(Reflect.getMetadata(GUARDS_METADATA, CourtWorkflowController));
    const routes = Object.entries({
      view: [RequestMethod.GET, '/'], update: [RequestMethod.PATCH, '/'],
      createAsset: [RequestMethod.POST, 'assets'], updateAsset: [RequestMethod.PATCH, 'assets/:id'],
      deleteAsset: [RequestMethod.DELETE, 'assets/:id'], createRecovery: [RequestMethod.POST, 'recoveries'],
      voidRecovery: [RequestMethod.POST, 'recoveries/:id/void'],
    });
    for (const [name, [method, path]] of routes) {
      const handler = EnforcementController.prototype[name as keyof EnforcementController];
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(method);
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
    }
  });

  it('allows nullable asset details to clear but requires a kind, status and description when supplied', async () => {
    expect(await validate(plainToInstance(UpdateEnforcementAssetDto, { estimatedValue: null, nextAt: null, note: null }))).toEqual([]);
    for (const patch of [{ description: ' ' }, { kind: null }, { status: null }, { status: 'UNKNOWN' },
      { estimatedValue: -1 }, { estimatedValue: 1.001 }, { nextAt: '2025-01-01T00:00:00Z' }]) {
      expect(await validate(plainToInstance(UpdateEnforcementAssetDto, patch))).not.toEqual([]);
    }
    expect(await validate(plainToInstance(CreateEnforcementAssetDto, {}))).toHaveLength(2);
    expect(await validate(plainToInstance(CreateEnforcementAssetDto, { kind: 'LAND', description: 'ที่ดิน' }))).toEqual([]);
  });

  it('requires a positive Decimal(15,2) recovery and a non-blank void reason', async () => {
    const errors = (amount: number) => validate(plainToInstance(CreateEnforcementRecoveryDto, { amount, receivedAt: '2025-01-01' }));
    for (const amount of [0, -1, 0.001, 10_000_000_000_000]) expect(await errors(amount)).not.toEqual([]);
    expect(await errors(0.01)).toEqual([]);
    expect(await errors(9_999_999_999_999.99)).toEqual([]);
    expect(await validate(plainToInstance(VoidEnforcementRecoveryDto, { reason: '  ' }))).not.toEqual([]);
  });
});
