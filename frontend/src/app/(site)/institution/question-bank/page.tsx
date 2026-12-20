import type { Metadata } from "next";
import { InstitutionQuestionBank } from "@/features/question-bank/question-bank-browser";

export const metadata: Metadata = { title: "Question bank", robots: { index: false } };

export default function Page() {
  return <InstitutionQuestionBank />;
}
