import { describe, expect, it } from "vitest";
import { CHANGE_LIMITS, EditingRoute, rateAction, rateTier } from "./auth.guard.js";

class Editing {
  change() {}
}
EditingRoute()(Editing);
class Plain {
  change() {}
  marked() {}
}
const method = (type: { prototype: object }, name: string): object => {
  const value: unknown = Object.getOwnPropertyDescriptor(type.prototype, name)?.value;
  if (typeof value !== "function") throw new Error("Expected a method.");
  return value;
};
const marked = Object.getOwnPropertyDescriptor(Plain.prototype, "marked");
if (marked) EditingRoute()(Plain.prototype, "marked", marked);

describe("change rate tiers", () => {
  it("uses the editing tier only where a route or controller declares it", () => {
    expect(rateTier(method(Editing, "change"), Editing, "session")).toBe("editing");
    expect(rateTier(method(Plain, "marked"), Plain, "session")).toBe("editing");
    expect(rateTier(method(Plain, "change"), Plain, "session")).toBe("default");
  });

  it("never relaxes limits on public routes", () => {
    expect(rateTier(method(Editing, "change"), Editing, "public")).toBe("default");
  });
});

describe("change rate buckets", () => {
  it("keeps the existing default limits and bucket names", () => {
    expect(CHANGE_LIMITS.default).toEqual({ session: 10, ip: 45 });
    expect(rateAction("default", Plain, method(Plain, "change"))).toBe("change");
  });

  it("counts editing routes per controller and action, apart from default buckets", () => {
    expect(CHANGE_LIMITS.editing).toEqual({ session: 300, ip: 600 });
    const editing = rateAction("editing", Editing, method(Editing, "change"));
    expect(editing).toBe("editing:Editing.change");
    expect(editing).not.toBe(rateAction("default", Plain, method(Plain, "change")));
    expect(rateAction("editing", Plain, method(Plain, "marked"))).toBe("editing:Plain.marked");
  });
});
