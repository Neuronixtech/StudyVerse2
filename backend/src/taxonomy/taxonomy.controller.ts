import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { ApiBody, ApiResponse, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { createValidationPipe } from "../common/errors/validation.js";
import { BrowserRoute, EditingRoute, RequirePermissions } from "../identity/auth.guard.js";
import { TaxonomyCatalogue } from "./catalogue.service.js";
import { TaxonomySelectors } from "./selectors.service.js";
import { TaxonomySyllabi } from "./syllabus.service.js";
import {
  CatalogueQuery,
  CreateCategoryDto,
  CreateCodedEntryDto,
  CreateTaxonomyEntryDto,
  CreateOfferingDto,
  CreateProgrammeDto,
  CreateSubjectDto,
  CreateSyllabusDto,
  CreateSyllabusVersionDto,
  TaxonomyEditDto,
  TaxonomyOrderDto,
  PathQuery,
  ProgrammeQuery,
  SharedArchiveDto,
  RelabelOfferingDto,
  TaxonomyRenameDto,
  UpdateSyllabusDto,
  SearchQuery,
  SelectorQuery,
  SubjectRenameDto,
  SyllabusQuery,
  UpdateCategoryDto,
  UpdateTaxonomyEntryDto,
} from "./taxonomy.dto.js";
import {
  BoardPage,
  CategoryOptionPage,
  CategoryPage,
  LevelPage,
  PathPage,
  ProgrammePage,
  SubjectPage,
  SyllabusPage,
  TaxonomyBoard,
  TaxonomyCategory,
  TaxonomyChapter,
  TaxonomyImpact,
  TaxonomyLevel,
  TaxonomyOffering,
  TaxonomyOption,
  TaxonomyOutline,
  TaxonomyProgramme,
  TaxonomySearchHit,
  TaxonomySubject,
  TaxonomySyllabus,
  TaxonomyTopic,
  TaxonomyVersion,
} from "./taxonomy.responses.js";
import { TAXONOMY_MANAGE, TAXONOMY_SELECT } from "./taxonomy.support.js";

const id = new ParseUUIDPipe();
/** A change to the shared catalogue: the Owner's session policy, added to the class's. */
const Global = () => BrowserRoute("owner");
const body = createValidationPipe;
const query = createValidationPipe;

/**
 * Academic taxonomy management. Owner, or Staff holding taxonomy.manage (an explicit
 * DENY wins). Every change re-checks the session and permission in its own transaction
 * and is audited there. Changes to the shared exam categories and subjects, which
 * courses, tests and bookstore products also use, are global operations: Owner only
 * (`@Global()`), whatever taxonomy permission a Staff member holds.
 */
@Controller("admin/taxonomy")
@ApiTags("taxonomy")
@BrowserRoute("session")
@RequirePermissions(TAXONOMY_MANAGE)
@EditingRoute()
export class TaxonomyController {
  constructor(
    @Inject(TaxonomyCatalogue) private readonly catalogue: TaxonomyCatalogue,
    @Inject(TaxonomySyllabi) private readonly syllabi: TaxonomySyllabi,
  ) {}

  // ----- Exam categories -----
  @Get("categories")
  @ApiResponse({ status: 200, type: CategoryPage })
  listCategories(@Query(query(CatalogueQuery)) q: CatalogueQuery) {
    return this.catalogue.listCategories(q);
  }
  @Post("categories")
  @Global()
  @ApiBody({ type: CreateCategoryDto })
  @ApiResponse({ status: 201, type: TaxonomyCategory })
  createCategory(@Req() req: Request, @Body(body(CreateCategoryDto)) data: CreateCategoryDto) {
    return this.catalogue.createCategory(req, data);
  }
  @Patch("categories/:id")
  @Global()
  @ApiBody({ type: UpdateCategoryDto })
  @ApiResponse({ status: 200, type: TaxonomyCategory })
  updateCategory(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(UpdateCategoryDto)) data: UpdateCategoryDto,
  ) {
    return this.catalogue.updateCategory(req, key, data);
  }
  @Get("categories/:id/impact")
  @Global()
  @ApiResponse({ status: 200, type: TaxonomyImpact })
  categoryImpact(@Param("id", id) key: string) {
    return this.catalogue.impact("categories", key);
  }
  @Post("categories/:id/archive")
  @Global()
  @HttpCode(200)
  @ApiBody({ type: SharedArchiveDto })
  @ApiResponse({ status: 200, type: TaxonomyCategory })
  archiveCategory(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(SharedArchiveDto)) data: SharedArchiveDto,
  ) {
    return this.catalogue.archive(
      req,
      "categories",
      key,
      data.expectedEdit,
      data.acknowledgeImpact,
    );
  }
  @Post("categories/:id/restore")
  @Global()
  @HttpCode(200)
  @ApiBody({ type: SharedArchiveDto })
  @ApiResponse({ status: 200, type: TaxonomyCategory })
  restoreCategory(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(SharedArchiveDto)) data: SharedArchiveDto,
  ) {
    return this.catalogue.restore(
      req,
      "categories",
      key,
      data.expectedEdit,
      data.acknowledgeImpact,
    );
  }

  // ----- Subjects -----
  @Get("subjects")
  @ApiResponse({ status: 200, type: SubjectPage })
  listSubjects(@Query(query(CatalogueQuery)) q: CatalogueQuery) {
    return this.catalogue.listSubjects(q);
  }
  @Post("subjects")
  @Global()
  @ApiBody({ type: CreateSubjectDto })
  @ApiResponse({ status: 201, type: TaxonomySubject })
  createSubject(@Req() req: Request, @Body(body(CreateSubjectDto)) data: CreateSubjectDto) {
    return this.catalogue.createSubject(req, data);
  }
  @Patch("subjects/:id")
  @Global()
  @ApiBody({ type: SubjectRenameDto })
  @ApiResponse({ status: 200, type: TaxonomySubject })
  renameSubject(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(SubjectRenameDto)) data: SubjectRenameDto,
  ) {
    return this.catalogue.renameSubject(req, key, data);
  }
  @Get("subjects/:id/impact")
  @Global()
  @ApiResponse({ status: 200, type: TaxonomyImpact })
  subjectImpact(@Param("id", id) key: string) {
    return this.catalogue.impact("subjects", key);
  }
  @Post("subjects/:id/archive")
  @Global()
  @HttpCode(200)
  @ApiBody({ type: SharedArchiveDto })
  @ApiResponse({ status: 200, type: TaxonomySubject })
  archiveSubject(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(SharedArchiveDto)) data: SharedArchiveDto,
  ) {
    return this.catalogue.archive(req, "subjects", key, data.expectedEdit, data.acknowledgeImpact);
  }
  @Post("subjects/:id/restore")
  @Global()
  @HttpCode(200)
  @ApiBody({ type: SharedArchiveDto })
  @ApiResponse({ status: 200, type: TaxonomySubject })
  restoreSubject(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(SharedArchiveDto)) data: SharedArchiveDto,
  ) {
    return this.catalogue.restore(req, "subjects", key, data.expectedEdit, data.acknowledgeImpact);
  }

  // ----- Boards -----
  @Get("boards")
  @ApiResponse({ status: 200, type: BoardPage })
  listBoards(@Query(query(CatalogueQuery)) q: CatalogueQuery) {
    return this.catalogue.listBoards(q);
  }
  @Post("boards")
  @ApiBody({ type: CreateCodedEntryDto })
  @ApiResponse({ status: 201, type: TaxonomyBoard })
  createBoard(@Req() req: Request, @Body(body(CreateCodedEntryDto)) data: CreateCodedEntryDto) {
    return this.catalogue.createBoard(req, data);
  }
  @Patch("boards/:id")
  @ApiBody({ type: TaxonomyRenameDto })
  @ApiResponse({ status: 200, type: TaxonomyBoard })
  renameBoard(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyRenameDto)) data: TaxonomyRenameDto,
  ) {
    return this.catalogue.renameBoard(req, key, data);
  }
  @Post("boards/:id/archive")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyBoard })
  archiveBoard(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.catalogue.archive(req, "boards", key, data.expectedEdit);
  }
  @Post("boards/:id/restore")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyBoard })
  restoreBoard(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.catalogue.restore(req, "boards", key, data.expectedEdit);
  }

  // ----- Academic levels -----
  @Get("levels")
  @ApiResponse({ status: 200, type: LevelPage })
  listLevels(@Query(query(CatalogueQuery)) q: CatalogueQuery) {
    return this.catalogue.listLevels(q);
  }
  @Post("levels")
  @ApiBody({ type: CreateCodedEntryDto })
  @ApiResponse({ status: 201, type: TaxonomyLevel })
  createLevel(@Req() req: Request, @Body(body(CreateCodedEntryDto)) data: CreateCodedEntryDto) {
    return this.catalogue.createLevel(req, data);
  }
  @Put("levels/order")
  @ApiBody({ type: TaxonomyOrderDto })
  @ApiResponse({ status: 200, type: [TaxonomyLevel] })
  orderLevels(@Req() req: Request, @Body(body(TaxonomyOrderDto)) data: TaxonomyOrderDto) {
    return this.catalogue.orderLevels(req, data.ids);
  }
  @Patch("levels/:id")
  @ApiBody({ type: TaxonomyRenameDto })
  @ApiResponse({ status: 200, type: TaxonomyLevel })
  renameLevel(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyRenameDto)) data: TaxonomyRenameDto,
  ) {
    return this.catalogue.renameLevel(req, key, data);
  }
  @Post("levels/:id/archive")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyLevel })
  archiveLevel(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.catalogue.archive(req, "levels", key, data.expectedEdit);
  }
  @Post("levels/:id/restore")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyLevel })
  restoreLevel(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.catalogue.restore(req, "levels", key, data.expectedEdit);
  }

  // ----- Programmes -----
  @Get("programmes")
  @ApiResponse({ status: 200, type: ProgrammePage })
  listProgrammes(@Query(query(ProgrammeQuery)) q: ProgrammeQuery) {
    return this.catalogue.listProgrammes(q);
  }
  @Post("programmes")
  @ApiBody({ type: CreateProgrammeDto })
  @ApiResponse({ status: 201, type: TaxonomyProgramme })
  createProgramme(@Req() req: Request, @Body(body(CreateProgrammeDto)) data: CreateProgrammeDto) {
    return this.catalogue.createProgramme(req, data);
  }
  @Post("programmes/:id/archive")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyProgramme })
  archiveProgramme(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.catalogue.archive(req, "programmes", key, data.expectedEdit);
  }
  @Post("programmes/:id/restore")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyProgramme })
  restoreProgramme(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.catalogue.restore(req, "programmes", key, data.expectedEdit);
  }

  // ----- Syllabi -----
  @Get("syllabi")
  @ApiResponse({ status: 200, type: SyllabusPage })
  listSyllabi(@Query(query(SyllabusQuery)) q: SyllabusQuery) {
    return this.syllabi.listSyllabi(q);
  }
  @Post("syllabi")
  @ApiBody({ type: CreateSyllabusDto })
  @ApiResponse({ status: 201, type: TaxonomySyllabus })
  createSyllabus(@Req() req: Request, @Body(body(CreateSyllabusDto)) data: CreateSyllabusDto) {
    return this.syllabi.createSyllabus(req, data);
  }
  @Get("syllabi/:id")
  @ApiResponse({ status: 200, type: TaxonomySyllabus })
  getSyllabus(@Param("id", id) key: string) {
    return this.syllabi.getSyllabus(key);
  }
  @Patch("syllabi/:id")
  @ApiBody({ type: UpdateSyllabusDto })
  @ApiResponse({ status: 200, type: TaxonomySyllabus })
  updateSyllabus(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(UpdateSyllabusDto)) data: UpdateSyllabusDto,
  ) {
    return this.syllabi.updateSyllabus(req, key, data);
  }
  @Post("syllabi/:id/archive")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomySyllabus })
  archiveSyllabus(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.syllabi.setSyllabusActive(req, key, data.expectedEdit, false);
  }
  @Post("syllabi/:id/restore")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomySyllabus })
  restoreSyllabus(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.syllabi.setSyllabusActive(req, key, data.expectedEdit, true);
  }
  @Post("syllabi/:id/versions")
  @ApiBody({ type: CreateSyllabusVersionDto })
  @ApiResponse({ status: 201, type: TaxonomyVersion })
  createVersion(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(CreateSyllabusVersionDto)) data: CreateSyllabusVersionDto,
  ) {
    return this.syllabi.createVersion(req, key, data.cloneFromVersionId);
  }

  // ----- Editions -----
  @Get("versions/:id")
  @ApiResponse({ status: 200, type: TaxonomyVersion })
  getVersion(@Param("id", id) key: string) {
    return this.syllabi.getVersion(key);
  }
  @Get("versions/:id/search")
  @ApiResponse({ status: 200, type: [TaxonomySearchHit] })
  search(@Param("id", id) key: string, @Query(query(SearchQuery)) q: SearchQuery) {
    return this.syllabi.search(key, q.q);
  }
  @Post("versions/:id/activate")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyVersion })
  activate(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.syllabi.activate(req, key, data.expectedEdit);
  }
  @Post("versions/:id/retire")
  @HttpCode(200)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 200, type: TaxonomyVersion })
  retire(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) data: TaxonomyEditDto,
  ) {
    return this.syllabi.retire(req, key, data.expectedEdit);
  }
  @Post("versions/:id/offerings")
  @ApiBody({ type: CreateOfferingDto })
  @ApiResponse({ status: 201, type: TaxonomyOffering })
  createOffering(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(CreateOfferingDto)) data: CreateOfferingDto,
  ) {
    return this.syllabi.createOffering(req, key, data);
  }
  @Put("versions/:id/offerings/order")
  @ApiBody({ type: TaxonomyOrderDto })
  @ApiResponse({ status: 200, type: [TaxonomyOffering] })
  orderOfferings(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyOrderDto)) data: TaxonomyOrderDto,
  ) {
    return this.syllabi.orderOfferings(req, key, data.ids);
  }

  // ----- Subjects of an edition (offerings) -----
  @Get("offerings/:id/outline")
  @ApiResponse({ status: 200, type: TaxonomyOutline })
  outline(@Param("id", id) key: string) {
    return this.syllabi.outline(key);
  }
  @Patch("offerings/:id")
  @ApiBody({ type: RelabelOfferingDto })
  @ApiResponse({ status: 200, type: TaxonomyOffering })
  relabelOffering(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(RelabelOfferingDto)) data: RelabelOfferingDto,
  ) {
    return this.syllabi.relabelOffering(req, key, data);
  }
  @Delete("offerings/:id")
  @HttpCode(204)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 204 })
  deleteOffering(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) q: TaxonomyEditDto,
  ) {
    return this.syllabi.deleteOffering(req, key, q.expectedEdit);
  }
  @Post("offerings/:id/chapters")
  @ApiBody({ type: CreateTaxonomyEntryDto })
  @ApiResponse({ status: 201, type: TaxonomyChapter })
  createChapter(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(CreateTaxonomyEntryDto)) data: CreateTaxonomyEntryDto,
  ) {
    return this.syllabi.createChapter(req, key, data);
  }
  @Put("offerings/:id/chapters/order")
  @ApiBody({ type: TaxonomyOrderDto })
  @ApiResponse({ status: 200, type: [TaxonomyChapter] })
  orderChapters(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyOrderDto)) data: TaxonomyOrderDto,
  ) {
    return this.syllabi.orderChapters(req, key, data.ids);
  }

  // ----- Chapters and topics -----
  @Patch("chapters/:id")
  @ApiBody({ type: UpdateTaxonomyEntryDto })
  @ApiResponse({ status: 200, type: TaxonomyChapter })
  updateChapter(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(UpdateTaxonomyEntryDto)) data: UpdateTaxonomyEntryDto,
  ) {
    return this.syllabi.updateChapter(req, key, data);
  }
  @Delete("chapters/:id")
  @HttpCode(204)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 204 })
  deleteChapter(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) q: TaxonomyEditDto,
  ) {
    return this.syllabi.deleteChapter(req, key, q.expectedEdit);
  }
  @Post("chapters/:id/topics")
  @ApiBody({ type: CreateTaxonomyEntryDto })
  @ApiResponse({ status: 201, type: TaxonomyTopic })
  createTopic(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(CreateTaxonomyEntryDto)) data: CreateTaxonomyEntryDto,
  ) {
    return this.syllabi.createTopic(req, key, data);
  }
  @Put("chapters/:id/topics/order")
  @ApiBody({ type: TaxonomyOrderDto })
  @ApiResponse({ status: 200, type: [TaxonomyTopic] })
  orderTopics(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyOrderDto)) data: TaxonomyOrderDto,
  ) {
    return this.syllabi.orderTopics(req, key, data.ids);
  }
  @Patch("topics/:id")
  @ApiBody({ type: UpdateTaxonomyEntryDto })
  @ApiResponse({ status: 200, type: TaxonomyTopic })
  updateTopic(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(UpdateTaxonomyEntryDto)) data: UpdateTaxonomyEntryDto,
  ) {
    return this.syllabi.updateTopic(req, key, data);
  }
  @Delete("topics/:id")
  @HttpCode(204)
  @ApiBody({ type: TaxonomyEditDto })
  @ApiResponse({ status: 204 })
  deleteTopic(
    @Req() req: Request,
    @Param("id", id) key: string,
    @Body(body(TaxonomyEditDto)) q: TaxonomyEditDto,
  ) {
    return this.syllabi.deleteTopic(req, key, q.expectedEdit);
  }
}

