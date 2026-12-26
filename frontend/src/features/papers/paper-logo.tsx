"use client";
import { useState } from "react";
import type { Logo } from "@/lib/institution-client";

/**
 * The logo at the top of a paper, in its own proportions. When it cannot be shown, that is
 * said in its place, with the server's reason: a paper never looks as if it had no logo, or
 * another one. Key it by the version, so that a new version starts afresh.
 */
export function PaperLogo({ logo, name, src }: { logo: Logo; name: string; src: string }) {
  const [problem, setProblem] = useState("");
  async function explain() {
    setProblem("The logo could not be loaded. Reload the page to try again.");
    const answer = await fetch(src, { cache: "no-store" }).catch(() => null);
    const details = answer && !answer.ok ? await answer.json().catch(() => null) : null;
    if (typeof details?.detail === "string") setProblem(details.detail);
  }
  if (problem)
    return (
      <p role="alert" className="mx-auto max-w-md rounded border border-red-300 bg-red-50 px-3 py-2 text-sm font-semibold text-red-900">
        {problem}
      </p>
    );
  return (
    // Private bytes behind the session, already sized for print: nothing for next/image to do.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={name + " logo"}
      width={logo.width}
      height={logo.height}
      onError={() => void explain()}
      className="mx-auto mb-2 h-auto max-h-24 w-auto max-w-[min(100%,20rem)] object-contain"
    />
  );
}
