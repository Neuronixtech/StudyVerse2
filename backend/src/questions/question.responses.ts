import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ADMIN_STATUSES } from "./question.dto.js";
import { DIFFICULTIES, FORMATS, STRUCTURES } from "./question-rules.js";

const uuid = { type: String, format: "uuid" } as const;
const time = { type: String, format: "date-time" } as const;
const doc = {
  type: "object",
  additionalProperties: true,
  description: "Content document v1.",
} as const;
export const REVISION_STATES = [
  "DRAFT",
  "IN_REVIEW",
  "APPROVED",
  "PUBLISHED",
  "SUPERSEDED",
  "DISCARDED",
] as const;

class Named {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
}
class Person {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) displayName!: string;
}
class Coded extends Named {
  @ApiProperty({ type: String }) code!: string;
}
class SyllabusLabel {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) academicYear!: string;
  @ApiProperty({ type: Number }) edition!: number;
  @ApiProperty({ type: String }) state!: string;
}
export class QuestionPlacement {
  @ApiProperty({ type: Named }) category!: Named;
  @ApiProperty({ type: SyllabusLabel }) syllabus!: SyllabusLabel;
  @ApiProperty({ type: Named }) subject!: Named;
  @ApiProperty({ type: Coded, nullable: true }) chapter!: Coded | null;
  @ApiProperty({ type: Coded, nullable: true }) topic!: Coded | null;
}
class OptionView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(doc) body!: object;
}
class PassageView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) familyId!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: String }) language!: string;
  @ApiProperty(doc) body!: object;
}
class SourceView {
  @ApiProperty({ type: String }) kind!: string;
  @ApiProperty({ type: String, nullable: true }) examName!: string | null;
  @ApiProperty({ type: Number, nullable: true }) examYear!: number | null;
  @ApiProperty({ type: String, nullable: true }) examSession!: string | null;
  @ApiProperty({ type: String, nullable: true }) reference!: string | null;
  @ApiProperty({ type: String, nullable: true }) originalId!: string | null;
}
class PyqView {
  @ApiProperty({ type: String }) examName!: string;
  @ApiProperty({ type: Number }) examYear!: number;
  @ApiProperty({ type: String, nullable: true }) examSession!: string | null;
}

/** Safe content shared by every audience: no answer, no solution. */
export class QuestionContent {
  @ApiProperty({ enum: FORMATS }) format!: string;
  @ApiProperty({ enum: STRUCTURES, isArray: true }) structures!: string[];
  @ApiProperty({ enum: DIFFICULTIES, nullable: true }) difficulty!: string | null;
  @ApiProperty({ type: String }) language!: string;
  @ApiProperty(doc) body!: object;
  @ApiProperty({ type: [OptionView] }) options!: OptionView[];
  @ApiProperty({ type: [OptionView] }) left!: OptionView[];
  @ApiProperty({ type: [OptionView] }) right!: OptionView[];
  @ApiProperty({ type: PassageView, nullable: true }) passage!: PassageView | null;
  @ApiProperty({ type: Number, nullable: true }) passageOrder!: number | null;
}

export class QuestionRevisionView extends QuestionContent {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) itemId!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ enum: REVISION_STATES }) state!: string;
  @ApiProperty({ type: Number, description: "Send back as expectedEdit." }) edit!: number;
  @ApiProperty({ type: String, nullable: true }) digest!: string | null;
  @ApiProperty({ type: QuestionPlacement }) placement!: QuestionPlacement;
  @ApiProperty({ type: String, nullable: true }) marks!: string | null;
  @ApiProperty({ type: String, nullable: true }) negativeMarks!: string | null;
  @ApiProperty({ type: [SourceView] }) sources!: SourceView[];
  @ApiProperty({ type: Boolean, description: "An answer or solution is stored." })
  hasSecret!: boolean;
  @ApiProperty({ ...uuid, nullable: true }) basedOnId!: string | null;
  @ApiProperty({ type: Person }) author!: Person;
  @ApiProperty({ type: Person }) editor!: Person;
  @ApiProperty({ type: Person, nullable: true }) approvedBy!: Person | null;
  @ApiProperty({ type: Person, nullable: true }) publishedBy!: Person | null;
  @ApiProperty({ ...time, nullable: true }) submittedAt!: string | null;
  @ApiProperty({ ...time, nullable: true }) approvedAt!: string | null;
  @ApiProperty({ ...time, nullable: true }) publishedAt!: string | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty(time) updatedAt!: string;
}

class RevisionSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ enum: REVISION_STATES }) state!: string;
  @ApiProperty({ enum: FORMATS }) format!: string;
  @ApiProperty({ enum: DIFFICULTIES, nullable: true }) difficulty!: string | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty({ ...time, nullable: true }) submittedAt!: string | null;
  @ApiProperty({ ...time, nullable: true }) approvedAt!: string | null;
  @ApiProperty({ ...time, nullable: true }) publishedAt!: string | null;
  @ApiProperty({ type: Person }) author!: Person;
  @ApiProperty({ type: Person, nullable: true }) approvedBy!: Person | null;
  @ApiProperty({ type: Person, nullable: true }) publishedBy!: Person | null;
}
class QuestionEventView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ ...uuid, nullable: true }) revisionId!: string | null;
  @ApiProperty({ type: Number, nullable: true }) revisionNumber!: number | null;
  @ApiProperty({ type: String }) action!: string;
  @ApiProperty({ type: String, nullable: true }) reason!: string | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty({ type: Person }) actor!: Person;
}

export class QuestionDetail {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number, description: "Send back as expectedEdit for question actions." })
  edit!: number;
  @ApiProperty({ type: Boolean }) isArchived!: boolean;
  @ApiProperty({ ...time, nullable: true }) archivedAt!: string | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty(time) updatedAt!: string;
  @ApiProperty({ ...uuid, nullable: true }) currentRevisionId!: string | null;
  @ApiProperty({ type: Named }) category!: Named;
  @ApiProperty({ type: Person }) createdBy!: Person;
  @ApiProperty({ type: QuestionRevisionView, description: "The newest revision." })
  head!: QuestionRevisionView;
  @ApiProperty({
    type: QuestionRevisionView,
    nullable: true,
    description: "The published revision, when a newer one is in progress.",
  })
  current!: QuestionRevisionView | null;
  @ApiProperty({ type: [RevisionSummary] }) revisions!: RevisionSummary[];
  @ApiProperty({ type: [QuestionEventView] }) events!: QuestionEventView[];
}

class AdminHead {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ enum: REVISION_STATES }) state!: string;
  @ApiProperty({ enum: FORMATS }) format!: string;
  @ApiProperty({ enum: STRUCTURES, isArray: true }) structures!: string[];
  @ApiProperty({ enum: DIFFICULTIES, nullable: true }) difficulty!: string | null;
  @ApiProperty({ type: String }) language!: string;
  @ApiProperty({ type: String }) excerpt!: string;
}
class AdminQuestionRow {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ type: Boolean }) isArchived!: boolean;
  @ApiProperty({ type: Number, nullable: true }) publishedNumber!: number | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty(time) updatedAt!: string;
  @ApiProperty({ type: AdminHead }) head!: AdminHead;
  @ApiProperty({ type: QuestionPlacement }) placement!: QuestionPlacement;
}
class Paged {
  @ApiProperty({ type: Number }) total!: number;
  @ApiProperty({ type: Number }) limit!: number;
  @ApiProperty({ type: Number }) offset!: number;
}
export class AdminQuestionPage extends Paged {
  @ApiProperty({ type: [AdminQuestionRow] }) items!: AdminQuestionRow[];
  @ApiPropertyOptional({ enum: ADMIN_STATUSES }) status?: string;
}

export class QuestionSecretView {
  @ApiProperty(uuid) revisionId!: string;
  @ApiProperty({ type: Number }) edit!: number;
  @ApiProperty({ type: "object", nullable: true, additionalProperties: true }) answer!:
    object | null;
  @ApiProperty({ ...doc, nullable: true }) solution!: object | null;
}

export class MediaAssetView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) categoryId!: string;
  @ApiProperty({ type: String }) mimeType!: string;
  @ApiProperty({ type: Number }) byteSize!: number;
  @ApiProperty({ type: Number }) width!: number;
  @ApiProperty({ type: Number }) height!: number;
  @ApiProperty(time) createdAt!: string;
}

