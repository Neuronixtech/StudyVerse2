import type { Metadata } from "next";
import { InstitutionList } from "@/features/institution/institution-admin";

export const metadata: Metadata = { title: "Institutions" };

export default function Page() {
  return <InstitutionList />;
}
