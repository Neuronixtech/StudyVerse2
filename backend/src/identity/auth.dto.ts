import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  ArrayUnique,
  Equals,
  IsArray,
  IsObject,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
  Max,
  Min,
} from "class-validator";
import { MAX_PERMISSION_KEYS } from "./staff-permissions.js";
import { MAX_RETURN_PATH } from "./return-path.js";
export class EmailDto {
  @ApiProperty({ type: String })
  @IsEmail()
  @MaxLength(320)
  @Transform(({ value }: { value: unknown }) => (typeof value === "string" ? value.trim() : value))
  email!: string;
}
export class RegisterDto extends EmailDto {
  @ApiProperty({ type: String }) @IsString() @Length(2, 160) @Matches(/\S/) displayName!: string;
}
export class ProofDto {
  @ApiProperty({ type: String }) @IsString() @Matches(/^[A-Za-z0-9_-]{43}$/) token!: string;
}
export class ResetDto extends ProofDto {
  @ApiProperty({ type: String }) @IsString() @MaxLength(256) newPassword!: string;
}
export class VerifyDto extends ResetDto {
  @ApiProperty({ type: String }) @IsString() @Length(2, 160) @Matches(/\S/) displayName!: string;
  @ApiProperty({ type: String }) @IsString() @Length(1, 64) termsVersion!: string;
  @ApiProperty({ type: Boolean }) @Equals(true) acceptTerms!: boolean;
}
export class LoginDto extends EmailDto {
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  recoveryCode?: string;
  @ApiProperty({ type: String }) @IsString() @Length(1, 256) password!: string;
  @ApiProperty({ enum: ["learner", "admin", "institution"] })
  @IsIn(["learner", "admin", "institution"])
  audience!: "learner" | "admin" | "institution";
}
export class CurrentPasswordDto {
  @ApiProperty({ type: String }) @IsString() @Length(1, 256) currentPassword!: string;
}
export class ChangeDto extends CurrentPasswordDto {
  @ApiProperty({ type: String }) @IsString() @MaxLength(256) newPassword!: string;
}
export class CloseDto {
  @ApiProperty({ type: Boolean }) @Equals(true) confirm!: boolean;
}
export class GrantDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MAX_PERMISSION_KEYS)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  permissionKeys!: string[];
  @ApiProperty({ type: Number }) @IsInt() @Min(0) expectedRevision!: number;
}
export class InviteDto extends EmailDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(MAX_PERMISSION_KEYS)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  permissionKeys!: string[];
}
export class AcceptDto extends ProofDto {
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @Length(2, 160)
  displayName?: string;
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @Length(15, 256)
  newPassword?: string;
}
export class StatusDto {
  @ApiProperty({ type: String }) @IsString() @Length(3, 160) reason!: string;
}
export class GoogleDto {
  @ApiProperty({ enum: ["login", "link", "reauthenticate"] })
  @IsIn(["login", "link", "reauthenticate"])
  intent!: "login" | "link" | "reauthenticate";
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsString()
  @Length(1, 64)
  termsVersion?: string;
  @ApiPropertyOptional({
    type: String,
    maxLength: MAX_RETURN_PATH,
    description: "A page on this site to return to after signing in, such as /courses.",
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_RETURN_PATH)
  returnTo?: string;
}

export class ProfileDto {
  @ApiProperty({ type: String }) @IsString() @Length(2, 160) @Matches(/\S/) displayName!: string;
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @Matches(/^(\+91)?[6-9]\d{9}$/)
  phone?: string;
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @MaxLength(100) city?: string;
  @ApiPropertyOptional({ type: String })
  @IsOptional()
  @IsIn(["jee-main", "jee-advanced", "mht-cet", "bitsat"])
  targetExam?: string;
  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  targetYear?: number;
}

export class PasskeyResponseDto {
  @ApiProperty({ type: Object }) @IsObject() credential!: Record<string, unknown>;
}
