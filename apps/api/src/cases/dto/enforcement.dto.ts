import {
  ENFORCEMENT_ASSET_KINDS, ENFORCEMENT_ASSET_STATUSES, EnforcementAssetKind, EnforcementAssetStatus,
} from '@lawfirm/shared';
import { Transform } from 'class-transformer';
import {
  IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => typeof value === 'string' ? value.trim() : value;
const supplied = (_: unknown, value: unknown) => value !== undefined;
const day = /^\d{4}-\d{2}-\d{2}$/;
const maxAmount = 9_999_999_999_999.99;

export class UpdateEnforcementDto {
  @IsOptional() @Matches(day)
  decreeAt?: string | null;

  @IsOptional() @Matches(day)
  writAt?: string | null;

  @IsOptional() @Matches(day)
  officeFiledAt?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(300)
  officeName?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(100)
  officeFileNo?: string | null;

  @IsOptional() @Matches(day)
  nextSearchAt?: string | null;
}

class AssetDetailsDto {
  @ValidateIf(supplied) @IsIn(ENFORCEMENT_ASSET_STATUSES)
  status?: EnforcementAssetStatus;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(maxAmount)
  estimatedValue?: number | null;

  @IsOptional() @Matches(day)
  nextAt?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  note?: string | null;
}

export class CreateEnforcementAssetDto extends AssetDetailsDto {
  @IsIn(ENFORCEMENT_ASSET_KINDS)
  kind!: EnforcementAssetKind;

  @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(1000)
  description!: string;
}

export class UpdateEnforcementAssetDto extends AssetDetailsDto {
  @ValidateIf(supplied) @IsIn(ENFORCEMENT_ASSET_KINDS)
  kind?: EnforcementAssetKind;

  @ValidateIf(supplied) @Transform(trim) @IsString() @IsNotEmpty() @MaxLength(1000)
  description?: string;
}

export class CreateEnforcementRecoveryDto {
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(maxAmount)
  amount!: number;

  @Matches(day)
  receivedAt!: string;

  @IsOptional() @IsUUID()
  assetId?: string | null;

  @IsOptional() @Transform(trim) @IsString() @MaxLength(1000)
  note?: string | null;
}

export class VoidEnforcementRecoveryDto {
  @Transform(trim) @IsString() @IsNotEmpty({ message: 'ระบุเหตุผลที่ยกเลิก' }) @MaxLength(500)
  reason!: string;
}
