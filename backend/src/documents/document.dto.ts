import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, ValidateNested } from "class-validator";
import { SET_LABELS } from "../papers/paper-sets.js";
import { KINDS, type Kind } from "./document-html.js";

export class DocumentChoice {
  @ApiProperty({
    enum: KINDS,
    description: "The question paper, its detailed solutions, or the answer key alone.",
  })
  @IsIn(KINDS)
  kind!: Kind;
  @ApiProperty({ enum: SET_LABELS, description: "One of the sets of the paper." })
  @IsIn(SET_LABELS)
  set!: (typeof SET_LABELS)[number];
}
export class DocumentsDto {
  @ApiProperty({ type: [DocumentChoice], minItems: 1, maxItems: KINDS.length * SET_LABELS.length })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(KINDS.length * SET_LABELS.length)
  @ValidateNested({ each: true })
  @Type(() => DocumentChoice)
  documents!: DocumentChoice[];
}
