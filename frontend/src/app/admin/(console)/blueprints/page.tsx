import type { Metadata } from "next";
import { BlueprintList } from "@/features/blueprints/blueprint-admin";

export const metadata: Metadata = { title: "Exam blueprints" };

export default function Page() {
  return <BlueprintList />;
}
