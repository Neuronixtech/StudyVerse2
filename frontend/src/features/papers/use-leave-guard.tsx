"use client";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/modal";

/**
 * Asks before unsaved work is left behind: closing the tab, following a link, signing out
 * or pressing Back. Back cannot be cancelled, so while there is unsaved work one extra
 * history entry for the same page absorbs the first press; it is removed again before the
 * page navigates on.
 */
export function useLeaveGuard(dirty: boolean, name: string) {
  const [ask, setAsk] = useState<{ go: () => void; stay?: () => void } | null>(null);
  const unsaved = useRef(dirty);
  const extra = useRef(false);
  const leaving = useRef(false);

  function absorbBack() {
    if (extra.current) return;
    // The copied state lets the router recognise the entry as this page.
    window.history.pushState(window.history.state, "");
    extra.current = true;
  }
  /** Removes the extra entry, so what follows replaces or leaves the page itself. */
  async function settle() {
    if (!extra.current) return;
    extra.current = false;
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        window.removeEventListener("popstate", done);
        resolve();
      };
      const timer = setTimeout(done, 500);
      window.addEventListener("popstate", done);
      window.history.back();
    });
  }

  useEffect(() => {
    unsaved.current = dirty;
    if (dirty) absorbBack();
  }, [dirty]);

  useEffect(() => {
    leaving.current = false;
    const unload = (e: BeforeUnloadEvent) => {
      if (leaving.current || !unsaved.current) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const click = (e: MouseEvent) => {
      if (leaving.current || !unsaved.current || !(e.target instanceof Element)) return;
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const target = e.target.closest<HTMLElement>("a[href], [data-leaves]");
      if (!target) return;
      if (target instanceof HTMLAnchorElement && (!/^https?:$/.test(target.protocol) || (target.target && target.target !== "_self"))) return;
      e.preventDefault();
      e.stopPropagation();
      setAsk({
        go: () => {
          leaving.current = true;
          // The control itself continues, so menus close and the router navigates as usual.
          void settle().then(() => target.click());
        },
      });
    };
    const back = () => {
      if (!extra.current) return;
      extra.current = false;
      if (!unsaved.current) return window.history.back();
      setAsk({
        go: () => {
          leaving.current = true;
          window.history.back();
        },
        stay: absorbBack,
      });
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("popstate", back);
    document.addEventListener("click", click, true);
    return () => {
      window.removeEventListener("beforeunload", unload);
      window.removeEventListener("popstate", back);
      document.removeEventListener("click", click, true);
    };
  }, []);

  return {
    settle,
    /** The next navigation is ours: the draft is saved, or the person chose to drop it. */
    allow: () => {
      leaving.current = true;
    },
    dialog: (
      <ConfirmDialog
        open={!!ask}
        title="Leave without saving?"
        description={`“${name}” has unsaved changes. They will be lost if you leave now.`}
        confirmLabel="Leave without saving"
        tone="danger"
        onClose={() => {
          ask?.stay?.();
          setAsk(null);
        }}
        onConfirm={() => {
          const go = ask?.go;
          setAsk(null);
          go?.();
        }}
      />
    ),
  };
}
