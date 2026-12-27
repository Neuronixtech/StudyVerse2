import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError, type Principal } from "@/lib/identity-client";
import type { BankPage, BankQuestion, QuestionDetail, Revision } from "@/lib/question-bank-client";
import { ContentView } from "./content-view";
import { QuestionPreview } from "./question-preview";
import { QuestionBankList, QuestionCreatePage, QuestionDetailView } from "./question-bank-admin";
import { InstitutionQuestionBank } from "./question-bank-browser";

/*
 * The question bank screens (Photon Exam Phase 5) driven only by the server's answers:
 * safe rendering of structured content, no answers unless the server returned them, the
 * review workflow's prompts, and the institution browser. The server enforces access.
 */

const identity = vi.hoisted(() => ({ api: vi.fn(), principal: null as Principal | null }));
vi.mock("next/navigation", () => import("@/test/mocks/next-navigation"));
vi.mock("@/lib/identity-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/identity-client")>();
  return {
    ...actual,
    integratedIdentity: true,
    identityApi: identity.api,
    refreshIdentity: vi.fn(async () => undefined),
    useIdentity: () => ({ status: identity.principal ? "authenticated" : "visitor", principal: identity.principal }),
  };
});

const principal = (roles: string[], permissions: string[] = [], administrative = true): Principal => ({
  id: "u-1",
  displayName: "Fixture",
  email: "fixture@example.test",
  joinedAt: "2026-12-01T00:00:00Z",
  expiresAt: "2099-01-01T00:00:00Z",
  phone: null,
  city: null,
  targetExam: null,
  targetYear: null,
  administrative,
  hasPassword: true,
  googleEnabled: false,
  googleLinked: false,
  roles,
  permissions,
});
type Routes = Record<string, (body?: unknown) => unknown>;
function serve(routes: Routes) {
  identity.api.mockImplementation(async (path: string, method = "GET", body?: unknown) => {
    const handler = routes[`${method} ${path}`] ?? routes[path];
    if (!handler) throw new Error(`Unexpected request ${method} ${path}`);
    return handler(body);
  });
}
const text = (value: string) => ({ v: 1 as const, blocks: [{ kind: "paragraph" as const, children: [{ kind: "text" as const, text: value }] }] });
const person = { id: "u-1", displayName: "Fixture" };
const placement = {
  category: { id: "c-neet", name: "NEET" },
  syllabus: { versionId: "v-1", name: "NEET syllabus", academicYear: "2026-27", edition: 1, state: "ACTIVE" },
  subject: { id: "o-1", name: "Biology" },
  chapter: { id: "ch-1", code: "ch-1", name: "Cell" },
  topic: null,
};
const content = {
  format: "SINGLE" as const,
  structures: [],
  difficulty: "EASY" as const,
  language: "en" as const,
  body: text("Which organelle makes ATP?"),
  options: [
    { id: "o-a", body: text("Mitochondrion") },
    { id: "o-b", body: text("Ribosome") },
  ],
  left: [],
  right: [],
  passage: null,
  passageOrder: null,
};
const revision = (state: Revision["state"], change: Partial<Revision> = {}): Revision => ({
  ...content,
  id: "r-1",
  itemId: "q-1",
  number: 1,
  state,
  edit: 3,
  digest: null,
  placement,
  marks: "4",
  negativeMarks: "1",
  sources: [{ kind: "PYQ", examName: "NEET", examYear: 2023, examSession: null, reference: null, originalId: null }],
  hasSecret: true,
  basedOnId: null,
  author: person,
  editor: person,
  approvedBy: null,
  publishedBy: null,
  submittedAt: null,
  approvedAt: null,
  publishedAt: null,
  createdAt: "2026-12-19T10:00:00Z",
  updatedAt: "2026-12-19T10:00:00Z",
  ...change,
});
const detail = (head: Revision, change: Partial<QuestionDetail> = {}): QuestionDetail => ({
  id: "q-1",
  edit: 1,
  isArchived: false,
  archivedAt: null,
  createdAt: "2026-12-19T10:00:00Z",
  updatedAt: "2026-12-19T10:00:00Z",
  currentRevisionId: null,
  category: { id: "c-neet", name: "NEET" },
  createdBy: person,
  head,
  current: null,
  revisions: [{ ...head, format: head.format, difficulty: head.difficulty }],
  events: [{ id: "e-1", revisionId: head.id, revisionNumber: 1, action: "CREATED", reason: null, createdAt: head.createdAt, actor: person }],
  ...change,
});

beforeEach(() => {
  identity.api.mockReset();
  identity.principal = null;
});

