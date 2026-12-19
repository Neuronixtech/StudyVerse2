import { CalendarRange, KeyRound, Layers, Mail, Phone, Sparkles } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Eyebrow } from "@/components/ui/badge";
import { company } from "@/lib/brand";

/**
 * Home page of the institutional edition. It describes only what an institution can do
 * today: receive an account from Photon Educare, hold a dated subscription to licensed
 * exam categories, and sign in to see them.
 */
const STEPS = [
  {
    icon: <KeyRound />,
    title: "An account for your institution",
    body: "Photon Educare creates your institution's account and emails a one-time link to set its password. There is no public sign-up.",
  },
  {
    icon: <Layers />,
    title: "The exam categories you license",
    body: "Your subscription covers the categories agreed with Photon Educare, such as NEET or JEE, organised by the published syllabus.",
  },
  {
    icon: <CalendarRange />,
    title: "Dated subscription periods",
    body: "Each period runs from its first day to its last day, India time. Renew by contacting Photon Educare before access ends.",
  },
];

export function InstitutionHome() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="bg-dots absolute inset-0 -z-10 [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
        <div className="absolute inset-x-0 top-0 -z-20 h-full bg-linear-to-b from-brand-50/80 via-surface to-surface dark:from-brand-400/10" />
        <div className="container-page max-w-3xl pt-14 pb-20 text-center lg:pt-20 lg:pb-24">
          <span className="inline-flex items-center gap-2 rounded-full border border-brand-200 dark:border-brand-400/30 bg-surface px-3 py-1 text-xs font-semibold text-brand-700 dark:text-brand-300 shadow-xs">
            <Sparkles className="size-3.5" /> {company.tagline}
          </span>
          <h1 className="mt-5 text-4xl leading-[1.1] font-extrabold tracking-tight text-balance sm:text-5xl">
            Photon Exam <span className="text-brand-600 dark:text-brand-400">for institutions</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-500 sm:text-lg">
            Examination paper preparation for schools and coaching institutes, built on Photon Educare&apos;s entrance-exam syllabus.
            Access is arranged directly with Photon Educare.
          </p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <ButtonLink href="/login" pill size="lg">
              Institution sign-in
            </ButtonLink>
            <ButtonLink href="/contact" variant="outline" pill size="lg">
              Request access
            </ButtonLink>
          </div>
        </div>
      </section>

      <section className="container-page pb-20 lg:pb-24" aria-labelledby="access-heading">
        <div className="mx-auto max-w-2xl text-center">
          <Eyebrow>How access works</Eyebrow>
          <h2 id="access-heading" className="mt-4 text-3xl font-extrabold tracking-tight text-balance">
            One account per institution
          </h2>
        </div>
        <ol className="mx-auto mt-12 grid max-w-5xl gap-6 md:grid-cols-3">
          {STEPS.map((step) => (
            <li key={step.title} className="rounded-2xl border border-line bg-surface p-6 shadow-card">
              <span className="grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-700 dark:bg-brand-400/10 dark:text-brand-300 [&_svg]:size-5">
                {step.icon}
              </span>
              <h3 className="mt-4 text-base font-bold text-fg">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-500">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="bg-mist py-16" aria-labelledby="contact-heading">
        <div className="container-page flex flex-col items-center gap-4 text-center">
          <h2 id="contact-heading" className="text-2xl font-extrabold tracking-tight">
            Subscriptions and renewals
          </h2>
          <p className="max-w-xl text-sm text-slate-500">Talk to Photon Educare about access for your institution or renewing a subscription.</p>
          <div className="flex flex-wrap justify-center gap-3 text-sm font-semibold">
            <a className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2" href={`mailto:${company.email}`}>
              <Mail className="size-4 text-brand-600" /> {company.email}
            </a>
            <a className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2" href={`tel:+91${company.mobile}`}>
              <Phone className="size-4 text-brand-600" /> {company.mobile}
            </a>
          </div>
        </div>
      </section>
    </>
  );
}
