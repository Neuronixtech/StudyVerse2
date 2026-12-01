import { Suspense } from "react";
import { IdentityForm } from "@/features/auth/identity-form";

export const metadata = { title: "Verify your email" };
export default function Page() {
  return <Suspense fallback={<p>Loading…</p>}><IdentityForm mode="verify" /></Suspense>;
}