describe("structured content", () => {
  it("renders mathematics with KaTeX and never interprets text or refused commands as HTML", () => {
    const { container } = render(
      <ContentView
        imageSrc={(id) => `/img/${id}`}
        doc={{
          v: 1,
          blocks: [
            { kind: "paragraph", children: [{ kind: "text", text: "<img src=x onerror=alert(1)>" }, { kind: "math", latex: "\\frac{1}{2}" }] },
            { kind: "math", latex: "\\href{javascript:alert(1)}{click}" },
            { kind: "math", latex: "\\ce{H2O}" },
            { kind: "image", assetId: "a-1", alt: "A cell diagram" },
          ],
        }}
      />,
    );
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(container.querySelectorAll(".katex").length).toBe(2);
    expect(container.querySelector("a")).toBeNull();
    expect(screen.getByText("\\href{javascript:alert(1)}{click}").tagName).toBe("CODE");
    expect(screen.getByAltText("A cell diagram")).toHaveAttribute("src", "/img/a-1");
    expect(container.querySelectorAll("img")).toHaveLength(1);
  });

  it("shows no answer key unless one is given", () => {
    const { rerender } = render(<QuestionPreview question={content} imageSrc={(id) => id} />);
    expect(screen.queryByLabelText("Answer key")).toBeNull();
    expect(screen.queryByLabelText("Correct")).toBeNull();
    rerender(<QuestionPreview question={content} imageSrc={(id) => id} answer={{ v: 1, kind: "single", optionId: "o-a" }} solution={text("Because.")} />);
    expect(within(screen.getByLabelText("Answer key")).getByText("A")).toBeInTheDocument();
    expect(screen.getByLabelText("Correct")).toBeInTheDocument();
    expect(screen.getByLabelText("Solution")).toHaveTextContent("Because.");
  });
});

describe("question bank administration", () => {
  it("is closed to Staff without question.read and offers creation only to writers", async () => {
    identity.principal = principal(["STAFF"], ["taxonomy.manage"]);
    render(<QuestionBankList />);
    expect(screen.getByText("You don't have access to the question bank")).toBeInTheDocument();
    expect(identity.api).not.toHaveBeenCalled();

    identity.principal = principal(["STAFF"], ["question.read"]);
    serve({
      "admin/question-bank/questions?limit=20&offset=0&order=updated": () => ({
        items: [
          {
            id: "q-1",
            edit: 0,
            isArchived: false,
            publishedNumber: null,
            createdAt: "2026-12-19T10:00:00Z",
            updatedAt: "2026-12-19T10:00:00Z",
            head: { id: "r-1", number: 1, state: "DRAFT", format: "SINGLE", structures: [], difficulty: "EASY", language: "en", excerpt: "Which organelle makes ATP?" },
            placement,
          },
        ],
        total: 1,
        limit: 20,
        offset: 0,
      }),
      "taxonomy/categories?limit=50&offset=0": () => ({ items: [], total: 0, limit: 50, offset: 0 }),
    });
    render(<QuestionBankList />);
    expect(await screen.findByText("Which organelle makes ATP?")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /New question/ })).toBeNull();
  });

  it("asks a writer without answer access to leave the key to a reviewer", async () => {
    identity.principal = principal(["STAFF"], ["question.read", "question.write"]);
    serve({ "taxonomy/categories?limit=50&offset=0": () => ({ items: [], total: 0, limit: 50, offset: 0 }) });
    render(<QuestionCreatePage />);
    expect(await screen.findByText("Answer key hidden")).toBeInTheDocument();
    expect(screen.queryByLabelText("Solution: paragraph")).toBeNull();
    expect(screen.queryByRole("radio", { name: /Correct/ })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Create draft" }));
    expect(await screen.findByText(/Choose the exam category, syllabus and subject first/)).toBeInTheDocument();
    expect(identity.api.mock.calls.some(([path]) => path === "admin/question-bank/questions")).toBe(false);
  });

  it("asks the Owner to confirm a self-review before approving", async () => {
    identity.principal = principal(["OWNER"]);
    const inReview = detail(revision("IN_REVIEW"));
    const approvals: unknown[] = [];
    serve({
      "admin/question-bank/questions/q-1": () => inReview,
      "POST admin/question-bank/revisions/r-1/approve": (body) => {
        approvals.push(body);
        if (approvals.length === 1) throw new IdentityError(409, "Confirm that you reviewed your own work.", "self_review_unconfirmed");
        return detail(revision("APPROVED", { edit: 4 }));
      },
    });
    render(<QuestionDetailView itemId="q-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Approve" }));
    await userEvent.click(await screen.findByRole("button", { name: "I reviewed it: approve" }));
    await waitFor(() => expect(approvals).toEqual([{ expectedEdit: 3 }, { expectedEdit: 3, acknowledgeSelfReview: true }]));
    expect(await screen.findByRole("button", { name: "Publish" })).toBeInTheDocument();
  });

  it("offers archiving only to the Owner; Staff with publish see Publish but not Archive", async () => {
    serve({ "admin/question-bank/questions/q-1": () => detail(revision("APPROVED")) });
    identity.principal = principal(["STAFF"], ["question.read", "question.publish"]);
    const { unmount } = render(<QuestionDetailView itemId="q-1" />);
    expect(await screen.findByRole("button", { name: "Publish" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    unmount();
    serve({ "admin/question-bank/questions/q-1": () => detail(revision("PUBLISHED"), { isArchived: true, currentRevisionId: "r-1" }) });
    render(<QuestionDetailView itemId="q-1" />);
    await screen.findByText("Which organelle makes ATP?");
    expect(screen.queryByRole("button", { name: "Restore" })).toBeNull();
  });

  it("offers archiving and restoring to the Owner", async () => {
    identity.principal = principal(["OWNER"]);
    serve({ "admin/question-bank/questions/q-1": () => detail(revision("PUBLISHED"), { currentRevisionId: "r-1" }) });
    render(<QuestionDetailView itemId="q-1" />);
    expect(await screen.findByRole("button", { name: "Archive" })).toBeInTheDocument();
  });

  it("explains that publication needs a recent sign-in", async () => {
    identity.principal = principal(["OWNER"]);
    serve({
      "admin/question-bank/questions/q-1": () => detail(revision("APPROVED")),
      "POST admin/question-bank/revisions/r-1/publish": () => {
        throw new IdentityError(401, "Sign in again.");
      },
    });
    render(<QuestionDetailView itemId="q-1" />);
    await userEvent.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText("Confirm your sign-in")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sign in again" })).toHaveAttribute("href", "/admin/login?next=%2Fadmin%2Fquestion-bank%2Fq-1");
  });

  it("shows the answer key only after an explicit, audited request", async () => {
    identity.principal = principal(["OWNER"]);
    serve({
      "admin/question-bank/questions/q-1": () => detail(revision("DRAFT")),
      "admin/question-bank/revisions/r-1/secret": () => ({ revisionId: "r-1", edit: 3, answer: { v: 1, kind: "single", optionId: "o-b" }, solution: text("Ribosomes don't.") }),
    });
    render(<QuestionDetailView itemId="q-1" />);
    await screen.findByText("Which organelle makes ATP?");
    expect(screen.queryByLabelText("Answer key")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /Show answer key/ }));
    expect(within(await screen.findByLabelText("Answer key")).getByText("B")).toBeInTheDocument();
  });
});

