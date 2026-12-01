import { AccountSecurity } from "@/features/auth/account-security";
import type { Metadata } from "next";
import { ProfileSettings } from "@/features/dashboard/dashboard-pages";

export const metadata: Metadata = { title: "Profile & settings" };

export default function Page() {
  return process.env.NEXT_PUBLIC_STUDYVERSE_AUTH === "enabled" ? <AccountSecurity /> : <ProfileSettings />;
}
