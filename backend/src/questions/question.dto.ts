import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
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
import { IMAGE_TYPES } from "./question-media.js";
import {
  DIFFICULTIES,
  FORMATS,
  LANGUAGES,
  QUESTION_LIMITS,
  SOURCE_KINDS,
  STRUCTURES,
} from "./question-rules.js";
import { LIST_LIMITS } from "./question.support.js";
import { MAX_REUSE_PAPERS, REUSE_POLICIES } from "./question-usage.js";

const optionalText = ({ value }: { value: unknown }) =>
  typeof value === "string" && value.trim() === ""
    ? undefined
    : typeof value === "string"
      ? value.trim()
      : value;
// A query list: "A,B" or repeated parameters.
const list = ({ value }: { value: unknown }) => {
  const parts = (Array.isArray(value) ? value : [value])
    .flatMap((v) => (typeof v === "string" ? v.split(",") : []))
    .map((v) => v.trim())
    .filter(Boolean);
  return parts.length ? [...new Set(parts)] : undefined;
};
const flag = ({ value }: { value: unknown }) =>
  value === "true" ? true : value === "false" ? false : value;
const NONBLANK = /\S/;
const POLICY =
  "Which of the institution's own earlier uses rule a question out. Only finalized and archived papers count. ALL: none does. DAYS_30, DAYS_90: the days before today, in India. YEAR: the current academic year. PAPERS: the papers named. USED: any use.";

/** Which questions a paper leaves out because the institution has used them. */
export class ReuseDto {
  @ApiProperty({ enum: REUSE_POLICIES, description: POLICY })
  @IsIn(REUSE_POLICIES)
  policy!: (typeof REUSE_POLICIES)[number];

  @ApiPropertyOptional({
    type: [String],
    description: "The institution's finalized or archived papers, with PAPERS and only then.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_REUSE_PAPERS)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  paperIds?: string[];
}
const content = { type: "object", description: "A version 1 content document." } as const;

// ----- Content ---------------------------------------------------------------------

export class OptionDto {
  @ApiPropertyOptional({ type: String, format: "uuid", description: "Keep to preserve identity." })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({ ...content, additionalProperties: true })
  @IsObject()
  body!: Record<string, unknown>;
}

export class SourceDto {
  @ApiProperty({ enum: SOURCE_KINDS })
  @IsIn(SOURCE_KINDS)
  kind!: string;

  @ApiPropertyOptional({ type: String, maxLength: 160, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  examName?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1950, maximum: 2100 })
  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2100)
  examYear?: number | null;

  @ApiPropertyOptional({ type: String, maxLength: 64, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  examSession?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 300, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reference?: string | null;

  @ApiPropertyOptional({ type: String, maxLength: 120, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  originalId?: string | null;
}

/** Placement and content of a draft. Answers and solutions are separate fields. */
class QuestionContentDto {
  @ApiProperty({ type: String, format: "uuid", description: "Active syllabus edition." })
  @IsUUID()
  versionId!: string;

  @ApiProperty({ type: String, format: "uuid", description: "Subject (offering) of the edition." })
  @IsUUID()
  offeringId!: string;

  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID()
  chapterId?: string | null;

  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID()
  topicId?: string | null;

  @ApiProperty({ enum: FORMATS })
  @IsIn(FORMATS)
  format!: string;

  @ApiPropertyOptional({ enum: STRUCTURES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(STRUCTURES.length)
  @IsIn(STRUCTURES, { each: true })
  structures?: string[];

  @ApiPropertyOptional({ enum: DIFFICULTIES, nullable: true })
  @IsOptional()
  @IsIn(DIFFICULTIES)
  difficulty?: string | null;

  @ApiPropertyOptional({ enum: LANGUAGES, default: "en" })
  @IsOptional()
  @IsIn(LANGUAGES)
  language?: string;

  @ApiProperty({ ...content, additionalProperties: true })
  @IsObject()
  body!: Record<string, unknown>;

  @ApiPropertyOptional({ type: [OptionDto], description: "MCQ choices." })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUESTION_LIMITS.choices.max)
  @ValidateNested({ each: true })
  @Type(() => OptionDto)
  options?: OptionDto[];

  @ApiPropertyOptional({ type: [OptionDto], description: "Matching: left column." })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUESTION_LIMITS.matchSide.max)
  @ValidateNested({ each: true })
  @Type(() => OptionDto)
  left?: OptionDto[];

  @ApiPropertyOptional({ type: [OptionDto], description: "Matching: right column." })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUESTION_LIMITS.matchSide.max)
  @ValidateNested({ each: true })
  @Type(() => OptionDto)
  right?: OptionDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: "4",
    description: "Suggested marks.",
  })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,3}(\.[0-9]{1,2})?$/)
  marks?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: "1" })
  @IsOptional()
  @IsString()
  @Matches(/^[0-9]{1,3}(\.[0-9]{1,2})?$/)
  negativeMarks?: string | null;

  @ApiPropertyOptional({ type: [SourceDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUESTION_LIMITS.sources)
  @ValidateNested({ each: true })
  @Type(() => SourceDto)
  sources?: SourceDto[];

  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID()
  passageId?: string | null;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 50 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  passageOrder?: number | null;

  @ApiPropertyOptional({
    type: "object",
    nullable: true,
    additionalProperties: true,
    description: "Restricted: the answer key. Omit to keep it; needs question.answers.read.",
  })
  @IsOptional()
  @IsObject()
  answer?: Record<string, unknown> | null;

  @ApiPropertyOptional({
    ...content,
    nullable: true,
    additionalProperties: true,
    description: "Restricted: the detailed solution. Omit to keep it; needs question.answers.read.",
  })
  @IsOptional()
  @IsObject()
  solution?: Record<string, unknown> | null;
}

export class CreateQuestionDto extends QuestionContentDto {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  categoryId!: string;
}

export class SaveDraftDto extends QuestionContentDto {
  @ApiProperty({ type: Number, description: "The revision's edit counter." })
  @IsInt()
  @Min(0)
  expectedEdit!: number;
}

export class ExpectedEditDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  expectedEdit!: number;
}

