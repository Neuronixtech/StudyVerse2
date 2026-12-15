import { describe, expect, it } from "vitest";
import { learnerReturnPath, MAX_RETURN_PATH } from "./return-path.js";

describe("learnerReturnPath", () => {
  it.each([
    ["/dashboard", "/dashboard"],
    ["/courses?level=jee&page=2", "/courses?level=jee&page=2"],
    ["/tests/t-demo#section-2", "/tests/t-demo"],
    ["/courses/../dashboard", "/dashboard"],
    ["/%2F%2Fevil.example", "/%2F%2Fevil.example"],
  ])("accepts the internal page %s", (raw, expected) => {
    expect(learnerReturnPath(raw)).toBe(expected);
  });

  it.each([
    ["another origin", "https://evil.example/"],
    ["a protocol-relative URL", "//evil.example"],
    ["a protocol-relative URL after normalization", "/..//evil.example"],
    ["a backslash", "/\\evil.example"],
    ["a control character", "/dash\tboard"],
    ["a scheme", "javascript:alert(1)"],
    ["a relative path", "dashboard"],
    ["the API", "/api/v1/admin/staff"],
    ["the API in another case", "/API/v1/auth/session"],
    ["the admin console", "/admin"],
    ["an admin page", "/admin/staff"],
    ["a sign-in page", "/login"],
    ["the sign-up page", "/signup?next=/dashboard"],
    ["an empty value", ""],
    ["a non-string", 42],
    ["an overlong path", "/" + "a".repeat(MAX_RETURN_PATH)],
  ])("refuses %s", (_label, raw) => {
    expect(learnerReturnPath(raw)).toBeNull();
  });
});
