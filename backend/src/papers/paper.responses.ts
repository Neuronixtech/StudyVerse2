import { ApiProperty, OmitType } from "@nestjs/swagger";
import { QuestionContent } from "../questions/question.responses.js";
import { PaperDto, SectionDto, PlacementDto } from "./paper.dto.js";

const uuid = { type: String, format: "uuid" } as const;
export class PaperId {
  @ApiProperty(uuid) id!: string;
}
export class PaperSaved extends PaperId {
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ type: Number }) presented!: number;
  @ApiProperty({ type: Number, description: "Calculated maximum in hundredths of a mark." })
  total!: number;
  @ApiProperty({ type: [String] }) issues!: string[];
}
class LibraryEntry extends OmitType(PaperSaved, ["issues"] as const) {
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty(uuid) categoryId!: string;
  @ApiProperty({ type: String }) category!: string;
  @ApiProperty({
    type: [String],
    description: "Subject labels. Empty means all subjects of the edition.",
  })
  subjects!: string[];
  @ApiProperty({ enum: ["MANUAL"] }) method!: string;
  @ApiProperty({ enum: ["DRAFT"] }) status!: string;
  @ApiProperty({ type: String, format: "date-time" }) updatedAt!: string;
}
export class PaperLibraryPage {
  @ApiProperty({ type: [LibraryEntry] }) items!: LibraryEntry[];
  @ApiProperty({ type: Number }) total!: number;
  @ApiProperty({ type: Number }) limit!: number;
  @ApiProperty({ type: Number }) offset!: number;
}
class SelectedQuestion extends PlacementDto {
  @ApiProperty(uuid) itemId!: string;
  @ApiProperty(uuid) offeringId!: string;
  @ApiProperty({ type: String }) format!: string;
  @ApiProperty({ type: String, nullable: true }) difficulty!: string | null;
  @ApiProperty({ ...uuid, nullable: true }) passageId!: string | null;
  @ApiProperty({ type: String }) excerpt!: string;
  @ApiProperty({
    type: QuestionContent,
    nullable: true,
    description: "Public prompt and options. Null for an unavailable revision.",
  })
  content!: QuestionContent | null;
}
class SavedSection extends OmitType(SectionDto, ["questions"] as const) {
  @ApiProperty({ type: Number }) position!: number;
  @ApiProperty({ type: [SelectedQuestion] }) questions!: SelectedQuestion[];
}
export class PaperDetail extends OmitType(PaperDto, ["expectedEdit", "sections"] as const) {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ type: String }) institutionName!: string;
  @ApiProperty({
    type: "object",
    additionalProperties: true,
    description: "Edition, syllabus, programme labels and subject offerings.",
  })
  version!: object;
  @ApiProperty({
    type: "object",
    additionalProperties: true,
    description: "Passage versions keyed by UUID, shared by selected questions.",
  })
  passages!: object;
  @ApiProperty({ type: [SavedSection] }) sections!: SavedSection[];
}
