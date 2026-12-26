import { ApiProperty, ApiPropertyOptional, IntersectionType } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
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
import { LIMITS } from "./taxonomy.support.js";

const trim = ({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value);
const upper = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toUpperCase() : value;
const lower = ({ value }: { value: unknown }) =>
  typeof value === "string" ? value.trim().toLowerCase() : value;
// Empty query parameters mean "not given".
const optionalText = ({ value }: { value: unknown }) =>
  typeof value === "string" && value.trim() === "" ? undefined : trim({ value });

export const STATUSES = ["active", "archived", "all"] as const;
export type Status = (typeof STATUSES)[number];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CATALOGUE_CODE = /^[A-Z0-9][A-Z0-9_-]{0,63}$/;
const CONTENT_CODE = /^[A-Z0-9][A-Z0-9._-]{0,63}$/;
const YEAR = /^[0-9]{4}(-[0-9]{2}|-[0-9]{4})?$/;
const NONBLANK = /\S/;

// ----- Queries ---------------------------------------------------------------------

export class PageQuery {
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: LIMITS.maxPageSize })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LIMITS.maxPageSize)
  limit?: number;

  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: LIMITS.maxOffset })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(LIMITS.maxOffset)
  offset?: number;
}

export class CatalogueQuery extends PageQuery {
  @ApiPropertyOptional({ type: String, maxLength: 100, description: "Name or code contains." })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: STATUSES, default: "active" })
  @IsOptional()
  @IsIn(STATUSES)
  status?: Status;
}

/** Filters shared by programme and syllabus lists. */
class ProgrammeFilter extends PageQuery {
  @ApiPropertyOptional({ enum: STATUSES, default: "active" })
  @IsOptional()
  @IsIn(STATUSES)
  status?: Status;
  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() boardId?: string;
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() levelId?: string;
}

