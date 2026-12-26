"use client";

import Link from "next/link";
import { ArrowRight, Building2, LayoutTemplate, Library, Network, ShieldCheck, type LucideIcon } from "lucide-react";
import { Card, PageHeader } from "@/components/ui/feedback";
import { useSession } from "@/lib/hooks";
import { canSee } from "./admin-shell";

const SECTIONS: { href: string; title: string; body: string; icon: LucideIcon; ownerOnly?: boolean; grant?: string | readonly string[] }[] = [
  {
    href: "/admin/institutions",
    title: "Institutions",
    body: "Create institution accounts, send invitations, record subscription periods and licensed exam categories.",
    icon: Building2,
    ownerOnly: true,
  },
  {
    href: "/admin/taxonomy",
    title: "Academic taxonomy",
    body: "Exam categories, programmes and the published syllabus editions institutions see.",
    icon: Network,
    grant: "taxonomy.manage",
  },
  {
    href: "/admin/question-bank",
    title: "Question bank",
    body: "Write, review and publish the questions institutions choose from.",
    icon: Library,
    grant: "question.read",
  },
  {
    href: "/admin/blueprints",
    title: "Exam blueprints",
    body: "Prepare, check and publish the Photon Expert templates institutions start papers from.",
    icon: LayoutTemplate,
    grant: ["blueprint.manage", "expert.manage"],
  },
  { href: "/admin/staff", title: "Admins & staff", body: "Invite staff and manage their permissions.", icon: ShieldCheck, ownerOnly: true },
];

/** Admin console start page of the institutional edition: links to the screens this release offers. */
export function ConsoleHome() {
  const { admin } = useSession();
  if (!admin) return null;
  const sections = SECTIONS.filter((s) => canSee(admin, { ...s, label: s.title }));
  return (
    <div className="space-y-6">
      <PageHeader title={`Welcome, ${admin.name.split(" ")[0]}`} description="Choose what to work on." />
      {sections.length === 0 ? (
        <Card>
          <p className="px-5 py-6 text-sm text-slate-500">No sections are available to your account yet. Ask the Owner for access.</p>
        </Card>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {sections.map((s) => (
            <li key={s.href}>
              <Link href={s.href} className="block h-full rounded-2xl border border-line bg-surface p-5 shadow-card transition-colors hover:border-brand-300">
                <s.icon className="size-6 text-brand-600" />
                <p className="mt-3 flex items-center gap-2 font-bold text-fg">
                  {s.title} <ArrowRight className="size-4 text-slate-400" />
                </p>
                <p className="mt-1 text-sm text-slate-500">{s.body}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
