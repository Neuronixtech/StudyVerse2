import { AccountSecurity } from "@/features/auth/account-security";
import type { Metadata } from "next";
import { AdminProfilePage } from "@/features/admin/admin-settings";

export const metadata: Metadata = { title: "Account settings" };

export default function Page() {
  return process.env.NEXT_PUBLIC_STUDYVERSE_AUTH === "enabled" ? <AccountSecurity /> : <AdminProfilePage />;
}
