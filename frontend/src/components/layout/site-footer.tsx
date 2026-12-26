import { company } from "@/lib/brand";
import Link from "next/link";
import { Mail, Phone } from "lucide-react";
import { institutionEdition } from "@/lib/edition";
import { Logo } from "../brand";

const COLUMNS = [
  { title: "Company", links: [{ href: "/about", label: "About us" }, { href: "/contact", label: "Contact" }] },
  {
    title: "Learn",
    links: [
      { href: "/courses", label: "All courses" },
      { href: "/tests", label: "Practice tests" },
      { href: "/tests/t-demo", label: "Free demo test" },
      { href: "/subscribe", label: "Pricing" },
    ],
  },
  {
    title: "Exams",
    links: [
      { href: "/courses?exam=jee-main", label: "JEE Main" },
      { href: "/courses?exam=jee-advanced", label: "JEE Advanced" },
      { href: "/courses?exam=mht-cet", label: "MHT-CET" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/login", label: "Log in" },
      { href: "/signup", label: "Create account" },
      { href: "/dashboard", label: "Learner dashboard" },
      { href: "/admin/login", label: "Admin console" },
    ],
  },
];

// The institutional edition links only to what an institution can use.
const INSTITUTION_COLUMNS = [
  COLUMNS[0],
  {
    title: "Institutions",
    links: [
      { href: "/login", label: "Institution sign-in" },
      { href: "/forgot-password", label: "Reset your password" },
      { href: "/contact", label: "Request access" },
    ],
  },
  { title: "Photon Educare", links: [{ href: "/terms", label: "Terms of use" }, { href: "/admin/login", label: "Admin console" }] },
];

export function SiteFooter() {
  const columns = institutionEdition ? INSTITUTION_COLUMNS : COLUMNS;
  return (
    <footer className="mt-auto bg-brand-950 text-brand-100/80">
      <div className="container-page grid gap-10 py-12 sm:grid-cols-2 lg:grid-cols-[1.5fr_repeat(4,1fr)]">
        <div className="max-w-sm sm:col-span-2 lg:col-span-1">
          <Logo light />
          <p className="mt-4 text-sm leading-relaxed">
            {company.overview}
          </p>
          <ul className="mt-5 space-y-2 text-sm">
            <li className="flex items-center gap-2.5">
              <Mail className="size-4 shrink-0 text-brand-300" aria-hidden /> <a className="min-w-0 break-all hover:text-white" href={`mailto:${company.email}`}>{company.email}</a>
            </li>
            <li className="flex items-center gap-2.5">
              <Phone className="size-4 shrink-0 text-brand-300" aria-hidden /> <a className="hover:text-white" href={`tel:+91${company.mobile}`}>{company.mobile}</a>
            </li>
          </ul>
        </div>
        {columns.map((col) => (
          <div key={col.title}>
            <h2 className="text-sm font-bold tracking-wide text-white">{col.title}</h2>
            <ul className="mt-4 space-y-2.5 text-sm">
              {col.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="transition-colors hover:text-white">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className="border-t border-white/10">
        <div className="container-page flex flex-col gap-2 py-5 text-xs sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 {company.legalName}</p>
          <p className="text-brand-200/60">{company.tagline}</p>
        </div>
      </div>
    </footer>
  );
}
