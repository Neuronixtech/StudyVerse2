import { ApiProperty, ApiPropertyOptional, PickType } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from "class-validator";

import { LOGO_TYPES } from "./logo-image.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
// Empty query parameters mean "not given".
const optionalText = ({ value }: { value: unknown }) =>
  typeof value === "string" && value.trim() === "" ? undefined : trim({ value });
const NONBLANK = /\S/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The most categories one institution can be assigned in one change. */
export const MAX_CATEGORY_GRANTS = 100;
export const INSTITUTION_STATUSES = ["active", "suspended", "all"] as const;

export class InstitutionListQuery {
  @ApiPropertyOptional({
    type: String,
    maxLength: 100,
    description: "Name or contact email contains.",
  })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: INSTITUTION_STATUSES, default: "all" })
  @IsOptional()
  @IsIn(INSTITUTION_STATUSES)
  status?: (typeof INSTITUTION_STATUSES)[number];

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: 10_000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  offset?: number;
}

export class CreateInstitutionDto {
  @ApiProperty({ type: String, minLength: 2, maxLength: 200 })
  @Transform(trim)
  @IsString()
  @Length(2, 200)
  @Matches(NONBLANK)
  name!: string;

  @ApiProperty({
    type: String,
    format: "email",
    description: "The institution's sign-in email. Unique, and it cannot be changed later.",
  })
  @Transform(trim)
  @IsEmail()
  @MaxLength(320)
  contactEmail!: string;
}

const expectedEdit = {
  type: Number,
  description: "The institution's edit counter, as last read.",
} as const;

export class BrandingEditDto {
  @ApiProperty(expectedEdit)
  @IsInt()
  @Min(0)
  expectedEdit!: number;
}

export class RenameInstitutionDto extends PickType(CreateInstitutionDto, ["name"]) {
  @ApiProperty(expectedEdit)
  @IsInt()
  @Min(0)
  expectedEdit!: number;
}

export class UploadLogoDto extends BrandingEditDto {
  @ApiProperty({ enum: LOGO_TYPES })
  @IsIn(LOGO_TYPES)
  mimeType!: string;

  @ApiProperty({
    type: String,
    format: "byte",
    description:
      "The image bytes, base64-encoded: at most 2 MB, 32 to 6000 pixels a side. Stored as a PNG of at most 1000 pixels a side.",
  })
  @IsString()
  @MaxLength(2_800_000)
  data!: string;
}

export class InstitutionReasonDto {
  @ApiProperty({ type: String, minLength: 3, maxLength: 160 })
  @Transform(trim)
  @IsString()
  @Length(3, 160)
  reason!: string;
}

export class AddPeriodDto {
  @ApiProperty({
    type: String,
    format: "date",
    description: "First day of access (YYYY-MM-DD, Asia/Kolkata). Access starts at 00:00 IST.",
  })
  @IsString()
  @Matches(DATE)
  startDate!: string;

  @ApiProperty({
    type: String,
    format: "date",
    description:
      "Last day of access, inclusive (YYYY-MM-DD, Asia/Kolkata). Access ends at 00:00 IST on the next day.",
  })
  @IsString()
  @Matches(DATE)
  endDate!: string;

  @ApiPropertyOptional({
    type: String,
    maxLength: 500,
    description: "For example the invoice or payment reference.",
  })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CancelPeriodDto {
  @ApiProperty({ type: String, minLength: 3, maxLength: 500 })
  @Transform(trim)
  @IsString()
  @Length(3, 500)
  reason!: string;
}

export class ReplaceCategoriesDto {
  @ApiProperty({
    type: [String],
    format: "uuid",
    description: "The complete set of licensed categories.",
  })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MAX_CATEGORY_GRANTS)
  @IsUUID("all", { each: true })
  categoryIds!: string[];

  @ApiProperty({ type: Number, description: "The institution's edit counter, as last read." })
  @IsInt()
  @Min(0)
  expectedEdit!: number;
}

export class AcceptInstitutionDto {
  @ApiProperty({ type: String })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string;

  @ApiProperty({ type: String, minLength: 15, maxLength: 256 })
  @IsString()
  @Length(15, 256)
  newPassword!: string;
}
