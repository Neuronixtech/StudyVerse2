import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { PaperPage } from "@/features/papers/paper-page";

// The template to start from is only known when the page is requested.
export const instant = false;
export default function Page({ searchParams }: PageProps<"/institution/papers/new">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      {searchParams.then(({ template, used }) => (
        <PaperPage mode="new" template={typeof template === "string" && template ? template : undefined} used={typeof used === "string" ? used : undefined} />
      ))}
    </Suspense>
  );
}
