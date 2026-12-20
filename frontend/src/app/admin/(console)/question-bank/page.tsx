import type { Metadata } from "next";
import { QuestionBankList } from "@/features/question-bank/question-bank-admin";

export const metadata: Metadata = { title: "Question bank" };

export default function Page() {
  return <QuestionBankList />;
}
