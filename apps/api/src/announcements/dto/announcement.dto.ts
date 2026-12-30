import type { AnnouncementInput, FirmRole } from '@lawfirm/shared';
import { IsArray, IsBoolean, IsString, ValidateIf } from 'class-validator';

// Both POST and PATCH send a full form. Leave content rules and Thai messages to validateAnnouncement.
export class AnnouncementDto implements AnnouncementInput {
  @IsString() title!: string;
  @IsString() body!: string;
  @IsBoolean() showWeb!: boolean;
  @IsBoolean() showMobile!: boolean;
  @ValidateIf((_, value) => value !== null) @IsString() webPath!: string | null;
  @ValidateIf((_, value) => value !== null) @IsString() mobilePath!: string | null;
  @ValidateIf((_, value) => value !== null) @IsString() minMobileVersion!: string | null;
  @IsArray() @IsString({ each: true }) roles!: FirmRole[];
  @IsString() startsOn!: string;
  @IsString() endsOn!: string;
  @IsBoolean() publish!: boolean;
}
