import { ApiProperty, OmitType } from "@nestjs/swagger";
import { InstitutionLogoView } from "../institutions/institution.responses.js";
import { QuestionContent } from "../questions/question.responses.js";
import { CHANGES } from "../blueprints/blueprint-rules.js";
import { DIFFICULTIES } from "../questions/question-rules.js";
import { ReuseDto } from "../questions/question.dto.js";
import { QuestionUsage } from "../questions/question.responses.js";
import { METHODS, PaperDto, SectionDto, PlacementDto, STATUSES } from "./paper.dto.js";

const uuid = { type: String, format: "uuid" } as const;
const instant = { type: String, format: "date-time" } as const;
export class PaperId {
  @ApiProperty(uuid) id!: string;
}
export class PaperEdit extends PaperId {
  @ApiProperty({ type: Number }) edit!: number;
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
const DIGEST = "SHA-256 of everything the paper prints and how it was composed.";
class Lifecycle extends PaperId {
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({
    enum: STATUSES,
    description: "Only a DRAFT can be edited. A FINAL paper can be ARCHIVED and restored.",
  })
  status!: string;
  @ApiProperty({ ...instant, nullable: true }) finalizedAt!: string | null;
  @ApiProperty({ ...instant, nullable: true }) archivedAt!: string | null;
}
export class PaperStatus extends Lifecycle {}
export class PaperFinalized extends Lifecycle {
  @ApiProperty({ type: String, description: DIGEST }) digest!: string;
}
export class PaperCopy extends PaperId {
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({
    type: Number,
    description: "Questions that must be replaced: no longer eligible.",
  })
  unavailable!: number;
  @ApiProperty({
    type: Boolean,
    description: "The source named a template that is not offered now, so the copy names none.",
  })
  templateDropped!: boolean;
  @ApiProperty({
    type: Number,
    description: "Questions that the copied choice of used questions rules out now.",
  })
  usedBefore!: number;
}
class UsedQuestion extends QuestionUsage {
  @ApiProperty(uuid) revisionId!: string;
  @ApiProperty(uuid) itemId!: string;
}
export class PaperUsage {
  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    description: "The first day (Asia/Kolkata) whose uses count, for a policy with a period.",
  })
  since!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "Why the policy cannot be applied now. No question is then marked excluded.",
  })
  problem!: string | null;
  @ApiProperty({ type: [UsedQuestion], description: "Only questions used at least once." })
  items!: UsedQuestion[];
}
class PaperSetOrder {
  @ApiProperty({ type: String, enum: ["A", "B", "C", "D"] }) label!: string;
  @ApiProperty({
    type: [Number],
    description:
      "At place n - 1: the number, in set A, of the question this set prints as number n.",
  })
  order!: number[];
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
    enum: METHODS,
    description:
      "Whether the questions were picked by hand, drawn at random, or both. EXPERT: copied from a Photon Expert template.",
  })
  method!: string;
  @ApiProperty({ type: PaperTemplate, nullable: true }) template!: PaperTemplate | null;
  @ApiProperty({ enum: STATUSES }) status!: string;
  @ApiProperty({ type: Number, description: "Sets A to D that the paper is printed in." })
  setCount!: number;
  @ApiProperty({ type: String, nullable: true }) examDate!: string | null;
  @ApiProperty(instant) updatedAt!: string;
  @ApiProperty({ ...instant, nullable: true }) finalizedAt!: string | null;
  @ApiProperty({ ...instant, nullable: true }) archivedAt!: string | null;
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
  @ApiProperty({ type: String, description: "Empty for a finalized paper." }) excerpt!: string;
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
  "setCount",
  "reuse",
] as const) {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({
    enum: STATUSES,
    description:
      "A DRAFT is returned as it stands now; any other paper exactly as it was finalized, apart from its status and whether its template and edition are still current.",
  })
  status!: string;
  @ApiProperty({ ...instant, nullable: true }) finalizedAt!: string | null;
  @ApiProperty({ ...instant, nullable: true }) archivedAt!: string | null;
  @ApiProperty(instant) updatedAt!: string;
  @ApiProperty({ type: String, description: DIGEST + " Finalizing a draft must quote it." })
  digest!: string;
  @ApiProperty({
    type: [Number],
    description:
      "Of a draft: the numbers of the questions whose answer or solution has text that papers cannot be printed with, in another language for example. Such a draft cannot be finalized. Nothing of the answer is told.",
  })
  unprintableQuestions!: number[];
  @ApiProperty({ enum: METHODS }) method!: string;
  @ApiProperty({ type: Number }) presented!: number;
  @ApiProperty({ type: Number }) total!: number;
  @ApiProperty({ type: String }) category!: string;
  @ApiProperty({ type: PaperTemplate, nullable: true }) template!: PaperTemplate | null;
  @ApiProperty({ enum: CHANGES, isArray: true }) changes!: string[];
  @ApiProperty({ type: String }) institutionName!: string;
  @ApiProperty({
    type: InstitutionLogoView,
    nullable: true,
    description: "The logo printed on the paper. A finalized paper keeps its exact version.",
  })
  logo!: InstitutionLogoView | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "Printed at the end of the paper. Null, except on papers finalized while there was one.",
  })
  footer!: string | null;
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
  @ApiProperty({ type: [SavedSection], description: "In the order of set A." })
  sections!: SavedSection[];
  @ApiProperty({ type: Number }) setCount!: number;
  @ApiProperty({
    type: [PaperSetOrder],
    description:
      "The numbering of every set, for the paper, its answer key and its solutions alike. Finalizing keeps exactly these. A draft that asks for more sets than it has different orders lists only the possible ones.",
  })
  sets!: PaperSetOrder[];
  @ApiProperty({ type: ReuseDto }) reuse!: ReuseDto;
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
  @ApiProperty({
    type: Number,
    description: "More match, but the policy leaves them out because they were used before.",
  })
  usedBefore!: number;
  @ApiProperty({
    type: Number,
    description:
      "More match, but papers cannot be printed with them: they have text in another language, or a symbol without a font.",
  })
  unprintable!: number;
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
  @ApiProperty({
    type: Number,
    description: "More match, but the policy leaves them out because they were used before.",
  })
  usedBefore!: number;
  @ApiProperty({
    type: Number,
    description:
      "More match, but papers cannot be printed with them: they have text in another language, or a symbol without a font.",
  })
  unprintable!: number;
  @ApiProperty(counts) difficulty!: object;
  @ApiProperty(counts) language!: object;
}
export class RuleAvailability {
  @ApiProperty({ type: [RuleCount] }) items!: RuleCount[];
}
