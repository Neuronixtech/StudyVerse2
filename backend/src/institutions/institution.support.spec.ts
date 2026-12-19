import { describe, expect, it } from "vitest";
import {
  licensed,
  localDate,
  localMidnight,
  overlaps,
  periodDates,
  periodWindow,
  subscriptionAt,
  subscriptionView,
} from "./institution.support.js";

const at = (iso: string) => new Date(iso);
const period = (id: string, startsAt: string, endsAt: string) => ({
  id,
  startsAt: at(startsAt),
  endsAt: at(endsAt),
});

describe("Asia/Kolkata dates", () => {
  it("maps a local date to the instant it begins (18:30 UTC the day before)", () => {
    expect(localMidnight("2027-04-01")?.toISOString()).toBe("2027-03-31T18:30:00.000Z");
    expect(localMidnight("2028-02-29")?.toISOString()).toBe("2028-02-28T18:30:00.000Z");
  });

  it("rejects dates that do not exist", () => {
    for (const bad of ["2027-02-29", "2027-13-01", "2027-04-31", "27-04-01", "2027-4-1", ""])
      expect(localMidnight(bad)).toBeNull();
  });

  it("reads the local date of an instant, around local midnight", () => {
    expect(localDate(at("2027-03-31T18:29:59.999Z"))).toBe("2027-03-31");
    expect(localDate(at("2027-03-31T18:30:00.000Z"))).toBe("2027-04-01");
  });

  it("turns an inclusive end date into the next local midnight", () => {
    const window = periodWindow("2027-04-01", "2027-04-30");
    expect(window.startsAt.toISOString()).toBe("2027-03-31T18:30:00.000Z");
    expect(window.endsAt.toISOString()).toBe("2027-04-30T18:30:00.000Z");
    expect(periodDates(window)).toEqual({ startDate: "2027-04-01", endDate: "2027-04-30" });
    // A single day is a valid period.
    expect(periodDates(periodWindow("2027-05-05", "2027-05-05"))).toEqual({
      startDate: "2027-05-05",
      endDate: "2027-05-05",
    });
  });

  it("refuses an end before the start, and impossible dates", () => {
    expect(() => periodWindow("2027-04-02", "2027-04-01")).toThrow(/before the first day/);
    expect(() => periodWindow("2027-02-30", "2027-03-01")).toThrow(/real calendar dates/);
  });
});

describe("subscription state at one instant", () => {
  const april = period("april", "2027-03-31T18:30:00.000Z", "2027-04-30T18:30:00.000Z");

  it("is active from the start instant (inclusive)", () => {
    expect(subscriptionAt([april], at("2027-03-31T18:29:59.999Z")).state).toBe("scheduled");
    const s = subscriptionAt([april], at("2027-03-31T18:30:00.000Z"));
    expect(s.state).toBe("active");
    expect(s.current?.id).toBe("april");
  });

  it("is expired from the end instant (exclusive)", () => {
    const before = subscriptionAt([april], at("2027-04-30T18:29:59.999Z"));
    expect(before.state).toBe("active");
    expect(before.accessEndsAt?.toISOString()).toBe("2027-04-30T18:30:00.000Z");
    const after = subscriptionAt([april], at("2027-04-30T18:30:00.000Z"));
    expect(after.state).toBe("expired");
    expect(after.current).toBeNull();
    expect(after.last?.id).toBe("april");
  });

  it("is none without periods", () => {
    expect(subscriptionAt([], at("2027-04-10T00:00:00Z"))).toMatchObject({
      state: "none",
      current: null,
      next: null,
      last: null,
      accessEndsAt: null,
    });
  });

  it("shows a renewal entered in advance as one continuous expiry", () => {
    const may = period("may", "2027-04-30T18:30:00.000Z", "2027-05-31T18:30:00.000Z");
    const later = period("later", "2027-07-31T18:30:00.000Z", "2027-08-31T18:30:00.000Z");
    const s = subscriptionAt([later, may, april], at("2027-04-10T00:00:00Z"));
    expect(s.current?.id).toBe("april");
    expect(s.accessEndsAt?.toISOString()).toBe("2027-05-31T18:30:00.000Z");
    expect(s.next?.id).toBe("may");
    const view = subscriptionView(s);
    expect(view.accessEndDate).toBe("2027-05-31");
    expect(view.current).toMatchObject({ startDate: "2027-04-01", endDate: "2027-04-30" });
  });

  it("treats back-to-back windows as not overlapping", () => {
    const may = period("may", "2027-04-30T18:30:00.000Z", "2027-05-31T18:30:00.000Z");
    expect(overlaps(april, may)).toBe(false);
    expect(overlaps(april, period("x", "2027-04-30T18:29:59.999Z", "2027-05-02T00:00:00Z"))).toBe(
      true,
    );
  });
});

describe("licence filter", () => {
  it("is always an explicit list, so no licence means no rows", () => {
    expect(licensed([])).toEqual({ in: [] });
    expect(licensed(["a", "b"])).toEqual({ in: ["a", "b"] });
  });
});
