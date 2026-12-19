import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { InstitutionCategory } from "@/features/institution/institution-portal";

// Signed-in, per-request pages whose ids are not known at build time: rendered on request
// (the shared header and navigation read the pathname, which only exists then).
export const instant = false;

export const metadata: Metadata = { title: "Exam category", robots: { index: false } };

export default function Page({ params }: PageProps<"/institution/categories/[categoryId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      {params.then(({ categoryId }) => (
        <InstitutionCategory categoryId={categoryId} />
      ))}
    </Suspense>
  );
}
