import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityError } from "@/lib/identity-client";
import { PaperDocumentsCard } from "./paper-documents";
import type { PaperDocument } from "./paper-model";

const identity = vi.hoisted(() => ({ api: vi.fn(), file: vi.fn() }));
vi.mock("@/lib/identity-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identity-client")>()),
  identityApi: identity.api,
  identityFile: identity.file,
}));

const made = (kind: PaperDocument["kind"], status: PaperDocument["status"], set = "A"): PaperDocument => ({
  kind,
  set,
  status,
  id: status === "NONE" ? null : kind + set,
  problem: status === "FAILED" ? "A picture of this paper is missing." : null,
  pages: status === "READY" ? 4 : null,
  bytes: status === "READY" ? 231_000 : null,
});
const all = (status: PaperDocument["status"], sets = ["A"]) => sets.flatMap((set) => (["PAPER", "SOLUTIONS", "KEY"] as const).map((k) => made(k, status, set)));
const path = "institution/papers/p-1/documents";
const requests = () => identity.api.mock.calls.filter(([, method]) => method === "POST");
let items: PaperDocument[];
let available = true;
let problems: string[];
const onEnded = vi.fn();
const show = () => render(<PaperDocumentsCard paperId="p-1" onEnded={onEnded} />);
const later = () => act(() => vi.advanceTimersByTimeAsync(2100));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  items = all("NONE");
  available = true;
  problems = [];
  onEnded.mockReset();
  identity.file.mockReset();
  identity.api.mockReset().mockImplementation(async (_path: string, method?: string, body?: { documents: { kind: string; set: string }[] }) => {
    if (method === "POST") items = items.map((d) => (body!.documents.some((c) => c.kind === d.kind && c.set === d.set) ? { ...d, status: "WAITING", problem: null, id: d.kind } : d));
    return { available, problems, items };
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("PDF documents of a finalized paper", () => {
  it("asks for one, watches it, and downloads it under the server's name", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: "Prepare Question paper" }));
    expect(requests()).toEqual([[path, "POST", { documents: [{ kind: "PAPER", set: "A" }] }]]);
    expect(await screen.findByText("Preparing…")).toBeVisible();
    await later();
    expect(screen.getByRole("status")).toHaveTextContent("Preparing documents: 0 of 1 ready.");
    items = items.map((d) => (d.kind === "PAPER" ? made("PAPER", "READY") : d));
    await later();
    expect(await screen.findByText("4 pages, 231 KB")).toBeVisible();
    // Nothing is being made, so nothing more is asked.
    const calls = identity.api.mock.calls.length;
    await later();
    expect(identity.api.mock.calls).toHaveLength(calls);

    identity.file.mockResolvedValue({ blob: new Blob(["%PDF-"]), name: "Unit test - Question paper.pdf" });
    URL.createObjectURL = vi.fn(() => "blob:made");
    URL.revokeObjectURL = vi.fn();
    let saved = "";
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved = this.download + " " + this.href;
    });
    await userEvent.click(screen.getByRole("button", { name: "Download Question paper" }));
    expect(identity.file).toHaveBeenCalledWith(path + "/PAPERA/file");
    expect(saved).toBe("Unit test - Question paper.pdf blob:made");
  });

  it("prepares everything that is missing at once, for every set", async () => {
    items = [...all("NONE", ["A", "B"])].map((d) => (d.kind === "KEY" && d.set === "B" ? made("KEY", "READY", "B") : d));
    show();
    expect(await screen.findByRole("region", { name: "Set B" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Prepare all" }));
    expect(requests()[0][2].documents).toHaveLength(5);
    expect(screen.getByRole("button", { name: "Download Answer key, set B" })).toBeVisible();
  });

  it("says why a document failed, and offers it again", async () => {
    items = [made("PAPER", "FAILED"), made("SOLUTIONS", "READY"), made("KEY", "READY")];
    show();
    expect(await screen.findByText("A picture of this paper is missing.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Try again: Question paper" }));
    expect(requests()[0][2]).toEqual({ documents: [{ kind: "PAPER", set: "A" }] });
  });

  it("offers nothing to prepare or try again for a paper that can never be printed", async () => {
    problems = ["There is text in another language in question 3."];
    items = [made("PAPER", "READY"), made("SOLUTIONS", "FAILED"), made("KEY", "NONE")];
    show();
    expect(await screen.findByText("PDF documents cannot be made of this paper")).toBeVisible();
    expect(screen.getByText(problems[0])).toBeVisible();
    expect(screen.getByText(/duplicate it and correct the copy/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Prepare|Try again/ })).toBeNull();
    // What was made before stays available.
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Download Question paper"]);
  });

  it("explains a refusal, a lost answer and an interrupted download", async () => {
    items = [made("PAPER", "NONE"), made("SOLUTIONS", "NONE"), made("KEY", "READY")];
    show();
    const ask = await screen.findByRole("button", { name: "Prepare Question paper" });
    identity.api.mockRejectedValueOnce(new IdentityError(409, "Up to 24 documents can wait at a time.", "too_many_documents"));
    await userEvent.click(ask);
    expect(await screen.findByRole("alert")).toHaveTextContent("Up to 24 documents");
    identity.api.mockRejectedValueOnce(new TypeError("network"));
    await userEvent.click(ask);
    expect(await screen.findByRole("alert")).toHaveTextContent("Trying again is safe");
    identity.file.mockRejectedValueOnce(new IdentityError(409, "The stored document is missing or damaged.", "document_unavailable"));
    await userEvent.click(screen.getByRole("button", { name: "Download Answer key" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("missing or damaged");
  });

  it("keeps watching after a lost answer, and says so", async () => {
    items = all("WAITING");
    show();
    expect(await screen.findAllByText("Preparing…")).toHaveLength(3);
    identity.api.mockRejectedValueOnce(new TypeError("network"));
    await later();
    expect(screen.getByRole("alert")).toHaveTextContent("Documents are still being made.");
    items = all("READY");
    await later();
    expect(screen.getAllByText("Download PDF")).toHaveLength(3);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("still offers finished documents where new ones cannot be made", async () => {
    items = [made("PAPER", "READY"), made("SOLUTIONS", "NONE"), made("KEY", "NONE")];
    available = false;
    show();
    expect(await screen.findByText(/cannot be made at the moment/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Prepare Detailed solutions" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Download Question paper" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Prepare all" })).toBeNull();
  });

  it("hands over when the subscription has ended", async () => {
    show();
    const ask = await screen.findByRole("button", { name: "Prepare Answer key" });
    identity.api.mockRejectedValueOnce(new IdentityError(403, "Inactive.", "subscription_inactive"));
    await userEvent.click(ask);
    expect(onEnded).toHaveBeenCalledOnce();
  });
});
