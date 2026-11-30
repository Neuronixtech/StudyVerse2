import { StaffManagement } from "@/features/auth/staff-management";
import type { Metadata } from "next";
import { StaffPage } from "@/features/admin/admin-settings";

export const metadata: Metadata = { title: "Admins & staff" };

export default function Page() {
  return process.env.NEXT_PUBLIC_STUDYVERSE_AUTH === "enabled" ? <StaffManagement /> : <StaffPage />;
}
