import type { Metadata } from "next";
import { TaxonomyAdmin } from "@/features/taxonomy/taxonomy-admin";

export const metadata: Metadata = { title: "Academic taxonomy" };

export default function Page() {
  return <TaxonomyAdmin />;
}
