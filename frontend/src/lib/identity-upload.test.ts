import { afterEach, describe, expect, it, vi } from "vitest";
import { identityUpload } from "./identity-client";

class FakeRequest {
  static last: FakeRequest;
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  status = 0;
  responseText = "";
  headers: Record<string, string> = {};
  sent = "";
  target = "";
  constructor() {
    FakeRequest.last = this;
  }
  open(method: string, url: string) {
    this.target = method + " " + url;
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value;
  }
  send(body: string) {
    this.sent = body;
  }
  answer(status: number, text: string) {
    this.status = status;
    this.responseText = text;
    this.onload?.();
  }
}
afterEach(() => vi.unstubAllGlobals());

describe("identityUpload", () => {
  const start = () => {
    vi.stubGlobal("XMLHttpRequest", FakeRequest);
    const progress = vi.fn();
    return { progress, result: identityUpload<{ ok: boolean }>("institution/branding/logo", { data: "AA==" }, progress) };
  };
  it("sends the request as every other change, and reports how much was sent", async () => {
    const { progress, result } = start();
    const request = FakeRequest.last;
    expect(request.target).toBe("POST /api/v1/institution/branding/logo");
    expect(request.headers).toEqual({ "Content-Type": "application/json", "X-StudyVerse-Request": "1" });
    expect(JSON.parse(request.sent)).toEqual({ data: "AA==" });
    request.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 4 });
    request.upload.onprogress?.({ lengthComputable: false, loaded: 2, total: 0 });
    expect(progress.mock.calls).toEqual([[0.25]]);
    request.answer(200, '{"ok":true}');
    expect(await result).toEqual({ ok: true });
  });
  it("keeps the server's reason, also when the answer is no problem document", async () => {
    const refused = start();
    FakeRequest.last.answer(409, '{"detail":"Changed elsewhere.","code":"edit_conflict"}');
    await expect(refused.result).rejects.toMatchObject({ status: 409, message: "Changed elsewhere.", code: "edit_conflict" });
    const broken = start();
    FakeRequest.last.answer(502, "<html>");
    await expect(broken.result).rejects.toMatchObject({ status: 502 });
    const lost = start();
    FakeRequest.last.onerror?.();
    await expect(lost.result).rejects.toThrow(/interrupted/);
  });
});
