import { ApiProperty, ApiPropertyOptional, OmitType } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";
import { SectionDto } from "../papers/paper.dto.js";
import { ReuseDto } from "../questions/question.dto.js";

const NONBLANK = /\S/;
export const PAGE = 20;
export const BLUEPRINT_STATUSES = ["ALL", "DRAFT", "PUBLISHED", "ARCHIVED"] as const;

class ListQuery {
  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: 10000 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  offset?: number;

  @ApiPropertyOptional({ type: String, maxLength: 100, description: "Name contains." })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === "string" ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}
export class TemplateQuery extends ListQuery {}
export class SupplyDto {
  @ApiPropertyOptional({
    type: ReuseDto,
    description: "Count only questions this leaves available. Left out: every question.",
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReuseDto)
  reuse?: ReuseDto;
}
export class BlueprintQuery extends ListQuery {
  @ApiPropertyOptional({
    enum: BLUEPRINT_STATUSES,
    default: "ALL",
    description: "DRAFT: has a draft. PUBLISHED: offered to institutions. ALL excludes archived.",
  })
  @IsOptional()
  @IsIn(BLUEPRINT_STATUSES)
  status?: (typeof BLUEPRINT_STATUSES)[number];
}
export class FacetQuery {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  categoryId!: string;
}

export class ExpectedDto {
  @ApiProperty({ type: Number, description: "The edit counter that was loaded." })
  @IsInt()
  @Min(0)
  @Max(2147483646)
  expectedEdit!: number;
}
export class WithdrawDto extends ExpectedDto {
  @ApiProperty({ type: String, maxLength: 1000 })
  @IsString()
  @MaxLength(1000)
  @Matches(NONBLANK, { message: "reason must not be empty" })
  reason!: string;
}
class NameDto {
  @ApiProperty({ type: String, maxLength: 160 })
  @IsString()
  @MaxLength(160)
  @Matches(NONBLANK, { message: "name must not be empty" })
  name!: string;
}
export class CreateBlueprintDto extends NameDto {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ type: String, format: "uuid", description: "An active syllabus edition." })
  @IsUUID()
  versionId!: string;
}
export class RenameDto extends NameDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  @Max(2147483646)
  expectedEdit!: number;
}
export class NewVersionDto extends ExpectedDto {
  @ApiProperty({
    type: String,
    format: "uuid",
    description: "The version of this blueprint to copy.",
  })
  @IsUUID()
  fromId!: string;

  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    nullable: true,
    description: "Another active syllabus edition of the category. Leave out to keep the edition.",
  })
  @IsOptional()
  @IsUUID()
  versionId?: string | null;
}

/** A section as papers have it. Its rules say how many questions it presents. */
export class BlueprintSectionDto extends OmitType(SectionDto, ["questions"] as const) {}

export class KeptUnresolvedDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  @Max(100000)
  id!: number;

  @ApiProperty({ type: Number, nullable: true, description: "Where its section is now." })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  section!: number | null;

  @ApiProperty({ type: Number, nullable: true, description: "Where its rule is now." })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  rule!: number | null;
}

export class BlueprintDraftDto extends ExpectedDto {
  @ApiProperty({ type: String, maxLength: 2000, description: "Shown to institutions." })
  @IsString()
  @MaxLength(2000)
  description!: string;

  @ApiProperty({
    type: String,
    maxLength: 2000,
    description: "Where the pattern comes from and who verified it. Never shown to institutions.",
  })
  @IsString()
  @MaxLength(2000)
  source!: string;

  @ApiProperty({ type: [String], description: "Empty means all subjects of the edition." })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  subjects!: string[];

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 10080, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10080)
  minutes?: number | null;

  @ApiProperty({ type: String, maxLength: 8000 })
  @IsString()
  @MaxLength(8000)
  instructions!: string;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    description: "Hundredths of a mark. Must equal the sections' total to publish.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(300000000)
  maximum?: number | null;

  @ApiProperty({ type: [BlueprintSectionDto] })
  @IsArray()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => BlueprintSectionDto)
  sections!: BlueprintSectionDto[];

  @ApiPropertyOptional({
    type: [KeptUnresolvedDto],
    description: "Unresolved choices of the saved draft that stay open.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10000)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => KeptUnresolvedDto)
  unresolved?: KeptUnresolvedDto[];

  @ApiPropertyOptional({
    type: [Number],
    description:
      "Ids of unresolved choices the author has decided on. Every one of the saved draft must be named here or in `unresolved`.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10000)
  @ArrayUnique()
  @IsInt({ each: true })
  resolved?: number[];
}