export class ApproveDto extends ExpectedEditDto {
  @ApiPropertyOptional({
    type: Boolean,
    description: "Owner only: confirms reviewing a question they wrote or edited.",
  })
  @IsOptional()
  @IsBoolean()
  acknowledgeSelfReview?: boolean;
}

export class ReasonDto extends ExpectedEditDto {
  @ApiProperty({ type: String, maxLength: 500 })
  @IsString()
  @MaxLength(500)
  @Matches(NONBLANK, { message: "reason must not be empty" })
  reason!: string;
}

export class OptionalReasonDto extends ExpectedEditDto {
  @ApiPropertyOptional({ type: String, maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

// ----- Passages and media ----------------------------------------------------------

export class CreatePassageDto {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    description: "Revise an existing passage: the new one joins its family.",
  })
  @IsOptional()
  @IsUUID()
  familyId?: string;

  @ApiProperty({ type: String, maxLength: 200 })
  @IsString()
  @MaxLength(200)
  @Matches(NONBLANK, { message: "title must not be empty" })
  title!: string;

  @ApiPropertyOptional({ enum: LANGUAGES, default: "en" })
  @IsOptional()
  @IsIn(LANGUAGES)
  language?: string;

  @ApiProperty({ ...content, additionalProperties: true })
  @IsObject()
  body!: Record<string, unknown>;
}

export class UploadImageDto {
  @ApiProperty({ type: String, format: "uuid", description: "Images belong to one exam category." })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ enum: IMAGE_TYPES })
  @IsIn(IMAGE_TYPES)
  mimeType!: string;

  @ApiProperty({ type: String, format: "byte", description: "The image bytes, base64-encoded." })
  @IsString()
  @MaxLength(4_200_000)
  data!: string;
}

// ----- Queries ---------------------------------------------------------------------

export class PageQuery {
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: LIST_LIMITS.maxPageSize })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LIST_LIMITS.maxPageSize)
  limit?: number;

  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: LIST_LIMITS.maxOffset })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(LIST_LIMITS.maxOffset)
  offset?: number;
}

