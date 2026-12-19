import type { Metadata } from "next";
import { InstitutionPortal } from "@/features/institution/institution-portal";

export const metadata: Metadata = { title: "Your institution", robots: { index: false } };

export default function Page() {
  return <InstitutionPortal />;
}
