import { ApiProperty, OmitType } from "@nestjs/swagger";
import { QuestionContent } from "../questions/question.responses.js";
import { CHANGES } from "../blueprints/blueprint-rules.js";
import { DIFFICULTIES } from "../questions/question-rules.js";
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
  @ApiProperty({
    enum: CHANGES,
    isArray: true,
    description:
      "What differs from the template this paper was copied from. Not empty: the paper is Customized. Always empty without a template.",
  })
  changes!: string[];
}
class PaperTemplate {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ type: Boolean, description: "Whether this version is still published." })
  offered!: boolean;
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
  @ApiProperty({
    enum: ["MANUAL", "RANDOM", "MIXED", "EXPERT"],
    description:
      "Whether the questions were picked by hand, drawn at random, or both. EXPERT: copied from a Photon Expert template.",
  })
  method!: string;
  @ApiProperty({ type: PaperTemplate, nullable: true }) template!: PaperTemplate | null;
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
export class PaperDetail extends OmitType(PaperDto, [
  "expectedEdit",
  "sections",
  "blueprintVersionId",
] as const) {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ type: PaperTemplate, nullable: true }) template!: PaperTemplate | null;
  @ApiProperty({ enum: CHANGES, isArray: true }) changes!: string[];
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

class DrawnSection {
  @ApiProperty({ type: Number }) section!: number;
  @ApiProperty({ type: [SelectedQuestion] }) questions!: SelectedQuestion[];
}
export class ShortPlace {
  @ApiProperty({ type: Number }) section!: number;
  @ApiProperty({ type: Number, description: "Position among the section's rules." }) rule!: number;
  @ApiProperty({ enum: DIFFICULTIES, nullable: true }) difficulty!: string | null;
  @ApiProperty({ type: Number }) count!: number;
}
export class DrawShortage {
  @ApiProperty({
    enum: ["SUPPLY", "SHARED", "PASSAGES", "LIMIT"],
    description:
      "SUPPLY: too few questions match. SHARED: the places compete for the same questions. PASSAGES: whole passages cannot make up the number. LIMIT: the search stopped before deciding.",
  })
  reason!: string;
  @ApiProperty({ type: [ShortPlace] }) places!: ShortPlace[];
  @ApiProperty({ type: Number }) requested!: number;
  @ApiProperty({ type: Number }) available!: number;
  @ApiProperty({ type: Number, description: "Of those available, how many share a passage." })
  inPassages!: number;
  @ApiProperty({
    type: Number,
    description:
      "More match, but in passages with questions that do not, or longer than the number asked for.",
  })
  blocked!: number;
  @ApiProperty({ type: Number, description: "More match, but the paper already uses them." })
  inPaper!: number;
}
export class DrawOutcome {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({
    enum: ["SELECTED", "INFEASIBLE", "EXHAUSTED"],
    description:
      "INFEASIBLE: proven impossible with the questions published now. EXHAUSTED: not found within the search limit.",
  })
  state!: string;
  @ApiProperty({ type: Number, description: "Avoided questions that had to be chosen again." })
  repeated!: number;
  @ApiProperty({ type: [DrawnSection] }) sections!: DrawnSection[];
  @ApiProperty({ type: [DrawShortage] }) shortages!: DrawShortage[];
}
const counts = { type: "object", additionalProperties: { type: "integer" } } as const;
class RuleCount {
  @ApiProperty({ type: Number }) section!: number;
  @ApiProperty({ type: Number }) rule!: number;
  @ApiProperty({
    type: Number,
    description: "With fill: questions already in the section that fill places of this rule.",
  })
  placed!: number;
  @ApiProperty({ type: Number }) available!: number;
  @ApiProperty({ type: Number }) inPassages!: number;
  @ApiProperty(counts) difficulty!: object;
  @ApiProperty(counts) language!: object;
}
export class RuleAvailability {
  @ApiProperty({ type: [RuleCount] }) items!: RuleCount[];
}
