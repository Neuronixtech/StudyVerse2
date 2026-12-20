import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { QuestionDetailView } from "@/features/question-bank/question-bank-admin";

// Signed-in, per-request pages whose ids are not known at build time: rendered on request
// (the shared header and navigation read the pathname, which only exists then).
export const instant = false;

export const metadata: Metadata = { title: "Question" };

export default function Page({ params }: PageProps<"/admin/question-bank/[itemId]">) {
  return (
    <Suspense fallback={<PageSkeleton variant="admin" />}>
      {params.then(({ itemId }) => (
        <QuestionDetailView itemId={itemId} />
      ))}
    </Suspense>
  );
}