describe("institution question bank", () => {
  const bankQuestion: BankQuestion = {
    ...content,
    id: "q-1",
    revisionId: "r-1",
    publishedAt: "2026-12-19T10:00:00Z",
    placement,
    pyq: [{ examName: "NEET", examYear: 2023, examSession: null }],
  };
  const page: BankPage = {
    items: [{ ...bankQuestion, excerpt: "Which organelle makes ATP?", printable: true }],
    unprintable: 0,
    total: 1,
    limit: 20,
    offset: 0,
    counts: { difficulty: { EASY: 1 }, format: { SINGLE: 1 } },
  };

  it("lists and previews published questions of licensed categories, without answers", async () => {
    identity.principal = principal(["INSTITUTION"], [], false);
    serve({
      "institution/categories": () => ({ items: [{ id: "c-neet", name: "NEET", slug: "neet" }] }),
      "institution/question-bank/questions?limit=20&offset=0": () => page,
      "institution/question-bank/facets": () => ({ exams: ["NEET"], years: [2023] }),
      "institution/question-bank/questions/q-1": () => bankQuestion,
    });
    render(<InstitutionQuestionBank />);
    expect(await screen.findByText("1 question")).toBeInTheDocument();
    expect(screen.getByLabelText("Easy (1)")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Which organelle makes ATP/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Mitochondrion")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Answer key")).toBeNull();
  });

  it("explains an inactive subscription", async () => {
    identity.principal = principal(["INSTITUTION"], [], false);
    serve({
      "institution/categories": () => {
        throw new IdentityError(403, "Subscription inactive.", "subscription_inactive");
      },
    });
    render(<InstitutionQuestionBank />);
    expect(await screen.findByText("Your subscription is not active")).toBeInTheDocument();
    expect(identity.api.mock.calls.some(([path]) => String(path).startsWith("institution/question-bank"))).toBe(false);
  });
});
