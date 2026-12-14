import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class Principal {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String }) displayName!: string;
  @ApiProperty({ type: String, format: "email" }) email!: string;
  @ApiProperty({ type: Boolean }) emailVerified!: boolean;
  @ApiProperty({ type: String, format: "date-time" }) joinedAt!: string;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ type: String, nullable: true }) city!: string | null;
  @ApiProperty({ type: String, nullable: true }) targetExam!: string | null;
  @ApiProperty({ type: Number, nullable: true }) targetYear!: number | null;
  @ApiProperty({ type: Boolean }) administrative!: boolean;
  @ApiProperty({ type: Boolean }) hasPassword!: boolean;
  @ApiProperty({ type: Boolean }) googleEnabled!: boolean;
  @ApiProperty({ type: Boolean }) googleLinked!: boolean;
  @ApiProperty({ type: [String] }) roles!: string[];
  @ApiProperty({ type: [String] }) permissions!: string[];
  @ApiProperty({ type: String, format: "date-time" }) expiresAt!: string;
}

export class PasskeyStep {
  @ApiProperty({ type: String, enum: ["register", "authenticate"] }) step!: string;
  @ApiProperty({ type: Object }) options!: Record<string, unknown>;
}

export class CompletedPasskey {
  @ApiProperty({ type: Principal }) principal!: Principal;
  @ApiPropertyOptional({ type: String }) recoveryCode?: string;
}

export class AuthOptions {
  @ApiProperty({ type: String }) termsVersion!: string;
  @ApiProperty({ type: Boolean }) google!: boolean;
}

export class AcceptedRequest {
  @ApiProperty({ type: Boolean }) accepted!: boolean;
}

export class UpdatedProfile {
  @ApiProperty({ type: Boolean }) updated!: boolean;
}

export class GoogleRedirect {
  @ApiProperty({ type: String, format: "uri" }) authorizationUrl!: string;
}

export class Enrollment {
  @ApiProperty({ type: String }) setupCode!: string;
}

export class StaffGrant {
  @ApiProperty({ type: [String] }) permissionKeys!: string[];
  @ApiProperty({ type: Number }) permissionRevision!: number;
}

export class PermissionKey {
  @ApiProperty({ type: String }) key!: string;
}

export class PermissionGrant {
  @ApiProperty({ type: PermissionKey }) permission!: PermissionKey;
}

export class PermissionOverride {
  @ApiProperty({ type: String, enum: ["ALLOW", "DENY"] }) effect!: string;
  @ApiProperty({ type: PermissionKey }) permission!: PermissionKey;
}

export class StaffInvitation {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, format: "email" }) email!: string;
  @ApiProperty({ type: String }) status!: string;
  @ApiProperty({ type: String, format: "date-time" }) expiresAt!: string;
  @ApiProperty({ type: [PermissionGrant] }) permissions!: PermissionGrant[];
}

export class StaffMember {
  @ApiProperty({ type: String, format: "uuid" }) id!: string;
  @ApiProperty({ type: String, format: "email" }) email!: string;
  @ApiProperty({ type: String }) displayName!: string;
  @ApiProperty({ type: String }) status!: string;
  @ApiProperty({ type: Number }) permissionRevision!: number;
  @ApiProperty({ type: [PermissionOverride] }) permissionOverrides!: PermissionOverride[];
  @ApiProperty({
    type: [String],
    description: "Role grants plus ALLOW overrides, minus DENY overrides, as evaluated now.",
  })
  effectivePermissions!: string[];
}

export class PermissionDefinition {
  @ApiProperty({ type: String }) key!: string;
  @ApiProperty({ type: String, nullable: true }) description!: string | null;
}

export class PermissionCatalogue {
  @ApiProperty({ type: Number }) maxPermissionKeys!: number;
  @ApiProperty({ type: [PermissionDefinition] }) permissions!: PermissionDefinition[];
}