/**
 * Read-only selectors for later workflows. Published editions only. taxonomy.manage,
 * question.read or blueprint.manage: readers and authors never need management rights.
 */
@Controller("taxonomy")
@ApiTags("taxonomy")
@BrowserRoute("session")
@RequirePermissions(TAXONOMY_SELECT)
export class TaxonomySelectorController {
  constructor(@Inject(TaxonomySelectors) private readonly selectors: TaxonomySelectors) {}

  @Get("categories")
  @ApiResponse({ status: 200, type: CategoryOptionPage })
  categories(@Query(query(SelectorQuery)) q: SelectorQuery) {
    return this.selectors.categories(q);
  }
  @Get("paths")
  @ApiResponse({ status: 200, type: PathPage })
  paths(@Query(query(PathQuery)) q: PathQuery) {
    return this.selectors.paths(q);
  }
  @Get("versions/:id/offerings")
  @ApiResponse({ status: 200, type: [TaxonomyOption] })
  offerings(@Param("id", id) key: string) {
    return this.selectors.offerings(key);
  }
  @Get("offerings/:id/chapters")
  @ApiResponse({ status: 200, type: [TaxonomyOption] })
  chapters(@Param("id", id) key: string) {
    return this.selectors.chapters(key);
  }
  @Get("chapters/:id/topics")
  @ApiResponse({ status: 200, type: [TaxonomyOption] })
  topics(@Param("id", id) key: string) {
    return this.selectors.topics(key);
  }
}
