import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { PaperPage } from "@/features/papers/paper-page";
export const instant = false;
export default function Page({ params }: PageProps<"/institution/papers/[id]/preview">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      {params.then(({ id }) => (
        <PaperPage id={id} mode="preview" />
      ))}
    </Suspense>
  );
}