/** Filters shared by the administrative list and the institution browser. */
export class QuestionFilterQuery extends PageQuery {
  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @Transform(optionalText)
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ type: String, format: "uuid", description: "Syllabus edition." })
  @IsOptional()
  @Transform(optionalText)
  @IsUUID()
  versionId?: string;

  @ApiPropertyOptional({ type: String, format: "uuid", description: "Subject (offering)." })
  @IsOptional()
  @Transform(optionalText)
  @IsUUID()
  offeringId?: string;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @Transform(optionalText)
  @IsUUID()
  chapterId?: string;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @Transform(optionalText)
  @IsUUID()
  topicId?: string;

  @ApiPropertyOptional({ enum: DIFFICULTIES, isArray: true, description: "Comma-separated." })
  @IsOptional()
  @Transform(list)
  @IsIn(DIFFICULTIES, { each: true })
  difficulty?: string[];

  @ApiPropertyOptional({ enum: FORMATS, isArray: true, description: "Comma-separated." })
  @IsOptional()
  @Transform(list)
  @IsIn(FORMATS, { each: true })
  format?: string[];

  @ApiPropertyOptional({ enum: STRUCTURES, isArray: true, description: "All must apply." })
  @IsOptional()
  @Transform(list)
  @IsIn(STRUCTURES, { each: true })
  structure?: string[];

  @ApiPropertyOptional({
    type: Boolean,
    description: "true: only previous-year questions; false: none.",
  })
  @IsOptional()
  @Transform(flag)
  @IsBoolean()
  pyq?: boolean;

  @ApiPropertyOptional({ type: String, maxLength: 160, description: "PYQ examination name." })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(160)
  pyqExam?: string;

  @ApiPropertyOptional({ type: Number, minimum: 1950, maximum: 2100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1950)
  @Max(2100)
  pyqYear?: number;

  @ApiPropertyOptional({ type: String, maxLength: 100, description: "Words in the question." })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ["newest", "oldest"], default: "newest" })
  @IsOptional()
  @IsIn(["newest", "oldest"])
  sort?: "newest" | "oldest";
}

export const ADMIN_STATUSES = [
  "DRAFT",
  "IN_REVIEW",
  "APPROVED",
  "PUBLISHED",
  "ARCHIVED",
  "ALL",
] as const;

export class BankFilterQuery extends QuestionFilterQuery {
  @ApiPropertyOptional({
    type: [String],
    description: "Limit the pool to these syllabus offerings (comma-separated UUIDs).",
  })
  @IsOptional()
  @Transform(list)
  @ArrayMaxSize(100)
  @IsUUID("all", { each: true })
  offeringIds?: string[];

  @ApiPropertyOptional({
    enum: REUSE_POLICIES,
    default: "ALL",
    description: `${POLICY} YEAR needs versionId.`,
  })
  @IsOptional()
  @IsIn(REUSE_POLICIES)
  reusePolicy?: (typeof REUSE_POLICIES)[number];

  @ApiPropertyOptional({
    type: [String],
    description: "With PAPERS: those papers (comma-separated UUIDs).",
  })
  @IsOptional()
  @Transform(list)
  @ArrayMaxSize(MAX_REUSE_PAPERS)
  @IsUUID("all", { each: true })
  reusePaperIds?: string[];

  @ApiPropertyOptional({
    type: Boolean,
    description: "true: also list the questions the policy leaves out, each marked as such.",
  })
  @IsOptional()
  @Transform(flag)
  @IsBoolean()
  showUsed?: boolean;
}

export class AdminQuestionQuery extends QuestionFilterQuery {
  @ApiPropertyOptional({
    enum: ADMIN_STATUSES,
    default: "ALL",
    description:
      "Workflow state of the newest revision. PUBLISHED: no change pending. ALL excludes archived questions.",
  })
  @IsOptional()
  @IsIn(ADMIN_STATUSES)
  status?: (typeof ADMIN_STATUSES)[number];

  @ApiPropertyOptional({ enum: ["updated", "created"], default: "updated" })
  @IsOptional()
  @IsIn(["updated", "created"])
  order?: "updated" | "created";
}

export class PassageQuery extends PageQuery {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({ type: String, maxLength: 100 })
  @IsOptional()
  @Transform(optionalText)
  @IsString()
  @MaxLength(100)
  q?: string;
}
