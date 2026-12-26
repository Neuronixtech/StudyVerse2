import { ApiProperty } from "@nestjs/swagger";

const uuid = { type: String, format: "uuid" } as const;
const time = { type: String, format: "date-time" } as const;
const optionalTime = { type: String, format: "date-time", nullable: true } as const;
const date = { type: String, format: "date", description: "Asia/Kolkata calendar date." } as const;
const STATES = ["active", "scheduled", "expired", "none"];

export class InstitutionPeriodWindow {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ ...time, description: "Access starts (inclusive)." }) startsAt!: string;
  @ApiProperty({ ...time, description: "Access ends (exclusive)." }) endsAt!: string;
  @ApiProperty(date) startDate!: string;
  @ApiProperty({ ...date, description: "Last day of access, inclusive (Asia/Kolkata)." })
  endDate!: string;
}

export class InstitutionSubscriptionStatus {
  @ApiProperty({ type: String, enum: STATES }) state!: string;
  @ApiProperty({ type: InstitutionPeriodWindow, nullable: true })
  current!: InstitutionPeriodWindow | null;
  @ApiProperty({
    ...optionalTime,
    description: "When access stops, counting back-to-back renewals.",
  })
  accessEndsAt!: string | null;
  @ApiProperty({
    type: String,
    format: "date",
    nullable: true,
    description: "Last day of access, inclusive.",
  })
  accessEndDate!: string | null;
  @ApiProperty({ type: InstitutionPeriodWindow, nullable: true })
  next!: InstitutionPeriodWindow | null;
  @ApiProperty({ type: InstitutionPeriodWindow, nullable: true })
  last!: InstitutionPeriodWindow | null;
}

export class InstitutionCategoryRef {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) slug!: string;
}

export class InstitutionLogoView {
  @ApiProperty({ ...uuid, description: "This version. Another image is another version." })
  id!: string;
  @ApiProperty({ type: Number }) width!: number;
  @ApiProperty({ type: Number }) height!: number;
}

// ----- Owner views ---------------------------------------------------------------

export class InstitutionAccount {
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED", "PENDING_DELETION", "DEACTIVATED"] })
  status!: string;
  @ApiProperty({ ...time, description: "When the invitation was accepted." }) createdAt!: string;
  @ApiProperty(optionalTime) lastLoginAt!: string | null;
}

export class InstitutionInvitationView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({
    type: String,
    enum: ["PENDING", "ACCEPTED", "EXPIRED", "REVOKED"],
    description: "EXPIRED once the expiry time has passed, even before cleanup.",
  })
  status!: string;
  @ApiProperty(time) expiresAt!: string;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty(optionalTime) acceptedAt!: string | null;
}

export class InstitutionPeriod extends InstitutionPeriodWindow {
  @ApiProperty({ type: String, enum: ["active", "scheduled", "ended", "cancelled"] })
  state!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty(optionalTime) cancelledAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancellationReason!: string | null;
}

export class InstitutionGrant {
  @ApiProperty(uuid) grantId!: string;
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: Boolean, description: "False once the category is archived: no access." })
  isActive!: boolean;
  @ApiProperty(time) grantedAt!: string;
  @ApiProperty(optionalTime) revokedAt!: string | null;
}

export class InstitutionSummary {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, format: "email" }) contactEmail!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED"] }) status!: string;
  @ApiProperty({ type: Boolean, description: "The institution accepted its invitation." })
  hasAccount!: boolean;
  @ApiProperty({ type: InstitutionSubscriptionStatus })
  subscription!: InstitutionSubscriptionStatus;
  @ApiProperty({ type: Number, description: "Active category licences." }) categoryCount!: number;
}

export class InstitutionPage {
  @ApiProperty({ type: [InstitutionSummary] }) items!: InstitutionSummary[];
  @ApiProperty({ type: Number }) total!: number;
  @ApiProperty({ type: Number }) limit!: number;
  @ApiProperty({ type: Number }) offset!: number;
}

export class InstitutionDetail {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, format: "email" }) contactEmail!: string;
  @ApiProperty({ type: String, enum: ["ACTIVE", "SUSPENDED"] }) status!: string;
  @ApiProperty(optionalTime) suspendedAt!: string | null;
  @ApiProperty({ type: String, nullable: true }) suspensionReason!: string | null;
  @ApiProperty({
    type: Number,
    description: "Send back as expectedEdit to change categories, the name or the logo.",
  })
  edit!: number;
  @ApiProperty({
    type: InstitutionLogoView,
    nullable: true,
    description: "Printed on papers that are not finalized yet.",
  })
  logo!: InstitutionLogoView | null;
  @ApiProperty(time) createdAt!: string;
  @ApiProperty({ type: InstitutionAccount, nullable: true }) account!: InstitutionAccount | null;
  @ApiProperty({
    type: InstitutionInvitationView,
    nullable: true,
    description: "The latest invitation.",
  })
  invitation!: InstitutionInvitationView | null;
  @ApiProperty({ type: InstitutionSubscriptionStatus })
  subscription!: InstitutionSubscriptionStatus;
  @ApiProperty({
    type: [InstitutionPeriod],
    description: "Every period, newest first, cancelled included.",
  })
  periods!: InstitutionPeriod[];
  @ApiProperty({ type: [InstitutionGrant], description: "Active licences." })
  categories!: InstitutionGrant[];
  @ApiProperty({ type: [InstitutionGrant], description: "Revoked licences, newest first." })
  categoryHistory!: InstitutionGrant[];
}

// ----- Institution views ---------------------------------------------------------

export class InstitutionIdentity {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String, format: "email" }) contactEmail!: string;
}

export class InstitutionOverview {
  @ApiProperty({ type: InstitutionIdentity }) institution!: InstitutionIdentity;
  @ApiProperty({ type: InstitutionSubscriptionStatus })
  subscription!: InstitutionSubscriptionStatus;
  @ApiProperty({
    type: [InstitutionCategoryRef],
    description: "Licensed active categories. Usable only while the subscription is active.",
  })
  licensedCategories!: InstitutionCategoryRef[];
}

export class InstitutionBrandingView {
  @ApiProperty({ type: String, description: "Changed by Photon Educare only." }) name!: string;
  @ApiProperty({ type: InstitutionLogoView, nullable: true }) logo!: InstitutionLogoView | null;
  @ApiProperty({ type: Number, description: "Send back as expectedEdit to change the logo." })
  edit!: number;
}

export class InstitutionCategoryList {
  @ApiProperty({ type: [InstitutionCategoryRef] }) items!: InstitutionCategoryRef[];
}

export class InstitutionSubjectView {
  @ApiProperty(uuid) id!: string;
  @ApiProperty({ type: String }) label!: string;
  @ApiProperty({ type: Number }) chapterCount!: number;
}

export class InstitutionSyllabusView {
  @ApiProperty(uuid) versionId!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) academicYear!: string;
  @ApiProperty({ type: Number }) edition!: number;
  @ApiProperty({ type: String, nullable: true }) board!: string | null;
  @ApiProperty({ type: String, nullable: true }) level!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    format: "date",
    description:
      "First day of the academic year that runs now. Null while its dates are not entered.",
  })
  yearStartsOn!: string | null;
  @ApiProperty({ type: [InstitutionSubjectView] }) subjects!: InstitutionSubjectView[];
}

export class InstitutionCategoryDetail {
  @ApiProperty({ type: InstitutionCategoryRef }) category!: InstitutionCategoryRef;
  @ApiProperty({
    type: [InstitutionSyllabusView],
    description: "Published (active) syllabus editions.",
  })
  syllabi!: InstitutionSyllabusView[];
}
