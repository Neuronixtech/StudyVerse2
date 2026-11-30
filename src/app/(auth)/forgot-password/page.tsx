import {Suspense} from "react";
import { IdentityForm } from "@/features/auth/identity-form";
import type { Metadata } from "next";
import { ForgotPasswordForm } from "@/features/auth/auth-forms";

export const metadata: Metadata = { title: "Forgot password" };

export default function Page() {
  return <Suspense fallback={null}>{process.env.NEXT_PUBLIC_STUDYVERSE_AUTH === "enabled" ? <IdentityForm mode="forgot" /> : <ForgotPasswordForm />}</Suspense>;
}
