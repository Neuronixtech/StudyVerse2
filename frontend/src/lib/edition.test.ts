import { describe, expect, it } from "vitest";
import { isLearnerRoute } from "./edition";

describe("learner route detection", () => {
  it("matches learner route trees at any depth, with or without a trailing slash", () => {
    for (const path of ["/courses", "/courses/", "/courses/jee-physics", "/books/cart", "/dashboard/orders/o-1", "/signup", "/admin/bookstore/books/new", "/exam/a-1", "/admin/settings"])
      expect(isLearnerRoute(path), path).toBe(true);
  });
  it("leaves institution, admin, sign-in and public pages alone, including look-alike prefixes", () => {
    for (const path of ["/", "/about", "/login", "/institution", "/institution/categories/x", "/admin", "/admin/institutions", "/admin/taxonomy", "/admin/staff", "/admin/profile", "/coursesx", "/books-info", "/testsuite"])
      expect(isLearnerRoute(path), path).toBe(false);
  });
});
