import { describe, expect, it } from "vitest";
import { formatInstant, formatLocalDate, subscriptionSummary, todayInIndia, type SubscriptionStatus } from "./institution-client";

const none: SubscriptionStatus = { state: "none", current: null, accessEndDate: null, accessEndsAt: null, next: null, last: null };
const window = (startDate: string, endDate: string) => ({ id: "p", startsAt: "", endsAt: "", startDate, endDate });

describe("institution subscription display", () => {
  it("shows calendar dates as entered, whatever the browser's time zone", () => {
    expect(formatLocalDate("2027-03-31")).toBe("31 Mar 2027");
    expect(formatLocalDate("2027-01-01")).toBe("1 Jan 2027");
  });
  it("shows instants in India time", () => {
    // 18:30 UTC is midnight in India.
    expect(formatInstant("2026-12-19T18:30:00.000Z")).toMatch(/^20 Dec 2026, 12:00\s?am IST$/i);
  });
  it("summarises each state from the server's dates", () => {
    expect(subscriptionSummary(none)).toBe("No subscription yet");
    expect(subscriptionSummary({ ...none, state: "active", current: window("2026-12-01", "2026-12-31"), accessEndDate: "2027-03-31" })).toBe(
      "Active until 31 Mar 2027",
    );
    expect(subscriptionSummary({ ...none, state: "scheduled", next: window("2027-01-01", "2027-12-31") })).toBe("Starts 1 Jan 2027");
    expect(subscriptionSummary({ ...none, state: "expired", last: window("2026-01-01", "2026-12-18") })).toBe("Ended 18 Dec 2026");
  });
  it("takes today's date in India, which can differ from UTC", () => {
    expect(todayInIndia(new Date("2026-12-19T18:29:59Z"))).toBe("2026-12-19");
    expect(todayInIndia(new Date("2026-12-19T18:30:00Z"))).toBe("2026-12-20");
  });
});
