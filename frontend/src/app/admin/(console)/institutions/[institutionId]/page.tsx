import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { InstitutionDetailView } from "@/features/institution/institution-admin";

// Signed-in, per-request pages whose ids are not known at build time: rendered on request
// (the shared header and navigation read the pathname, which only exists then).
export const instant = false;

export const metadata: Metadata = { title: "Institution" };

export default function Page({ params }: PageProps<"/admin/institutions/[institutionId]">) {
  return (
    <Suspense fallback={<PageSkeleton variant="admin" />}>
      {params.then(({ institutionId }) => (
        <InstitutionDetailView institutionId={institutionId} />
      ))}
    </Suspense>
  );
}
