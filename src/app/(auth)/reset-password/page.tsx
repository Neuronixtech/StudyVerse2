import { IdentityForm } from "@/features/auth/identity-form";
import type { Metadata } from "next";
import { Suspense } from "react";
import { Skeleton } from "@/components/ui/feedback";
import { ResetPasswordForm } from "@/features/auth/auth-forms";

export const metadata: Metadata = { title: "Reset password" };

export default function Page() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full rounded-2xl" />}>
      {process.env.NEXT_PUBLIC_STUDYVERSE_AUTH === "enabled" ? <IdentityForm mode="reset" /> : <ResetPasswordForm />}
    </Suspense>
  );
}
