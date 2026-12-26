import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsUUID,
  IsInt,
  Min,
  Max,
  IsIn,
  IsString,
  MaxLength,
  IsOptional,
  Matches,
  IsDateString,
  ValidateNested,
  IsObject,
  IsBoolean,
} from "class-validator";
import { FORMATS, LANGUAGES, SOURCE_KINDS, STRUCTURES } from "../questions/question-rules.js";
import { ReuseDto } from "../questions/question.dto.js";
import { SET_LABELS } from "./paper-sets.js";

export const RULE_LIMITS = { section: 20, paper: 60, places: 100 } as const;
export const MAX_QUESTIONS = 300;

export class DifficultyCountsDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  @Max(MAX_QUESTIONS)
  EASY!: number;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  @Max(MAX_QUESTIONS)
  MEDIUM!: number;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  @Max(MAX_QUESTIONS)
  HARD!: number;
}

/** A number of questions to draw at random and what each of them must match. */
export class RuleDto {
  @ApiProperty({ type: Number, minimum: 1, maximum: MAX_QUESTIONS })
  @IsInt()
  @Min(1)
  @Max(MAX_QUESTIONS)
  count!: number;

  @ApiPropertyOptional({
    type: DifficultyCountsDto,
    nullable: true,
    description: "Exact numbers that add up to count. Null accepts any difficulty.",
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DifficultyCountsDto)
  difficulty?: DifficultyCountsDto | null;

  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID()
  offeringId?: string | null;

  @ApiPropertyOptional({ type: [String], description: "Any of these chapters." })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RULE_LIMITS.places)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  chapterIds?: string[];

