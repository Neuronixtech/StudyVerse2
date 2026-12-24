import { publicMetadata } from '@/lib/public-metadata'
import Link from 'next/link'
import { brandName, company } from '@/lib/brand'
import { institutionEdition } from '@/lib/edition'

export const metadata = publicMetadata(
  '/about',
  'About us',
  institutionEdition
    ? 'Photon Educare prepares schools and coaching institutes to set examination papers from a reviewed question bank. Meet its founder and director.'
    : 'Meet the founder and director of Photon Educare and learn about their approach to foundation learning.',
)

const pillars = [
  [
    'Curiosity-driven content',
    'A rigorous curriculum that encourages students to ask deeper questions.',
  ],
  [
    'Experiential learning',
    'Hands-on application helps students develop an intuition for what they study.',
  ],
  [
    'Technology-enabled teaching',
    'Interactive teaching makes complex concepts easier to understand.',
  ],
  [
    'STEM integration',
    'Connecting science, technology, engineering and medicine to real-world applications.',
  ],
  [
    'Empowered educators',
    'Continuous teacher training supports classroom learning.',
  ],
]

export default function AboutPage() {
  return (
    <article className="container-page max-w-4xl space-y-12 py-12 sm:py-16">
      <header>
        <h1 className="text-4xl font-extrabold tracking-tight">
          About {brandName}
        </h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-slate-600">
          {company.overview}
        </p>
        <p className="mt-3 text-sm text-slate-600">
          {brandName} has 10 years of experience in online classes.
        </p>
      </header>
      {institutionEdition && (
        <section>
          <h2 className="text-2xl font-bold">What institutions do here</h2>
          <p className="mt-3 max-w-2xl leading-relaxed">
            Faculty choose questions from the exam categories their institution
            licenses, arrange them in sections with their own marks, and review
            the finished paper under their institution&apos;s name. Questions
            are written, reviewed and published by Photon Educare against the
            syllabus of each examination.
          </p>
        </section>
      )}
      <div className="grid gap-6 sm:grid-cols-2">
        <section className="rounded-2xl border border-line bg-surface p-6">
          <h2 className="text-xl font-bold">Vision</h2>
          <p className="mt-3 leading-relaxed">
            To provide affordable quality education to all the students of
            globe, by equipping Scientific knowledge and skill, identify the
            potential and shape up them into great leader and good human beings.
          </p>
        </section>
        <section className="rounded-2xl border border-line bg-surface p-6">
          <h2 className="text-xl font-bold">Mission</h2>
          <p className="mt-3 leading-relaxed">
            To accelerate quality education in keeping mind with education is
            the foundation upon which person can build a successful life and
            prepare young minds for imbibing knowledge, skills, and courage to
            achieve goals in their life.{' '}
          </p>
        </section>
      </div>
      <section>
        <h2 className="text-2xl font-bold">Our core values</h2>
        <ul className="mt-4 flex flex-wrap gap-3">
          {[
            'Honesty',
            'Goal-oriented learning',
            'Critical thinking',
            'Commitment',
            'Scientific method',
          ].map((value) => (
            <li
              key={value}
              className="rounded-full border border-line px-4 py-2"
            >
              {value}
            </li>
          ))}
        </ul>
      </section>
      <section className="border-t border-line pt-8">
        <h2 className="text-2xl font-bold">From our founder</h2>
        <p className="mt-2 font-semibold">{company.founder}</p>
        <p className="text-sm text-slate-600">
          Founder, CEO &amp; Faculty · {company.legalName}
        </p>
        <blockquote className="my-6 border-l-4 border-brand-600 pl-5 text-lg leading-relaxed">
          In my 19+ years as an educator, one truth has stood out: success in
          competitive exams like NEET and JEE begins with unshakeable
          fundamentals in Classes 6 to 10. Photon Educare was founded to bridge
          the gap between school learning and higher academic excellence.
        </blockquote>
        <h3 className="text-lg font-bold">Five pillars of our approach</h3>
        <dl className="mt-4 divide-y divide-line">
          {pillars.map(([name, description]) => (
            <div
              key={name}
              className="grid gap-1 py-3 sm:grid-cols-[13rem_1fr]"
            >
              <dt className="font-semibold">{name}</dt>
              <dd className="text-slate-600">{description}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="border-t border-line pt-8">
        <h2 className="text-2xl font-bold">From our director</h2>
        <p className="mt-2 font-semibold">{company.director}</p>
        <p className="text-sm text-slate-600">Director · {company.legalName}</p>
        <h3 className="mt-5 text-lg font-bold">
          Nurturing Potential, Empowering Futures
        </h3>
        <blockquote className="mt-3 max-w-2xl leading-relaxed">
          At Photon Educare, our commitment goes beyond textbooks—we create a
          disciplined, inspiring ecosystem where young learners master NEET, JEE
          and foundation with confidence. By combining structured mentorship
          with seamless academic execution, we empower every student to achieve
          their highest potential.
        </blockquote>
      </section>
      <Link
        href="/contact"
        className="font-semibold text-brand-700 underline dark:text-brand-300"
      >
        Contact {brandName}
      </Link>
    </article>
  )
}
