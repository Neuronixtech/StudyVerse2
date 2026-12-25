import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const time = { type: String, format: "date-time" } as const;

class Record {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number, description: "Send back as expectedEdit to change this record." })
  edit!: number;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty(time) updatedAt!: string;
}

export class TaxonomyCategory extends Record {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) slug!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
  @ApiProperty({ type: Boolean }) isActive!: boolean;
}

export class TaxonomySubject extends Record {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) slug!: string;
  @ApiProperty({ type: Boolean }) isActive!: boolean;
}

export class TaxonomyBoard extends Record {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean }) isActive!: boolean;
}

export class TaxonomyLevel extends TaxonomyBoard {
  @ApiProperty({ type: Number }) position!: number;
}

class TaxonomyRef {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean }) isActive!: boolean;
}

export class TaxonomyProgramme extends Record {
  @ApiProperty({ type: Boolean }) isActive!: boolean;
  @ApiProperty({ type: TaxonomyRef }) category!: TaxonomyRef;
  @ApiProperty({ type: TaxonomyRef, nullable: true }) board!: TaxonomyRef | null;
  @ApiProperty({ type: TaxonomyRef, nullable: true }) level!: TaxonomyRef | null;
}

export const VERSION_STATES = ["DRAFT", "ACTIVE", "RETIRED"] as const;

export class TaxonomyVersionSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) edition!: number;
  @ApiProperty({ enum: VERSION_STATES }) state!: string;
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ ...time, nullable: true }) activatedAt!: string | null;
  @ApiProperty({ ...time, nullable: true }) retiredAt!: string | null;
  @ApiProperty(time) createdAt!: string;
}

export class TaxonomySyllabus extends Record {
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) academicYear!: string;
  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    description: "First day of the academic year, when entered.",
  })
  startsOn!: string | null;
  @ApiProperty({ type: String, format: "date", nullable: true, description: "Its last day." })
  endsOn!: string | null;
  @ApiProperty({ type: Boolean }) isActive!: boolean;
  @ApiProperty({ type: TaxonomyProgramme }) programme!: TaxonomyProgramme;
  @ApiProperty({ type: [TaxonomyVersionSummary], description: "Newest edition first." })
  versions!: TaxonomyVersionSummary[];
}

export class TaxonomyOffering extends Record {
  @ApiProperty(uuid) syllabusVersionId!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty({ type: Number }) position!: number;
  @ApiProperty({ type: TaxonomyRef }) subject!: TaxonomyRef;
  @ApiProperty({ type: Number }) chapterCount!: number;
}

export class TaxonomyEntry extends Record {
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Number }) position!: number;
}

export class TaxonomyChapter extends TaxonomyEntry {
  @ApiProperty(uuid) offeringId!: string;
  @ApiProperty({ type: Number }) topicCount!: number;
}

export class TaxonomyTopic extends TaxonomyEntry {
  @ApiProperty(uuid) chapterId!: string;
}

export class TaxonomyOutlineChapter extends TaxonomyChapter {
  @ApiProperty({ type: [TaxonomyTopic] }) topics!: TaxonomyTopic[];
}

export class TaxonomyOutline extends TaxonomyOffering {
  @ApiProperty({ type: [TaxonomyOutlineChapter] }) chapters!: TaxonomyOutlineChapter[];
}

export class TaxonomyVersion extends TaxonomyVersionSummary {
  @ApiProperty(uuid) syllabusId!: string;
  @ApiProperty({ type: TaxonomySyllabus }) syllabus!: Omit<TaxonomySyllabus, "versions">;
  @ApiProperty({
    type: Object,
    nullable: true,
    description: "Names captured at activation. Later renames do not change them.",
  })
  labels!: unknown;
  @ApiProperty({ type: [TaxonomyOffering] }) offerings!: TaxonomyOffering[];
}

export class TaxonomySearchHit {
  @ApiProperty({ enum: ["chapter", "topic"] }) kind!: string;
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty(uuid) offeringId!: string;
  @ApiProperty(uuid) chapterId!: string;
  @ApiProperty({ type: String }) path!: string;
}

export class TaxonomyPath {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: Number }) edition!: number;
  @ApiProperty(uuid) syllabusId!: string;
  @ApiProperty({ type: String }) syllabus!: string;
  @ApiProperty({ type: String }) academicYear!: string;
  @ApiProperty({ type: TaxonomyRef }) category!: TaxonomyRef;
  @ApiProperty({ type: TaxonomyRef, nullable: true }) board!: TaxonomyRef | null;
  @ApiProperty({ type: TaxonomyRef, nullable: true }) level!: TaxonomyRef | null;
}

export class TaxonomyOption {
  @ApiProperty(uuid) id!: string;
  @ApiPropertyOptional({ type: String }) code?: string;
  @ApiProperty({ type: String }) name!: string;
}

export class TaxonomyCategoryOption {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) slug!: string;
}

function paged<T>(item: new () => T, name: string) {
  class Page {
    @ApiProperty({ type: [item] }) items!: T[];
    @ApiProperty({ type: Number }) total!: number;
    @ApiProperty({ type: Number }) limit!: number;
    @ApiProperty({ type: Number }) offset!: number;
  }
  Object.defineProperty(Page, "name", { value: name });
  return Page;
}

export const CategoryPage = paged(TaxonomyCategory, "TaxonomyCategoryPage");
export const SubjectPage = paged(TaxonomySubject, "TaxonomySubjectPage");
export const BoardPage = paged(TaxonomyBoard, "TaxonomyBoardPage");
export const LevelPage = paged(TaxonomyLevel, "TaxonomyLevelPage");
export const ProgrammePage = paged(TaxonomyProgramme, "TaxonomyProgrammePage");
export const SyllabusPage = paged(TaxonomySyllabus, "TaxonomySyllabusPage");
export const CategoryOptionPage = paged(TaxonomyCategoryOption, "TaxonomyCategoryOptionPage");
export const PathPage = paged(TaxonomyPath, "TaxonomyPathPage");

/** Where a shared exam category or subject is used, counted across modules in any status. */
export class TaxonomyImpact {
  @ApiProperty({ type: Number }) courses!: number;
  @ApiProperty({ type: Number }) tests!: number;
  @ApiProperty({ type: Number, description: "Bookstore products." }) products!: number;
  @ApiProperty({ type: Number }) programmes!: number;
  @ApiProperty({ type: Number }) syllabusEditions!: number;
}
