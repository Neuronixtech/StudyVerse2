import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { BlueprintPage } from "@/features/blueprints/blueprint-page";

export const instant = false;

export const metadata: Metadata = { title: "Exam blueprint" };

export default function Page({ params }: PageProps<"/admin/blueprints/[blueprintId]">) {
  return (
    <Suspense fallback={<PageSkeleton variant="admin" />}>
      {params.then(({ blueprintId }) => (
        <BlueprintPage key={blueprintId} blueprintId={blueprintId} />
      ))}
    </Suspense>
  );
}
