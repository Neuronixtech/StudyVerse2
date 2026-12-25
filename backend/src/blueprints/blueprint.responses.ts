import { ApiProperty, OmitType } from "@nestjs/swagger";
import { DrawShortage } from "../papers/paper.responses.js";
import { BlueprintSectionDto } from "./blueprint.dto.js";

const uuid = { type: String, format: "uuid" } as const;
const time = { type: String, format: "date-time" } as const;
const labels = {
  type: "object",
  additionalProperties: { type: "string" },
  description: "Names of the subjects, chapters and topics mentioned, by id.",
} as const;

class Named {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
class BlueprintCategory extends Named {
  @ApiProperty({ type: Boolean }) isActive!: boolean;
}
class Person {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) displayName!: string;
}
class BlueprintEdition {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: Number }) edition!: number;
  @ApiProperty({ type: String }) state!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) academicYear!: string;
  @ApiProperty({ type: String, nullable: true }) board!: string | null;
  @ApiProperty({ type: String, nullable: true }) level!: string | null;
}
class Paged {
  @ApiProperty({ type: Number }) total!: number;
  @ApiProperty({ type: Number }) limit!: number;
  @ApiProperty({ type: Number }) offset!: number;
}
class Totals {
  @ApiProperty({ type: Number, nullable: true }) minutes!: number | null;
  @ApiProperty({ type: Number }) presented!: number;
  @ApiProperty({ type: Number }) toAnswer!: number;
  @ApiProperty({ type: Number, description: "Hundredths of a mark." }) total!: number;
}

// ----- Administration ------------------------------------------------------------------

export class BlueprintVersionSummary extends Totals {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ enum: ["DRAFT", "PUBLISHED", "RETIRED"] }) state!: string;
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ type: BlueprintEdition }) edition!: BlueprintEdition;
  @ApiProperty({ type: Person }) createdBy!: Person;
  @ApiProperty({ type: Person }) editedBy!: Person;
  @ApiProperty({ type: Person, nullable: true }) publishedBy!: Person | null;
  @ApiProperty({ type: Person, nullable: true }) retiredBy!: Person | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty(time) updatedAt!: string;
  @ApiProperty({ ...time, nullable: true }) publishedAt!: string | null;
  @ApiProperty({ ...time, nullable: true }) retiredAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) retireReason!: string | null;
}
export class BlueprintRow {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean }) isActive!: boolean;
  @ApiProperty({ type: BlueprintCategory }) category!: BlueprintCategory;
  @ApiProperty(time) updatedAt!: string;
  @ApiProperty({
    type: [BlueprintVersionSummary],
    description: "The published version and the draft, where there are any; else the newest.",
  })
  versions!: BlueprintVersionSummary[];
}
export class BlueprintPage extends Paged {
  @ApiProperty({ type: [BlueprintRow] }) items!: BlueprintRow[];
}
export class BlueprintDetail extends BlueprintRow {
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ type: Person }) createdBy!: Person;
  @ApiProperty(time) createdAt!: string;
}
class BlueprintIssue {
  @ApiProperty({ type: String, description: "Path of the field to correct." }) field!: string;
  @ApiProperty({ type: String }) message!: string;
}
class UnresolvedChoice {
  @ApiProperty({ type: Number }) id!: number;
  @ApiProperty({ enum: ["SUBJECT", "CHAPTER", "TOPIC"] }) kind!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Number, nullable: true, description: "Null: the blueprint's subjects." })
  section!: number | null;
  @ApiProperty({ type: Number, nullable: true, description: "Null: the section's subject." })
  rule!: number | null;
}
class SavedBlueprintSection extends BlueprintSectionDto {}
export class BlueprintVersionDetail extends BlueprintVersionSummary {
  @ApiProperty({ type: Named }) blueprint!: Named;
  @ApiProperty({ type: BlueprintCategory }) category!: BlueprintCategory;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: String }) source!: string;
  @ApiProperty({ type: [String] }) subjects!: string[];
  @ApiProperty({ type: String }) instructions!: string;
  @ApiProperty({ type: Number, nullable: true }) maximum!: number | null;
  @ApiProperty({ type: String, nullable: true, description: "SHA-256 of published content." })
  digest!: string | null;
  @ApiProperty({ type: [SavedBlueprintSection] }) sections!: SavedBlueprintSection[];
  @ApiProperty(labels) labels!: object;
  @ApiProperty({
    type: [BlueprintIssue],
    description: "What to correct before a draft can be published. Empty otherwise.",
  })
  issues!: BlueprintIssue[];
  @ApiProperty({
    type: Boolean,
    description: "Whether licensed institutions can use this version now.",
  })
  offered!: boolean;
  @ApiProperty({
    type: [UnresolvedChoice],
    description:
      "Choices of the copied version that this edition does not have. The draft cannot be published until each is decided.",
  })
  unresolved!: UnresolvedChoice[];
}
class BlueprintEvent {
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: Person, nullable: true }) actor!: Person | null;
  @ApiProperty({ type: Number, nullable: true }) number!: number | null;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty(time) createdAt!: string;
}
export class BlueprintHistory {
  @ApiProperty({ type: [BlueprintEvent], description: "The newest 100 events." })
  items!: BlueprintEvent[];
}
export class BlueprintId {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({
    type: Boolean,
    description: "The blueprint had no other version and was removed with its draft.",
  })
  removed!: boolean;
}
export class SupplyCheck {
  @ApiProperty({
    enum: ["SELECTED", "INFEASIBLE", "EXHAUSTED"],
    description: "SELECTED: every section can be filled with the questions published now.",
  })
  state!: string;
  @ApiProperty({ type: [DrawShortage] }) shortages!: DrawShortage[];
}

// ----- Institutions --------------------------------------------------------------------

export class TemplateRow extends Totals {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ type: String }) description!: string;
  @ApiProperty({ type: Named }) category!: Named;
  @ApiProperty({ type: BlueprintEdition }) edition!: BlueprintEdition;
  @ApiProperty({
    type: [String],
    description: "Subject labels. Empty means all subjects of the edition.",
  })
  subjects!: string[];
  @ApiProperty({ type: Number }) sections!: number;
  @ApiProperty(time) publishedAt!: string;
}
export class TemplatePage extends Paged {
  @ApiProperty({ type: [TemplateRow] }) items!: TemplateRow[];
}
export class TemplateDetail extends OmitType(TemplateRow, ["sections", "subjects"] as const) {
  @ApiProperty({ type: [String], description: "Subject ids. Empty means all subjects." })
  subjects!: string[];
  @ApiProperty({ type: String }) instructions!: string;
  @ApiProperty({ type: Number }) maximum!: number;
  @ApiProperty({ type: [SavedBlueprintSection] }) sections!: SavedBlueprintSection[];
  @ApiProperty(labels) labels!: object;
  @ApiProperty({
    type: String,
    nullable: true,
    format: "date",
    description:
      "First day of the academic year that runs now. Null while its dates are not entered.",
  })
  yearStartsOn!: string | null;
}
