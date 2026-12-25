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
} from "@nestjs/common";
import { ApiBody, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { createValidationPipe as valid } from "../common/errors/validation.js";
import { BrowserRoute, EditingRoute, RequirePermissions } from "../identity/auth.guard.js";
import { BankOutline, BankPyqFacets } from "../questions/question.responses.js";
import {
  BANK_CHECK,
  BLUEPRINT_MANAGE,
  BLUEPRINT_READ,
  BlueprintAdmin,
  EXPERT_PUBLISH,
} from "./blueprint-admin.service.js";
import { ExpertTemplates } from "./blueprint-template.service.js";
import {
  BlueprintDraftDto,
  BlueprintQuery,
  CreateBlueprintDto,
  ExpectedDto,
  FacetQuery,
  NewVersionDto,
  RenameDto,
  SupplyDto,
  TemplateQuery,
  WithdrawDto,
} from "./blueprint.dto.js";
import {
  BlueprintDetail,
  BlueprintHistory,
  BlueprintId,
  BlueprintPage,
  BlueprintVersionDetail,
  SupplyCheck,
  TemplateDetail,
  TemplatePage,
} from "./blueprint.responses.js";

const id = new ParseUUIDPipe();
const conflict = { status: 409, description: "edit_conflict, or not possible in this state" };

/**
 * Photon Expert blueprints for the Owner and Staff (Phase 6C). Authors need
 * blueprint.manage. Publishing and withdrawing need paper.read and expert.manage with a
 * recent sign-in. Each change checks its permissions again in its own transaction.
 */
@Controller("admin/blueprints")
@ApiTags("blueprints")
@BrowserRoute("session")
@RequirePermissions(BLUEPRINT_READ)
@EditingRoute()
export class BlueprintAdminController {
  constructor(@Inject(BlueprintAdmin) private readonly blueprints: BlueprintAdmin) {}

  @Get()
  @ApiResponse({ status: 200, type: BlueprintPage })
  list(@Query(valid(BlueprintQuery)) query: BlueprintQuery) {
    return this.blueprints.list(query);
  }

  @Post()
  @RequirePermissions(BLUEPRINT_MANAGE)
  @ApiBody({ type: CreateBlueprintDto })
  @ApiResponse({ status: 201, type: BlueprintVersionDetail, description: "Draft version 1." })
  @ApiResponse({ status: 409, description: "duplicate or not_placeable" })
  create(@Req() req: Request, @Body(valid(CreateBlueprintDto)) dto: CreateBlueprintDto) {
    return this.blueprints.create(req, dto);
  }

  @Get("facets")
  @ApiResponse({ status: 200, type: BankPyqFacets })
  facets(@Query(valid(FacetQuery)) query: FacetQuery) {
    return this.blueprints.facets(query.categoryId);
  }

  @Get("editions/:editionId/outline")
  @ApiResponse({ status: 200, type: BankOutline })
  outline(@Param("editionId", id) editionId: string) {
    return this.blueprints.outline(editionId);
  }

  @Get("versions/:versionId")
  @ApiResponse({ status: 200, type: BlueprintVersionDetail })
  version(@Param("versionId", id) versionId: string) {
    return this.blueprints.version(versionId);
  }

  @Put("versions/:versionId")
  @RequirePermissions(BLUEPRINT_MANAGE)
  @ApiBody({ type: BlueprintDraftDto })
  @ApiResponse({ status: 200, type: BlueprintVersionDetail })
  @ApiResponse({ status: 409, description: "edit_conflict or version_sealed" })
  saveDraft(
    @Req() req: Request,
    @Param("versionId", id) versionId: string,
    @Body(valid(BlueprintDraftDto)) dto: BlueprintDraftDto,
  ) {
    return this.blueprints.saveDraft(req, versionId, dto);
  }

  @Post("versions/:versionId/discard")
  @RequirePermissions(BLUEPRINT_MANAGE)
  @HttpCode(200)
  @ApiBody({ type: ExpectedDto })
  @ApiResponse({ status: 200, type: BlueprintId })
  @ApiResponse(conflict)
  discardDraft(
    @Req() req: Request,
    @Param("versionId", id) versionId: string,
    @Body(valid(ExpectedDto)) dto: ExpectedDto,
  ) {
    return this.blueprints.discard(req, versionId, dto.expectedEdit);
  }

  @Post("versions/:versionId/availability")
  @RequirePermissions(BANK_CHECK)
  @HttpCode(200)
  @ApiResponse({
    status: 200,
    type: SupplyCheck,
    description: "Whether the questions published now can fill the saved version. Advisory.",
  })
  availability(@Param("versionId", id) versionId: string) {
    return this.blueprints.supply(versionId);
  }

  @Post("versions/:versionId/publish")
  @BrowserRoute("recent")
  @RequirePermissions(EXPERT_PUBLISH)
  @HttpCode(200)
  @ApiBody({ type: ExpectedDto })
  @ApiResponse({ status: 200, type: BlueprintVersionDetail })
  @ApiResponse({ status: 409, description: "incomplete with field errors, or edit_conflict" })
  publishVersion(
    @Req() req: Request,
    @Param("versionId", id) versionId: string,
    @Body(valid(ExpectedDto)) dto: ExpectedDto,
  ) {
    return this.blueprints.publish(req, versionId, dto.expectedEdit);
  }

  @Post("versions/:versionId/withdraw")
  @BrowserRoute("recent")
  @RequirePermissions(EXPERT_PUBLISH)
  @HttpCode(200)
  @ApiBody({ type: WithdrawDto })
  @ApiResponse({ status: 200, type: BlueprintVersionDetail })
  @ApiResponse(conflict)
  withdrawVersion(
    @Req() req: Request,
    @Param("versionId", id) versionId: string,
    @Body(valid(WithdrawDto)) dto: WithdrawDto,
  ) {
    return this.blueprints.withdraw(req, versionId, dto);
  }

  @Get(":blueprintId")
  @ApiResponse({ status: 200, type: BlueprintDetail })
  detail(@Param("blueprintId", id) blueprintId: string) {
    return this.blueprints.detail(blueprintId);
  }

  @Get(":blueprintId/history")
  @ApiResponse({ status: 200, type: BlueprintHistory })
  history(@Param("blueprintId", id) blueprintId: string) {
    return this.blueprints.history(blueprintId);
  }

  @Put(":blueprintId")
  @RequirePermissions(BLUEPRINT_MANAGE)
  @ApiBody({ type: RenameDto })
  @ApiResponse({ status: 200, type: BlueprintDetail })
  @ApiResponse({ status: 409, description: "duplicate or edit_conflict" })
  rename(
    @Req() req: Request,
    @Param("blueprintId", id) blueprintId: string,
    @Body(valid(RenameDto)) dto: RenameDto,
  ) {
    return this.blueprints.rename(req, blueprintId, dto);
  }

  @Post(":blueprintId/versions")
  @RequirePermissions(BLUEPRINT_MANAGE)
  @ApiBody({ type: NewVersionDto })
  @ApiResponse({
    status: 201,
    type: BlueprintVersionDetail,
    description: "A draft copied from the chosen version.",
  })
  @ApiResponse({ status: 409, description: "open_draft, not_placeable or edit_conflict" })
  startVersion(
    @Req() req: Request,
    @Param("blueprintId", id) blueprintId: string,
    @Body(valid(NewVersionDto)) dto: NewVersionDto,
  ) {
    return this.blueprints.startVersion(req, blueprintId, dto);
  }

  @Post(":blueprintId/archive")
  @RequirePermissions(BLUEPRINT_MANAGE)
  @HttpCode(200)
  @ApiBody({ type: ExpectedDto })
  @ApiResponse({ status: 200, type: BlueprintDetail })
  @ApiResponse(conflict)
  archiveBlueprint(
    @Req() req: Request,
    @Param("blueprintId", id) blueprintId: string,
    @Body(valid(ExpectedDto)) dto: ExpectedDto,
  ) {
    return this.blueprints.setActive(req, blueprintId, false, dto.expectedEdit);
  }

  @Post(":blueprintId/restore")
  @RequirePermissions(BLUEPRINT_MANAGE)
  @HttpCode(200)
  @ApiBody({ type: ExpectedDto })
  @ApiResponse({ status: 200, type: BlueprintDetail })
  @ApiResponse(conflict)
  restoreBlueprint(
    @Req() req: Request,
    @Param("blueprintId", id) blueprintId: string,
    @Body(valid(ExpectedDto)) dto: ExpectedDto,
  ) {
    return this.blueprints.setActive(req, blueprintId, true, dto.expectedEdit);
  }
}

/** Published templates for the signed-in institution's licensed categories. Read-only. */
@Controller("institution/blueprints")
@ApiTags("institution")
@BrowserRoute("session")
@EditingRoute()
export class ExpertTemplateController {
  constructor(@Inject(ExpertTemplates) private readonly templates: ExpertTemplates) {}

  @Get()
  @ApiResponse({ status: 200, type: TemplatePage })
  @ApiResponse({ status: 403, description: "subscription_inactive or institution_only" })
  list(@Req() req: Request, @Query(valid(TemplateQuery)) query: TemplateQuery) {
    return this.templates.list(req, query);
  }

  @Get(":versionId")
  @ApiResponse({ status: 200, type: TemplateDetail })
  @ApiResponse({ status: 404, description: "template_unavailable" })
  detail(@Req() req: Request, @Param("versionId", id) versionId: string) {
    return this.templates.detail(req, versionId);
  }

  @Post(":versionId/availability")
  @HttpCode(200)
  @ApiBody({ type: SupplyDto, required: false })
  @ApiResponse({
    status: 200,
    type: SupplyCheck,
    description: "Whether the questions published now can fill every section. Nothing is reserved.",
  })
  availability(
    @Req() req: Request,
    @Param("versionId", id) versionId: string,
    @Body(valid(SupplyDto)) dto?: SupplyDto,
  ) {
    return this.templates.supply(req, versionId, dto?.reuse);
  }
}
