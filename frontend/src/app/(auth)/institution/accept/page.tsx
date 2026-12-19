import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/feedback";
import { IdentityForm } from "@/features/auth/identity-form";

export const metadata: Metadata = { title: "Set up your institution account", robots: { index: false } };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      <IdentityForm mode="institution" />
    </Suspense>
  );
}
