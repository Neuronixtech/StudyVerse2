"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/feedback";
import { Modal } from "@/components/ui/modal";
import { refusalOf, unanswered } from "@/features/institution/access-recovery";
import { problemOf } from "@/lib/taxonomy-client";
import { counted } from "@/lib/utils";
import { api, type Copied, type Status } from "./paper-model";

const BADGE = {
  DRAFT: { tone: "amber", label: "Draft" },
  FINAL: { tone: "green", label: "Finalized" },
  ARCHIVED: { tone: "slate", label: "Archived" },
} as const;
export const StatusBadge = ({ status }: { status: Status }) => (
  <Badge tone={BADGE[status].tone} size="xs">
    {BADGE[status].label}
  </Badge>
);

export type Notice = { text: string; failed?: boolean };
export const NoticeBar = ({ notice }: { notice: Notice | null }) =>
  notice && (
    <Callout tone={notice.failed ? "danger" : "success"}>
      <span role={notice.failed ? "alert" : "status"}>{notice.text}</span>
    </Callout>
  );

/** Copying, archiving and restoring, alike in the library and on a paper's own page. */
export function usePaperActions({ onChanged, onEnded }: { onChanged: () => void; onEnded: () => void }) {
  const router = useRouter();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [copy, setCopy] = useState<Copied | null>(null);
  const open = (id: string) => router.push("/institution/papers/" + id + "/edit");

  async function run(action: "duplicate" | "archive" | "restore", id: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice(null);
    try {
      if (action === "duplicate") {
        const made = await api.duplicate(id);
        if (made.unavailable || made.templateDropped || made.usedBefore) setCopy(made);
        else open(made.id);
      } else {
        await api[action](id);
        setNotice({
          text: action === "archive" ? "Paper archived. To find it again, show archived papers in My Question Papers." : "Paper restored to your finalized papers.",
        });
        onChanged();
      }
    } catch (e) {
      const problem = problemOf(e);
      const what = { duplicate: "copied", archive: "archived", restore: "restored" }[action];
      if (refusalOf(problem) === "subscription") onEnded();
      else {
        setNotice({
          failed: true,
          text: unanswered(problem)
            ? "No answer arrived. Check your connection and try again." + (action === "duplicate" ? " Trying again never makes a second copy." : "")
            : `Not ${what}. ${problem.message}`,
        });
        onChanged();
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  const stay = () => {
    setCopy(null);
    onChanged();
  };
  const dialog = (
    <Modal
      open={!!copy}
      size="sm"
      title="Draft copy created"
      onClose={stay}
      footer={
        <>
          <Button variant="secondary" onClick={stay}>
            Stay here
          </Button>
          <Button
            onClick={() => {
              const id = copy!.id;
              setCopy(null);
              open(id);
            }}
          >
            Open the copy
          </Button>
        </>
      }
    >
      <ul className="list-disc space-y-2 pl-4 text-sm">
        {!!copy?.unavailable && (
          <li>
            {counted(copy.unavailable, "question")} {copy.unavailable === 1 ? "has" : "have"} been changed or withdrawn since. Replace{" "}
            {copy.unavailable === 1 ? "it" : "them"} in the copy before finalizing it.
          </li>
        )}
        {!!copy?.usedBefore && (
          <li>
            {counted(copy.usedBefore, "question")} {copy.usedBefore === 1 ? "was" : "were"} used in papers that this one leaves out. The copy lists{" "}
            {copy.usedBefore === 1 ? "it" : "them"}, so that you can replace or remove {copy.usedBefore === 1 ? "it" : "them"}.
          </li>
        )}
        {copy?.templateDropped && (
          <li>Its Photon Expert template is no longer offered, so the copy is an ordinary paper that you can edit freely. Its sections, rules and questions are the same.</li>
        )}
      </ul>
    </Modal>
  );
  return { busy, notice, setNotice, run, dialog };
}
