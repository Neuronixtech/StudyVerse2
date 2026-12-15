import type { Metadata } from "next";
import { brandName, company } from "@/lib/brand";

// Placeholder until the client supplies the approved Terms of Use. It states no legal terms
// of its own, and stays out of search results and the sitemap until the real text arrives.
export const metadata: Metadata = {
  title: "Terms of Use",
  description: `The Terms of Use for ${brandName}.`,
  alternates: { canonical: "/terms" },
  robots: { index: false, follow: true },
};

export default function TermsPage() {
  return (
    <article className="container-page max-w-3xl space-y-6 py-12 sm:py-16">
      <h1 className="text-4xl font-extrabold tracking-tight">Terms of Use</h1>
      <p className="text-lg leading-relaxed text-slate-600">
        The full Terms of Use for {brandName} are being finalised and will be published on this page.
      </p>
      <p className="leading-relaxed">
        For questions about these terms, contact us at{" "}
        <a className="font-medium underline" href={`mailto:${company.email}`}>
          {company.email}
        </a>
        .
      </p>
    </article>
  );
}
