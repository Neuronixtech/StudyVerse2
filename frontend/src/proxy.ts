import { NextResponse, type NextRequest } from "next/server";
import { institutionEdition, isLearnerRoute } from "@/lib/edition";

/**
 * In the institutional edition, learner-facing pages answer 404 on every path to them:
 * direct URLs, client navigation and prefetches. The pages and their data are kept.
 */
export function proxy(request: NextRequest) {
  if (institutionEdition && isLearnerRoute(request.nextUrl.pathname)) {
    // No route serves this path, so Next.js renders the not-found page with status 404.
    return NextResponse.rewrite(new URL("/_unavailable", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|apple-icon.png).*)"],
};
