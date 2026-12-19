import type { Metadata } from "next";
import { AdminDashboard } from "@/features/admin/admin-dashboard";
import { ConsoleHome } from "@/features/admin/console-home";
import { institutionEdition } from "@/lib/edition";

export const metadata: Metadata = { title: "Dashboard" };

export default function Page() {
  return institutionEdition ? <ConsoleHome /> : <AdminDashboard />;
}
