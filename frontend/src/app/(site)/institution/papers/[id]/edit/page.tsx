import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { PaperPage } from "@/features/papers/paper-page";
export const instant = false;
export default function Page({ params, searchParams }: PageProps<"/institution/papers/[id]/edit">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      {Promise.all([params, searchParams]).then(([{ id }, query]) => (
        <PaperPage id={id} mode="edit" justSaved={query.saved === "1"} />
      ))}
    </Suspense>
  );
}
