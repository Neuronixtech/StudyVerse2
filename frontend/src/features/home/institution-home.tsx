import { FileCheck2, LayoutList, ListChecks, Mail, Phone } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { company } from "@/lib/brand";

/**
 * Home page of the institutional edition. It describes only what an institution can do
 * today: choose questions, arrange and review a paper, under a dated subscription.
 */
const STEPS = [
  {
    icon: <ListChecks />,
    title: "Choose questions",
    body: "Search published questions by subject, chapter, difficulty and format. Every question was reviewed before publication.",
  },
  {
    icon: <LayoutList />,
    title: "Arrange sections and marks",
    body: "Set marks, negative marking and how many questions to answer. The total is worked out as you go.",
  },
  {
    icon: <FileCheck2 />,
    title: "Review the paper",
    body: "Read it as candidates will see it, under your institution's name, and correct anything before you use it.",
  },
];
const ACCESS = [
  ["One account per institution", "Photon Educare creates it and emails a one-time link to set the password. There is no public sign-up."],
  ["The categories you license", "Your subscription covers the exam categories agreed with Photon Educare, such as NEET or JEE."],
  ["Dated periods", "Access runs from the first day to the last day of each period, India time. Contact Photon Educare to renew."],
];

export function InstitutionHome() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div className="bg-dots absolute inset-0 -z-10 [mask-image:linear-gradient(to_bottom,black,transparent_85%)]" />
        <div className="absolute inset-x-0 top-0 -z-20 h-full bg-linear-to-b from-brand-50/80 via-surface to-surface dark:from-brand-400/10" />
        <div className="container-page max-w-3xl pt-14 pb-20 text-center lg:pt-20 lg:pb-24">
          <p className="text-sm font-semibold text-brand-700 dark:text-brand-300">{company.tagline}</p>
          <h1 className="mt-5 text-4xl leading-[1.1] font-extrabold tracking-tight text-balance sm:text-5xl">
            Photon Exam <span className="text-brand-600 dark:text-brand-400">for institutions</span>
          </h1>
          <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate-500 sm:text-lg">
            Prepare NEET, JEE and other entrance examination papers from Photon Educare&apos;s reviewed question bank. Made for schools
            and coaching institutes.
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

      <section className="container-page pb-16 lg:pb-20" aria-labelledby="steps-heading">
        <h2 id="steps-heading" className="text-center text-3xl font-extrabold tracking-tight text-balance">
          A paper in three steps
        </h2>
        <ol className="mx-auto mt-10 grid max-w-5xl gap-x-10 gap-y-8 md:grid-cols-3">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <span className="text-brand-700 dark:text-brand-300 [&_svg]:size-7" aria-hidden>
                {step.icon}
              </span>
              <h3 className="mt-3 text-lg font-bold text-fg">
                {i + 1}. {step.title}
              </h3>
              <p className="mt-1.5 leading-relaxed">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="container-page pb-16 lg:pb-20" aria-labelledby="access-heading">
        <div className="mx-auto max-w-5xl border-t border-line pt-12">
          <h2 id="access-heading" className="text-2xl font-extrabold tracking-tight">
            How access works
          </h2>
          <dl className="mt-6 divide-y divide-line">
            {ACCESS.map(([name, body]) => (
              <div key={name} className="grid gap-1 py-4 md:grid-cols-[16rem_1fr] md:gap-6">
                <dt className="font-bold text-fg">{name}</dt>
                <dd className="leading-relaxed">{body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section className="bg-mist py-16" aria-labelledby="contact-heading">
        <div className="container-page flex flex-col items-center gap-4 text-center">
          <h2 id="contact-heading" className="text-2xl font-extrabold tracking-tight">
            Subscriptions and renewals
          </h2>
          <p className="max-w-xl text-sm text-slate-500">Talk to Photon Educare about access for your institution or renewing a subscription.</p>
          <div className="flex flex-wrap justify-center gap-3 text-sm font-semibold">
            <a className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2" href={`mailto:${company.email}`}>
              <Mail className="size-4 shrink-0 text-brand-600" aria-hidden /> <span className="min-w-0 break-all">{company.email}</span>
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
