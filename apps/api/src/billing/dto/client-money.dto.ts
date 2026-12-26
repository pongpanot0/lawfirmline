import { Transform, Type } from 'class-transformer';
import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { CLIENT_MONEY_KINDS, CLIENT_MONEY_METHODS, ClientMoneyKind, ClientMoneyMethod } from '@lawfirm/shared';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class CreateClientMoneyEntryDto {
  @IsIn(CLIENT_MONEY_KINDS)
  kind!: ClientMoneyKind;

  /** Ignored for EXPENSE: the whole expense is paid. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2, allowNaN: false, allowInfinity: false })
  @Min(0.01)
  @Max(9_999_999_999.99)
  amount?: number;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  occurredAt!: string;

  @IsOptional()
  @IsIn(CLIENT_MONEY_METHODS)
  method?: ClientMoneyMethod;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsUUID()
  expenseId?: string;

  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  /** One per opened form, so a double press or a retry records once. */
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  createRequestId!: string;
}

export class VoidClientMoneyEntryDto {
  @Transform(trim)
  @IsString()
  @IsNotEmpty({ message: 'ระบุเหตุผลที่ยกเลิก' })
  @MaxLength(500)
  reason!: string;
}
