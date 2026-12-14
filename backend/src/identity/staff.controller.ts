import {
  Enrollment,
  PermissionCatalogue,
  StaffGrant,
  StaffInvitation,
  StaffMember,
} from "./auth.responses.js";
import { createValidationPipe } from "../common/errors/validation.js";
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
import { BrowserRoute } from "./auth.guard.js";
import { AcceptDto, GrantDto, InviteDto, StatusDto } from "./auth.dto.js";
import { Staff } from "./staff.service.js";
@Controller("admin/staff")
@ApiTags("staff")
export class StaffController {
  constructor(@Inject(Staff) private readonly staff: Staff) {}
  @Get()
  @ApiResponse({ status: 200, type: [StaffMember] })
  @BrowserRoute("owner")
  list(@Req() req: Request, @Query("after", new ParseUUIDPipe({ optional: true })) after?: string) {
    return this.staff.list(req, false, after);
  }
  @Get("permissions")
  @ApiResponse({ status: 200, type: PermissionCatalogue })
  @BrowserRoute("owner")
  permissions(@Req() req: Request) {
    return this.staff.catalogue(req);
  }
  @Get("invitations")
  @ApiResponse({ status: 200, type: [StaffInvitation] })
  @BrowserRoute("owner")
  invitations(
    @Req() req: Request,
    @Query("after", new ParseUUIDPipe({ optional: true })) after?: string,
  ) {
    return this.staff.list(req, true, after);
  }
  @Post("invitations")
  @ApiResponse({ status: 201, type: StaffInvitation })
  @BrowserRoute("recentOwner")
  @ApiBody({ type: InviteDto })
  invite(@Req() req: Request, @Body(createValidationPipe(InviteDto)) data: InviteDto) {
    return this.staff.invite(req, data);
  }
  @Post("invitations/:id/resend")
  @ApiResponse({ status: 202 })
  @HttpCode(202)
  @BrowserRoute("recentOwner")
  resendInvite(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.staff.updateInvite(req, id, false);
  }
  @Post("invitations/:id/revoke")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("recentOwner")
  revokeInvite(@Req() req: Request, @Param("id", ParseUUIDPipe) id: string) {
    return this.staff.updateInvite(req, id, true);
  }
  @Put(":id/permissions")
  @ApiResponse({ status: 200, type: StaffGrant })
  @BrowserRoute("recentOwner")
  @ApiBody({ type: GrantDto })
  grants(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(createValidationPipe(GrantDto)) data: GrantDto,
  ) {
    return this.staff.grants(req, id, data);
  }
  @Post(":id/suspend")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("recentOwner")
  @ApiBody({ type: StatusDto })
  suspend(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(createValidationPipe(StatusDto)) data: StatusDto,
  ) {
    return this.staff.status(req, id, true, data.reason);
  }
  @Post(":id/reactivate")
  @ApiResponse({ status: 204 })
  @HttpCode(204)
  @BrowserRoute("recentOwner")
  @ApiBody({ type: StatusDto })
  reactivate(
    @Req() req: Request,
    @Param("id", ParseUUIDPipe) id: string,
    @Body(createValidationPipe(StatusDto)) data: StatusDto,
  ) {
    return this.staff.status(req, id, false, data.reason);
  }
}
@Controller("auth/staff-invitations")
@ApiTags("staff")
export class AcceptInvitationController {
  constructor(@Inject(Staff) private readonly staff: Staff) {}
  @Post("accept")
  @ApiResponse({ status: 200, type: Enrollment })
  @HttpCode(200)
  @BrowserRoute("public")
  @ApiBody({ type: AcceptDto })
  accept(@Req() req: Request, @Body(createValidationPipe(AcceptDto)) data: AcceptDto) {
    return this.staff.accept(req, data);
  }
}
