import { publicMetadata } from "@/lib/public-metadata";
import { brandName, company } from "@/lib/brand";

export const metadata = publicMetadata("/contact", "Contact us", "Get in touch with Photon Educare by email or phone.");

export default function ContactPage() {
  return (
    <section className="container-page max-w-3xl py-12 sm:py-16">
      <h1 className="text-4xl font-extrabold tracking-tight">Contact {brandName}</h1>
      <address className="mt-8 rounded-2xl border border-line bg-surface p-6 not-italic sm:p-8">
        <p className="font-bold">{company.legalName}</p>
        <dl className="mt-6 grid gap-6">
          <div>
            <dt className="text-sm font-semibold">Support email</dt>
            <dd><a className="break-words text-brand-700 underline dark:text-brand-300" href={`mailto:${company.email}`}>{company.email}</a></dd>
          </div>
          <div>
            <dt className="text-sm font-semibold">Mobile</dt>
            <dd><a className="text-brand-700 underline dark:text-brand-300" href={`tel:+91${company.mobile}`}>{company.mobile}</a></dd>
          </div>
        </dl>
      </address>
      <div className="mt-6 space-y-2 text-sm text-slate-600">
        <p>{company.addressPlaceholder}</p>
        <p>{company.socialPlaceholder}</p>
      </div>
    </section>
  );
}
