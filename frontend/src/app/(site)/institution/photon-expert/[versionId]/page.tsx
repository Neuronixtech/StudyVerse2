import { Suspense } from "react";
import { PageSkeleton } from "@/components/ui/feedback";
import { TemplatePreview } from "@/features/blueprints/photon-expert";

export const instant = false;
export default function Page({ params }: PageProps<"/institution/photon-expert/[versionId]">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      {params.then(({ versionId }) => (
        <TemplatePreview key={versionId} versionId={versionId} />
      ))}
    </Suspense>
  );
}
