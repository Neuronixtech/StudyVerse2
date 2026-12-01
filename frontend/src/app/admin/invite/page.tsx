import { Suspense } from "react";
import { IdentityForm } from "@/features/auth/identity-form";

export const metadata = { title: "Accept your staff invitation" };
export default function Page() {
  return <Suspense fallback={<p>Loading…</p>}><IdentityForm mode="invite" /></Suspense>;
}
