import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import {
  IsArray,
  ArrayMaxSize,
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
} from "class-validator";
import { FORMATS } from "../questions/question-rules.js";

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

  @ApiPropertyOptional({ type: Number })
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
}

export class PageQuery {
  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1000000)
  offset?: number | null;
}

export class DiscardDto {
  @ApiProperty({ type: Number })
  @IsInt()
  @Min(1)
  @Max(2147483646)
  expectedEdit!: number;
}