export class ProgrammeQuery extends ProgrammeFilter {
  @ApiPropertyOptional({
    type: String,
    maxLength: 100,
    description: "Category, board or level name contains.",
  })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class SyllabusQuery extends ProgrammeFilter {
  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @IsUUID()
  programmeId?: string;

  @ApiPropertyOptional({ type: String, maxLength: 100, description: "Name or year contains." })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;
}

/** A bounded, searchable selector list. */
export class SelectorQuery extends PageQuery {
  @ApiPropertyOptional({ type: String, maxLength: 100, description: "Name contains." })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;
}

export class PathQuery extends PageQuery {
  @ApiPropertyOptional({
    type: String,
    maxLength: 100,
    description: "Syllabus name, academic year, board or level name contains.",
  })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() boardId?: string;
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() levelId?: string;
}

export class SearchQuery {
  @ApiProperty({ type: String, minLength: 1, maxLength: 100 })
  @Transform(trim)
  @IsString()
  @Length(1, 100)
  q!: string;
}

// ----- Bodies ----------------------------------------------------------------------

/** Every change to an existing record names the edit it was based on. */
export class TaxonomyEditDto {
  @ApiProperty({ type: Number, minimum: 0 }) @IsInt() @Min(0) expectedEdit!: number;
}

/** Archive or restore of a shared exam category or subject (Owner only). */
export class SharedArchiveDto extends TaxonomyEditDto {
  @ApiPropertyOptional({
    type: Boolean,
    default: false,
    description:
      "Required (true) when courses, tests or bookstore products use the entry: archiving hides it there too, and restoring shows it again.",
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeImpact?: boolean;
}

export class CreateCategoryDto {
  @ApiProperty({ type: String, minLength: 2, maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  @Matches(NONBLANK)
  name!: string;

  @ApiProperty({ type: String, maxLength: 140, pattern: SLUG.source })
  @Transform(lower)
  @IsString()
  @Length(1, 140)
  @Matches(SLUG, { message: "slug must use lower-case letters, digits and single hyphens" })
  slug!: string;

  @ApiPropertyOptional({ type: String, maxLength: 2000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;
}

export class UpdateCategoryDto extends TaxonomyEditDto {
  @ApiPropertyOptional({ type: String, minLength: 2, maxLength: 120 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  @Matches(NONBLANK)
  name?: string;

  @ApiPropertyOptional({ type: String, maxLength: 2000, nullable: true })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(2000)
  description?: string;
}

export class CreateSubjectDto {
  @ApiProperty({ type: String, minLength: 2, maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  @Matches(NONBLANK)
  name!: string;

  @ApiProperty({ type: String, maxLength: 140, pattern: SLUG.source })
  @Transform(lower)
  @IsString()
  @Length(1, 140)
  @Matches(SLUG, { message: "slug must use lower-case letters, digits and single hyphens" })
  slug!: string;
}

export class TaxonomyRenameDto extends TaxonomyEditDto {
  @ApiProperty({ type: String, minLength: 2, maxLength: 160 })
  @Transform(trim)
  @IsString()
  @Length(2, 160)
  @Matches(NONBLANK)
  name!: string;
}

export class SubjectRenameDto extends TaxonomyEditDto {
  @ApiProperty({ type: String, minLength: 2, maxLength: 120 })
  @Transform(trim)
  @IsString()
  @Length(2, 120)
  @Matches(NONBLANK)
  name!: string;
}

export class CreateCodedEntryDto {
  @ApiProperty({ type: String, maxLength: 64, pattern: CATALOGUE_CODE.source })
  @Transform(upper)
  @IsString()
  @Matches(CATALOGUE_CODE, {
    message: "code must use letters, digits, hyphens and underscores (up to 64)",
  })
  code!: string;

  @ApiProperty({ type: String, minLength: 2, maxLength: 160 })
  @Transform(trim)
  @IsString()
  @Length(2, 160)
  @Matches(NONBLANK)
  name!: string;
}

export class CreateProgrammeDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() categoryId!: string;
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() boardId?: string;
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() levelId?: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The dates of the academic year. Both or neither. */
class SyllabusPeriodDto {
  @ApiPropertyOptional({
    type: String,
    format: "date",
    nullable: true,
    description:
      "First day of the academic year (Asia/Kolkata). Institutions can leave out questions used in the current one. Left out: unchanged. Null: not entered.",
  })
  @IsOptional()
  @Matches(DAY)
  @IsDateString({ strict: true })
  startsOn?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: "date",
    nullable: true,
    description: "Its last day, inclusive.",
  })
  @IsOptional()
  @Matches(DAY)
  @IsDateString({ strict: true })
  endsOn?: string | null;
}

export class UpdateSyllabusDto extends IntersectionType(TaxonomyRenameDto, SyllabusPeriodDto) {}

export class CreateSyllabusDto extends SyllabusPeriodDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() programmeId!: string;

  @ApiProperty({ type: String, example: "2026-27", pattern: YEAR.source })
  @Transform(trim)
  @IsString()
  @Matches(YEAR, { message: "academicYear must look like 2026, 2026-27 or 2026-2027" })
  academicYear!: string;

  @ApiProperty({ type: String, minLength: 2, maxLength: 160 })
  @Transform(trim)
  @IsString()
  @Length(2, 160)
  @Matches(NONBLANK)
  name!: string;
}

export class CreateSyllabusVersionDto {
  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    description:
      "Copy subjects, chapters and topics (with new IDs) from an edition of the same category.",
  })
  @IsOptional()
  @IsUUID()
  cloneFromVersionId?: string;
}

export class CreateOfferingDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() subjectId!: string;

  @ApiPropertyOptional({
    type: String,
    maxLength: 160,
    description: "Defaults to the subject name.",
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(2, 160)
  @Matches(NONBLANK)
  label?: string;
}

export class RelabelOfferingDto extends TaxonomyEditDto {
  @ApiProperty({ type: String, minLength: 2, maxLength: 160 })
  @Transform(trim)
  @IsString()
  @Length(2, 160)
  @Matches(NONBLANK)
  label!: string;
}

export class CreateTaxonomyEntryDto {
  @ApiProperty({ type: String, maxLength: 64, pattern: CONTENT_CODE.source })
  @Transform(upper)
  @IsString()
  @Matches(CONTENT_CODE, {
    message: "code must use letters, digits, dots, hyphens and underscores (up to 64)",
  })
  code!: string;

  @ApiProperty({ type: String, minLength: 1, maxLength: 240 })
  @Transform(trim)
  @IsString()
  @Length(1, 240)
  @Matches(NONBLANK)
  name!: string;
}

export class UpdateTaxonomyEntryDto extends TaxonomyEditDto {
  @ApiPropertyOptional({ type: String, maxLength: 64, pattern: CONTENT_CODE.source })
  @IsOptional()
  @Transform(upper)
  @IsString()
  @Matches(CONTENT_CODE, {
    message: "code must use letters, digits, dots, hyphens and underscores (up to 64)",
  })
  code?: string;

  @ApiPropertyOptional({ type: String, minLength: 1, maxLength: 240 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 240)
  @Matches(NONBLANK)
  name?: string;
}

export class TaxonomyOrderDto {
  @ApiProperty({
    type: [String],
    format: "uuid",
    description: "Every sibling, in the new order. A partial or stale list is refused.",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(LIMITS.levels)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  ids!: string[];
}