  @ApiPropertyOptional({ type: [String], description: "Any of these topics." })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RULE_LIMITS.places)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  topicIds?: string[];

  @ApiPropertyOptional({ enum: FORMATS, isArray: true, description: "Any of these formats." })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(FORMATS, { each: true })
  formats?: string[];

  @ApiPropertyOptional({ enum: STRUCTURES, isArray: true, description: "All must apply." })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(STRUCTURES, { each: true })
  structures?: string[];

  @ApiPropertyOptional({ enum: LANGUAGES, nullable: true })
  @IsOptional()
  @IsIn(LANGUAGES)
  language?: string | null;

  @ApiPropertyOptional({
    enum: SOURCE_KINDS,
    isArray: true,
    description: "Any of these kinds of source.",
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn(SOURCE_KINDS, { each: true })
  sources?: string[];

  @ApiPropertyOptional({
    type: Boolean,
    nullable: true,
    description: "true: only previous-year questions; false: none.",
  })
  @IsOptional()
  @IsBoolean()
  pyq?: boolean | null;

  @ApiPropertyOptional({ type: String, maxLength: 160, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(160)
  pyqExam?: string | null;

  @ApiPropertyOptional({ type: Number, minimum: 1950, maximum: 2100, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2100)
  pyqYear?: number | null;
}

export class PlacementDto {
  @ApiProperty({ type: String })
  @IsUUID()
  revisionId!: string;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000000)
  marks?: number | null;

  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    nullable: true,
    description: "The random selection that chose this question. Null when picked by hand.",
  })
  @IsOptional()
  @IsUUID()
  generationId?: string | null;
}

export class SectionDto {
  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(160)
  title!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(4000)
  instructions!: string;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsUUID()
  offeringId?: string | null;

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsIn(FORMATS)
  format?: string | null;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  @Max(1000000)
  marks!: number;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  @Max(1000000)
  negative!: number;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(300)
  answerCount?: number | null;

  @ApiProperty({ type: [PlacementDto] })
  @IsArray()
  @ArrayMaxSize(300)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => PlacementDto)
  questions!: PlacementDto[];

  @ApiPropertyOptional({
    type: [RuleDto],
    nullable: true,
    description: "Random selection rules, kept with the section so it can be drawn again.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RULE_LIMITS.section)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => RuleDto)
  rules?: RuleDto[] | null;
}

export class PaperDto {
  @ApiProperty({ type: String })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ type: String })
  @IsUUID()
  versionId!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(240)
  subtitle!: string;

  @ApiProperty({ type: String })
  @IsString()
  @MaxLength(8000)
  instructions!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  subjects!: string[];

  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  examDate?: string | null;

  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10080)
  minutes?: number | null;

  @ApiPropertyOptional({
    type: Number,
    description:
      "Calculated from the sections, so it is best left out. A value other than the calculated one is refused.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(300000000)
  maximum?: number | null;

  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  @Max(2147483646)
  expectedEdit!: number;

  @ApiProperty({ type: [SectionDto] })
  @IsArray()
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => SectionDto)
  sections!: SectionDto[];

  @ApiPropertyOptional({
    type: String,
    format: "uuid",
    nullable: true,
    description:
      "The published template version a new paper is copied from. A saved paper keeps it: leave it out, or send the same one.",
  })
  @IsOptional()
  @IsUUID()
  blueprintVersionId?: string | null;

  @ApiPropertyOptional({
    type: Number,
    minimum: 1,
    maximum: SET_LABELS.length,
    description:
      "How many sets, A to D, to print: the same questions in different orders. Left out, a saved paper keeps its number and a new one has one set.",
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(SET_LABELS.length)
  setCount?: number;

  @ApiPropertyOptional({
    type: ReuseDto,
    description:
      "Which used questions the paper leaves out. Left out, a saved paper keeps its choice and a new one leaves none out.",
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReuseDto)
  reuse?: ReuseDto;
}

/** A section as a random selection sees it: its limits, its questions and its rules. */
export class DrawSectionDto {
  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID()
  offeringId?: string | null;

  @ApiPropertyOptional({ enum: FORMATS, nullable: true })
  @IsOptional()
  @IsIn(FORMATS)
  format?: string | null;

  @ApiProperty({ type: [String], description: "Revisions that stay in the section." })
  @IsArray()
  @ArrayMaxSize(MAX_QUESTIONS)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  questions!: string[];

  @ApiPropertyOptional({
    type: [RuleDto],
    nullable: true,
    description: "What to add to the section. Leave out to only keep its questions.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(RULE_LIMITS.section)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => RuleDto)
  rules?: RuleDto[] | null;
}

export class DrawScopeDto {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  versionId!: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  subjects!: string[];

  @ApiProperty({
    type: [DrawSectionDto],
    description: "Every section of the paper, in order, so nothing in it is drawn twice.",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => DrawSectionDto)
  sections!: DrawSectionDto[];

  @ApiPropertyOptional({
    type: Boolean,
    description:
      "Count the questions already in a section towards its rules, and only add what is missing. Otherwise the rules' full numbers are added.",
  })
  @IsOptional()
  @IsBoolean()
  fill?: boolean;

  @ApiPropertyOptional({
    type: ReuseDto,
    description: "Never draw a question this rules out. Left out, earlier uses do not matter.",
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReuseDto)
  reuse?: ReuseDto;
}

/** Asks how the questions of a draft, saved or not, have been used before. */
export class UsageDto {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  categoryId!: string;

  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  versionId!: string;

  @ApiProperty({ type: ReuseDto })
  @IsObject()
  @ValidateNested()
  @Type(() => ReuseDto)
  reuse!: ReuseDto;

  @ApiProperty({ type: [String], description: "Revisions of the draft." })
  @IsArray()
  @ArrayMaxSize(MAX_QUESTIONS)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  questions!: string[];
}

export class ReplacedDto {
  @ApiProperty({ type: String, format: "uuid" })
  @IsUUID()
  revisionId!: string;

  @ApiPropertyOptional({ type: String, format: "uuid", nullable: true })
  @IsOptional()
  @IsUUID()
  generationId?: string | null;
}

export class ReplaceDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(0)
  @Max(99)
  section!: number;

  @ApiProperty({
    type: [ReplacedDto],
    description: "One question, or every question of one shared passage.",
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_QUESTIONS)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ReplacedDto)
  questions!: ReplacedDto[];
}

export class DrawDto extends DrawScopeDto {
  @ApiProperty({
    type: String,
    format: "uuid",
    description: "Chosen by the client. The same key and request return the same selection.",
  })
  @IsUUID()
  requestKey!: string;

  @ApiPropertyOptional({
    type: ReplaceDto,
    nullable: true,
    description:
      "Instead of rules: draw others for these questions, by the rule that chose them or, for a question picked by hand, with the same chapter, format, difficulty and language.",
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReplaceDto)
  replace?: ReplaceDto | null;

  @ApiPropertyOptional({
    type: [String],
    description: "Questions (item ids) to choose again only if nothing else matches.",
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_QUESTIONS)
  @ArrayUnique()
  @IsUUID("all", { each: true })
  avoid?: string[];
}

export const STATUSES = ["DRAFT", "FINAL", "ARCHIVED"] as const;
export const METHODS = ["MANUAL", "RANDOM", "MIXED", "EXPERT"] as const;
/** Any paper whose questions count as used. */
const USED = "USED";
const SORTS = ["recent", "oldest", "title"] as const;

export class LibraryQuery {
  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  offset?: number | null;

  @ApiPropertyOptional({
    enum: [...STATUSES, USED],
    description:
      "Without it, drafts and finalized papers. Archived papers only when asked for. USED: finalized and archived papers.",
  })
  @IsOptional()
  @IsIn([...STATUSES, USED])
  status?: (typeof STATUSES)[number] | typeof USED;

  @ApiPropertyOptional({ type: String, maxLength: 200, description: "Words in the title." })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  q?: string;

  @ApiPropertyOptional({ type: String, format: "uuid" })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ enum: METHODS })
  @IsOptional()
  @IsIn(METHODS)
  method?: (typeof METHODS)[number];

  @ApiPropertyOptional({
    enum: SORTS,
    default: "recent",
    description: "By last change or finalization, or by title. Archiving does not count.",
  })
  @IsOptional()
  @IsIn(SORTS)
  sort?: (typeof SORTS)[number];
}

export class DiscardDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  @Max(2147483646)
  expectedEdit!: number;
}

export class DuplicateDto {
  @ApiProperty({
    type: String,
    format: "uuid",
    description:
      "Chosen by the client for one copy. Repeating a request with its key returns that copy; a new key makes another.",
  })
  @IsUUID()
  requestKey!: string;
}

/** The institution's confirmation of one exact paper. */
export class FinalizeDto extends DiscardDto {
  @ApiProperty({
    type: String,
    pattern: "^[0-9a-f]{64}$",
    description: "The digest returned with the draft that was previewed.",
  })
  @Matches(/^[0-9a-f]{64}$/)
  digest!: string;
}