class PassageVersionRef {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty(time) createdAt!: string;
}
class PassageQuestionRef {
  @ApiProperty(uuid) itemId!: string;
  @ApiProperty(uuid) revisionId!: string;
  @ApiProperty({ type: Number }) revisionNumber!: number;
  @ApiProperty({ enum: REVISION_STATES }) state!: string;
  @ApiProperty({ type: Boolean }) isArchived!: boolean;
  @ApiProperty({ ...uuid, description: "The passage version this revision is pinned to." })
  passageId!: string;
  @ApiProperty({ type: Number }) passageVersion!: number;
  @ApiProperty({ type: Number, nullable: true }) passageOrder!: number | null;
}
export class PassageDetail extends PassageView {
  @ApiProperty({ type: [PassageVersionRef], description: "Every version of this passage." })
  versions!: PassageVersionRef[];
  @ApiProperty({
    type: [PassageQuestionRef],
    description: "The question group: newest and published revisions using any version.",
  })
  questions!: PassageQuestionRef[];
  @ApiProperty(uuid) categoryId!: string;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty({ type: Person }) createdBy!: Person;
}
class PassageRow {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) familyId!: string;
  @ApiProperty({ type: Number }) number!: number;
  @ApiProperty(uuid) categoryId!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: String }) language!: string;
  @ApiProperty({ type: String }) excerpt!: string;
  @ApiProperty({ type: Number }) questionCount!: number;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty({ type: Person }) createdBy!: Person;
}
export class PassagePage extends Paged {
  @ApiProperty({ type: [PassageRow] }) items!: PassageRow[];
}

// ----- Institution -----------------------------------------------------------------

export class BankQuestion extends QuestionContent {
  @ApiProperty(uuid) id!: string;
  @ApiProperty(uuid) revisionId!: string;
  @ApiProperty(time) publishedAt!: string;
  @ApiProperty({ type: QuestionPlacement }) placement!: QuestionPlacement;
  @ApiProperty({ type: [PyqView] }) pyq!: PyqView[];
}
class UsedIn {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) title!: string;
  @ApiProperty({ type: String, enum: ["FINAL", "ARCHIVED"] }) status!: string;
  @ApiProperty(time) usedAt!: string;
}
/** The institution's own use of a question, in papers it finalized. */
export class QuestionUsage {
  @ApiProperty({ type: Number, description: "Finalized and archived papers that hold it." })
  uses!: number;
  @ApiProperty(time) lastUsedAt!: string;
  @ApiProperty({ type: Boolean, description: "The policy asked about leaves it out." })
  excluded!: boolean;
  @ApiProperty({ type: [UsedIn], description: "At most the latest five." }) papers!: UsedIn[];
}
class BankQuestionRow extends BankQuestion {
  @ApiProperty({ type: String }) excerpt!: string;
  @ApiProperty({ type: QuestionUsage, nullable: true, description: "Null when never used." })
  usage!: QuestionUsage | null;
  @ApiProperty({
    type: Boolean,
    description:
      "Whether papers can be printed with it. Not when its text, answer or solution is in another language or has a symbol without a font.",
  })
  printable!: boolean;
}
class BankCounts {
  @ApiProperty({ type: "object", additionalProperties: { type: "number" } }) difficulty!: Record<
    string,
    number
  >;
  @ApiProperty({ type: "object", additionalProperties: { type: "number" } }) format!: Record<
    string,
    number
  >;
}
export class BankQuestionPage extends Paged {
  @ApiProperty({ type: [BankQuestionRow] }) items!: BankQuestionRow[];
  @ApiProperty({ type: BankCounts }) counts!: BankCounts;
  @ApiProperty({
    type: Number,
    description: "Matching questions that the policy leaves out, listed or not.",
  })
  excluded!: number;
  @ApiProperty({
    type: Number,
    description: "Of the listed questions (total), those that papers cannot be printed with.",
  })
  unprintable!: number;
  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    description: "The first day (Asia/Kolkata) whose uses count, for a policy with a period.",
  })
  since!: string | null;
}
class BankEdition {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: Number }) edition!: number;
  @ApiProperty({ type: String }) state!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) academicYear!: string;
  @ApiProperty({ type: String, nullable: true }) board!: string | null;
  @ApiProperty({ type: String, nullable: true }) level!: string | null;
}
export class BankEditionList {
  @ApiProperty({ type: [BankEdition] }) items!: BankEdition[];
}
class BankTopic extends Coded {}
class BankChapter extends Coded {
  @ApiProperty({ type: [BankTopic] }) topics!: BankTopic[];
}
class BankSubject extends Named {
  @ApiProperty({ type: [BankChapter] }) chapters!: BankChapter[];
}
export class BankOutline {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: [BankSubject] }) subjects!: BankSubject[];
}
export class BankPyqFacets {
  @ApiProperty({ type: [String] }) exams!: string[];
  @ApiProperty({ type: [Number] }) years!: number[];
}
