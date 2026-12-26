import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import { ApiBody, ApiProduces, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { createValidationPipe } from "../common/errors/validation.js";
import { BrowserRoute } from "../identity/auth.guard.js";
import { image } from "../questions/image-response.js";
import { InstitutionAdmin } from "./institution-admin.service.js";
import { InstitutionEnrollment } from "./institution-enrollment.service.js";
import { InstitutionPortal } from "./institution-portal.service.js";
import {
  AcceptInstitutionDto,
  AddPeriodDto,
  BrandingEditDto,
  CancelPeriodDto,
  CreateInstitutionDto,
  InstitutionListQuery,
  InstitutionReasonDto,
  RenameInstitutionDto,
  ReplaceCategoriesDto,
  UploadLogoDto,
} from "./institution.dto.js";
import {
  InstitutionBrandingView,
  InstitutionCategoryDetail,
  InstitutionCategoryList,
  InstitutionDetail,
  InstitutionOverview,
  InstitutionPage,
} from "./institution.responses.js";

const id = new ParseUUIDPipe();
const valid = createValidationPipe;
const INVALID_LOGO = { status: 400, description: "invalid_image: not a usable logo." } as const;
const LOGO_CONFLICT = { status: 409, description: "edit_conflict or logo_limit" } as const;
const LOGO_DAMAGED = {
  status: 409,
  description: "logo_unavailable: the stored file is missing or damaged. Never replaced silently.",
} as const;

/**
 * Institution management: the platform Owner only (no Staff permission opens it).
 * Handler names are distinct from other controllers' so rate buckets are not shared.
 */
@Controller("admin/institutions")
@ApiTags("institutions")
@BrowserRoute("owner")
export class InstitutionAdminController {
  constructor(@Inject(InstitutionAdmin) private readonly admin: InstitutionAdmin) {}

  @Get()
  @ApiResponse({ status: 200, type: InstitutionPage })
  listInstitutions(
    @Req() req: Request,
    @Query(valid(InstitutionListQuery)) q: InstitutionListQuery,
  ) {
    return this.admin.list(req, q);
  }

  @Post()
  @ApiBody({ type: CreateInstitutionDto })
  @ApiResponse({ status: 201, type: InstitutionDetail })
  @ApiResponse({ status: 409, description: "duplicate or account_collision" })
  createInstitution(
    @Req() req: Request,
    @Body(valid(CreateInstitutionDto)) data: CreateInstitutionDto,
  ) {
    return this.admin.create(req, data);
  }

  @Get(":id")
  @ApiResponse({ status: 200, type: InstitutionDetail })
  getInstitution(@Req() req: Request, @Param("id", id) key: string) {
    return this.admin.get(req, key);
  }

  @Post(":id/invitation")
  @HttpCode(200)
  @ApiResponse({
    status: 200,
    type: InstitutionDetail,
    description: "A new invitation is queued; older links stop working.",
  })
  @ApiResponse({
    status: 409,
    description: "account_exists, institution_suspended or account_collision",
  })
  sendInstitutionInvitation(@Req() req: Request, @Param("id", id) key: string) {
    return this.admin.invite(req, key);
  }

  @Post(":id/suspend")
  @HttpCode(200)
  @ApiBody({ type: InstitutionReasonDto })
  @ApiResponse({ status: 200, type: InstitutionDetail })
  suspendInstitution(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(valid(InstitutionReasonDto)) data: InstitutionReasonDto,
  ) {
    return this.admin.setStatus(req, key, true, data.reason);
  }

  @Post(":id/reactivate")
  @HttpCode(200)
  @ApiBody({ type: InstitutionReasonDto })
  @ApiResponse({ status: 200, type: InstitutionDetail })
  reactivateInstitution(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(valid(InstitutionReasonDto)) data: InstitutionReasonDto,
  ) {
    return this.admin.setStatus(req, key, false, data.reason);
  }

  @Post(":id/periods")
  @ApiBody({ type: AddPeriodDto })
  @ApiResponse({ status: 201, type: InstitutionDetail })
  @ApiResponse({ status: 409, description: "period_overlap" })
  addInstitutionPeriod(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(valid(AddPeriodDto)) data: AddPeriodDto,
  ) {
    return this.admin.addPeriod(req, key, data);
  }

  @Post(":id/periods/:periodId/cancel")
  @HttpCode(200)
  @ApiBody({ type: CancelPeriodDto })
  @ApiResponse({ status: 200, type: InstitutionDetail })
  cancelInstitutionPeriod(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Param("periodId", id) periodId: string,
    @Body(valid(CancelPeriodDto)) data: CancelPeriodDto,
  ) {
    return this.admin.cancelPeriod(req, key, periodId, data.reason);
  }

  @Put(":id/categories")
  @ApiBody({ type: ReplaceCategoriesDto })
  @ApiResponse({ status: 200, type: InstitutionDetail })
  @ApiResponse({ status: 409, description: "edit_conflict or archived_reference" })
  replaceInstitutionCategories(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(valid(ReplaceCategoriesDto)) data: ReplaceCategoriesDto,
  ) {
    return this.admin.replaceCategories(req, key, data);
  }

  @Put(":id/name")
  @ApiBody({ type: RenameInstitutionDto })
  @ApiResponse({ status: 200, type: InstitutionDetail })
  @ApiResponse({ status: 409, description: "edit_conflict" })
  renameInstitution(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(valid(RenameInstitutionDto)) data: RenameInstitutionDto,
  ) {
    return this.admin.rename(req, key, data);
  }

  @Post(":id/logo")
  @HttpCode(200)
  @ApiBody({ type: UploadLogoDto })
  @ApiResponse({ status: 200, type: InstitutionDetail })
  @ApiResponse(INVALID_LOGO)
  @ApiResponse(LOGO_CONFLICT)
  uploadInstitutionLogo(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(valid(UploadLogoDto)) data: UploadLogoDto,
  ) {
    return this.admin.uploadLogo(req, key, data);
  }

  @Post(":id/logo/remove")
  @HttpCode(200)
  @ApiBody({ type: BrandingEditDto })
  @ApiResponse({ status: 200, type: InstitutionDetail })
  @ApiResponse({ status: 409, description: "edit_conflict" })
  removeInstitutionLogo(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(valid(BrandingEditDto)) data: BrandingEditDto,
  ) {
    return this.admin.removeLogo(req, key, data);
  }

  @Get(":id/logos/:logoId")
  @ApiProduces("image/png")
  @ApiResponse({ status: 200, description: "The image bytes." })
  @ApiResponse(LOGO_DAMAGED)
  async institutionLogo(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("id", id) key: string,
    @Param("logoId", id) logoId: string,
  ) {
    return image(res, await this.admin.logo(req, key, logoId));
  }
}

/**
 * The signed-in institution's own pages. The institution comes from the session only;
 * content routes need an active subscription and stay within licensed categories.
 */
@Controller("institution")
@ApiTags("institution")
@BrowserRoute("session")
export class InstitutionPortalController {
  constructor(@Inject(InstitutionPortal) private readonly portal: InstitutionPortal) {}

  @Get("account")
  @ApiResponse({ status: 200, type: InstitutionOverview })
  institutionAccount(@Req() req: Request) {
    return this.portal.overview(req);
  }

  @Get("branding")
  @ApiResponse({ status: 200, type: InstitutionBrandingView })
  @ApiResponse({ status: 403, description: "subscription_inactive or institution_only" })
  institutionBranding(@Req() req: Request) {
    return this.portal.branding(req);
  }

  @Post("branding/logo")
  @HttpCode(200)
  @ApiBody({ type: UploadLogoDto })
  @ApiResponse({ status: 200, type: InstitutionBrandingView })
  @ApiResponse(INVALID_LOGO)
  @ApiResponse(LOGO_CONFLICT)
  uploadOwnLogo(@Req() req: Request, @Body(valid(UploadLogoDto)) data: UploadLogoDto) {
    return this.portal.uploadLogo(req, data);
  }

  @Post("branding/logo/remove")
  @HttpCode(200)
  @ApiBody({ type: BrandingEditDto })
  @ApiResponse({ status: 200, type: InstitutionBrandingView })
  @ApiResponse({ status: 409, description: "edit_conflict" })
  removeOwnLogo(@Req() req: Request, @Body(valid(BrandingEditDto)) data: BrandingEditDto) {
    return this.portal.removeLogo(req, data);
  }

  @Get("branding/logos/:logoId")
  @ApiProduces("image/png")
  @ApiResponse({ status: 200, description: "The image bytes, of any version of the own logo." })
  @ApiResponse(LOGO_DAMAGED)
  async ownLogo(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Param("logoId", id) logoId: string,
  ) {
    return image(res, await this.portal.logo(req, logoId));
  }

  @Get("categories")
  @ApiResponse({ status: 200, type: InstitutionCategoryList })
  @ApiResponse({ status: 403, description: "subscription_inactive or institution_only" })
  institutionCategories(@Req() req: Request) {
    return this.portal.categories(req);
  }

  @Get("categories/:categoryId")
  @ApiResponse({ status: 200, type: InstitutionCategoryDetail })
  @ApiResponse({ status: 404, description: "Not a licensed active category." })
  institutionCategory(@Req() req: Request, @Param("categoryId", id) categoryId: string) {
    return this.portal.category(req, categoryId);
  }
}

@Controller("auth/institution-invitations")
@ApiTags("institution")
export class InstitutionInvitationController {
  constructor(@Inject(InstitutionEnrollment) private readonly enrollment: InstitutionEnrollment) {}

  @Post("accept")
  @HttpCode(204)
  @BrowserRoute("public")
  @ApiBody({ type: AcceptInstitutionDto })
  @ApiResponse({ status: 204, description: "The account is ready; sign in with the new password." })
  @ApiResponse({ status: 409, description: "account_collision" })
  acceptInstitutionInvitation(
    @Req() req: Request,
    @Body(valid(AcceptInstitutionDto)) data: AcceptInstitutionDto,
  ) {
    return this.enrollment.accept(req, data);
  }
}
