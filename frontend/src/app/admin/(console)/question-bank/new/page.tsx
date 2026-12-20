import type { Metadata } from "next";
import { QuestionCreatePage } from "@/features/question-bank/question-bank-admin";

export const metadata: Metadata = { title: "New question" };

export default function Page() {
  return <QuestionCreatePage />;
}
