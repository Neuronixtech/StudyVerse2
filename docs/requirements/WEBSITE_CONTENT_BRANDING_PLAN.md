# Photon Educare website content and branding plan

## 1. Decision and scope

The public identity is **Photon Educare**. The supplied leadership signatures give the company name as **Photon Educare Private Limited**. Phase 1 applies the supplied artwork to the existing frontend, its browser icons and brand metadata. Section 10 records the client’s decisions of 2 December 2026. Section 10 also records the subsequent clarification on Class 6 delivery, boards, terminology and fees.

The starting point was a clean `feature/website-content-branding` at `03ac28f0dd285175111b81f398ea88c576fa5298`, also the live tip of `develop`. The key product decision is whether annual, batch-based foundation programs can be purchased through a platform that currently sells one all-access subscription. Approve that relationship before linking “Buy now” to any transaction.

### Approved implementation on 2 December 2026

The homepage now introduces the four learning benefits and links to the leadership page. Public navigation and the footer include About and Contact. The About page contains the company overview, vision, mission, core values, founder’s five pillars and leadership statements. The Contact page publishes the confirmed support email and mobile. The address and social profiles use temporary plain text. The email opens a mail client and the mobile link uses India’s +91 dialing prefix.

Company details and repeated copy live in `frontend/src/lib/brand.ts`. Home, About and Contact have page-specific canonical and Open Graph URLs at `https://photoneducare.com`. The sitemap lists those three pages. The signup and login panel uses an attributed founder statement. The homepage no longer presents prototype testimonials, ratings or participation figures as company claims. It identifies the sample course catalog and subscription plans as demos. The annual program fee table and enrollment destinations are pending. Section 10 distinguishes the confirmed details from the remaining questions.

## 2. What the client supplied

The source is `website content 2026.docx`. Word records three pages. The document body contains prose and one three-column comparison table. Inspection of the document parts and relationships found no embedded media, external links, headers, footers or additional attachments. “Footer & About Section” is a heading in the body. The separate logo files supply the tagline.

| Source section | Content and attribution |
| --- | --- |
| Main banner or homepage | “Why Study with Photon Educare?” and “Find out why students love Photon Educare”. Four benefits are Personalized Learning Environment, Flexible Scheduling Options, Systematic Guidance from Top Educators, and Regular Performance Assessment. The second line introduces benefits. It supplies no student testimony. |
| Footer & About | Online coaching for NEET, JEE, foundation and other entrance examinations, with personalized online classes, lectures, study materials and test series. The stated purpose is to help students achieve their academic goals. |
| Vision | Affordable quality education for students worldwide, scientific knowledge and skills, identifying potential, and developing leaders and good human beings. Worldwide access is an aspiration in the vision. |
| Mission | Quality education as the foundation for a successful life, helping young minds gain knowledge, skills and courage to achieve their goals. |
| Our core values | Honesty, Goal-Oriented, Critical Thinking, Commitment, Scientific Method. Preserve the five entries and their order for review. |
| Founder message | Dr. Veeresh Kalkori, M.Sc., Ph.D. (VTU), Founder, CEO & Faculty. He describes **19+ years as an educator**, links NEET and JEE preparation to fundamentals in Classes 6 to 10, and explains why he founded Photon Educare. His closing invitation is to build strong foundations for future innovators. |
| Five pillars in the founder message | Curiosity-Driven Content (rigorous inquiry), Experiential Learning (hands-on application), Tech-Enabled Pedagogy (interactive teaching), STEM Integration (the client explicitly lists Science, Technology, Engineering and **Medicine**), and Empowered Educators (continuous teacher training). Retain the client-approved expansion. |
| Director message | “Nurturing Potential, Empowering Futures”. Asharani V Kalkori, Director, describes a disciplined learning environment, structured mentorship and academic delivery for NEET, JEE and foundation. No degree is given for the Director. |
| Courses section | “Academic Programs” introduces engineering, medical and other competitive entrance examination preparation through structured pedagogy, practice and mentorship. One detailed offering is supplied, “CLASS 6 Foundation Class Room Program”. The surrounding lines call it live classes, claim “10 years of excellence in online classes”, and list “Phyics Chemistry Mahematics Biology”. |
| Call to action | “Buy now” appears beside the Class 6 offering. “About the course” introduces the batch comparison. No purchase URL, enquiry channel or admissions process accompanies it. |
| Artwork | The lockup reads “CONCEIVE+BELIEVE=ACHIEVE”. The Director's message heading is distinct from the logo tagline. |

### Class 6 comparison transcribed from the table

| Feature | Gold Batch | Platinum Batch |
| --- | --- | --- |
| Regular sessions per week | 5 | 5 |
| Mode of class | Recorded classes of Board + foundation syllabus | Live classes, recorded classes and personalized mentor classes |
| Study material | Study material kit including books and test series | Same kit |
| Personalised mentoring | NA | Included |
| Assignments DPPs | Included | Included |
| On Demand PTM | 1 | 4 |
| Online test series | Monthly | Weekly |
| Student progress report | Monthly | Weekly |
| Fee | ₹12,500 per annum | ₹25,000 per annum |

The separate note reads “Add fees increment of Rs.500 for each class”. The client later confirmed a ₹500 increase per successive grade and supplied Class 7 and Class 8 examples. See §10 for amounts and outstanding batch applicability. “19+ years” is a personal experience claim and “10 years” describes online classes. Neither supplies an incorporation date, success rate, student count or exam result.

### Editorial revisions reviewed on 2 December 2026

| Source wording | Proposed revision | Reason or question |
| --- | --- | --- |
| “We help you to achieve your academic dream goals.” | “We help you work towards your academic goals.” | Simplifies the sentence. |
| “To provide affordable quality education to all the students of globe…” | “Our vision is to make quality education affordable for students worldwide, develop their scientific knowledge and skills, and help them grow into leaders and good human beings.” | Client requested the original Vision statement verbatim. |
| “To accelerate quality education in keeping mind with education is the foundation…” | “We believe education is the foundation for a successful life. Our mission is to help young people gain the knowledge, skills and courage to achieve their goals.” | Client requested the original Mission statement verbatim. |
| “Photon Educares live classes” / “Class Room” / “persolised” | “Photon Educare’s live classes” / “classroom” / “personalised” | Use the confirmed online delivery wording for Class 6. |
| “Phyics Chemistry Mahematics Biology” | “Physics, Chemistry, Mathematics and Biology” | Corrects spelling and adds separators. |
| “On Demand PTM” / “Assignments DPPs” | Daily Practice Problems (DPPs) / Parent–Teacher Meeting (PTM) | The client supplied both meanings. The period for the PTM allowance remains open. |

## 3. Official logo and delivery

| Supplied file | Inspection | Use |
| --- | --- | --- |
| PNG | 3000 × 2400 px, 5:4, 300 dpi, sRGB RGBA, genuinely transparent outside the artwork | Web master. `frontend/public/brand/photon-educare.png` is a byte-for-byte copy. |
| JPG | 3000 × 2400 px, 5:4, 300 dpi, opaque CMYK with ISO Coated v2 profile and a white field | Retain the client original for comparison and print. The RGB export is more predictable on the web. |
| Curve PDF | Single-page PDF 1.7, 720 × 576 pt (10 × 8 in), 5:4, CorelDRAW export | Print master. A PDF page has physical dimensions and no single intrinsic raster dpi. |

Dominant opaque samples from the web master are red **#DD1443**, blue **#06A1DD**, yellow **#FECA07**, orange **#EF7F1A** and near-white **#FEFEFE**. These are measured export values. Request the formal color specification before applying them to other UI. The supplied JPG previews differently because it uses a print profile.

The reusable logo uses intrinsic dimensions and `object-contain`, with a white backing for the transparent artwork on dark surfaces. Navigation pairs the full lockup with legible brand text where space permits. A signed-in narrow header keeps the accessible link name when its adjacent text is visually hidden. The existing square optical slots in exam, player and mobile admin headers fit the entire rectangle. The fine lettering, trademark and tagline become difficult to read at small sizes.

The replacement root `favicon.ico` contains 16, 32, 48 and 64 px frames. The 180 px Apple touch icon uses the same complete artwork, proportionally fitted onto white. Next.js emits the icon links through its App Router filename conventions. There was no manifest or PWA icon series in this branch. The client confirmed symbol-only use. A separate small-format master and its clear-space guidance are still to be supplied. No independently redrawn symbol has been introduced.

## 4. Existing frontend audit

Paths below are relative to `frontend/src/` unless otherwise specified. The appendix lists the original literal brand references by file and line.

| Surface | Existing content and design | Disposition |
| --- | --- | --- |
| Shared identity | `components/brand.tsx` drew a teal graduation cap and a split Study/Verse wordmark. The old root ICO contained three frames. | Replaced centrally. The homepage, responsive header, dark footer, learner authentication layout, 404, admin shell, lesson player and exam inherit the new art. The standalone integrated admin login and invitation forms now include the logo. |
| Navigation and dashboard | `components/layout/site-header.tsx` shares navigation across screen sizes. Links include Home, Courses, Tests and Bookstore, plus subscription/account controls. Learner dashboard uses the site layout. Admin has a separate desktop sidebar and mobile header. | Keep destinations, session-based behavior, account controls, keyboard focus and skip link. Preserve limited room for cart and account controls on signed-in phones. |
| Home | `app/(site)/page.tsx` and `features/home/home-client.tsx` contain an engineering-exam hero, synthetic exam preview, benefits, course and test showcases, testimonials, a statistics band, subscription plans, FAQs and a final CTA. | Review by section. Hero figures include 25,000+ aspirants, 120+ lessons, 40+ tests and 4.8/5. Another band claims 500+ hours, 45+ tests, 30+ chapters and 5,00,000+ questions. Aditi R., Harsh V. and Pooja K. are placeholder endorsements. None are client evidence. |
| Courses and tests | `features/courses/`, `features/tests/`, `lib/mock/{courses,tests}.ts` and dynamic page titles use seeded courses, faculty, lessons, exam tags, results and filters. Course art is generated by `components/course-visuals.tsx`. Some lesson URLs use videos.example.com. | Never relabel the seeded faculty as client employees. No NEET syllabus, Class 7–10 catalog, lesson media or separate live-class delivery has been supplied. |
| Commerce | `features/subscribe/`, `features/bookstore/`, `features/admin/` and `lib/mock/{seed,bookstore}.ts` contain demo payees, UPI handles, bank accounts, publishers, prices, shipping events, refund terms and support settings. `components/bookstore/book-visuals.tsx` simulates covers and inside pages. | Keep payment and fulfillment fixtures intact. Annual class fees and a study-material kit neither authorize a payment recipient nor identify a purchasable bookstore SKU. |
| Authentication and private areas | Learner login/signup/recovery/verification share a layout with prototype copy, mock Aditi testimonial and exam claims. Admin login has integrated and prototype variants. Dashboard, result and admin screens contain operational copy and demo identities. | Verify logo and navigation in both modes. Reconcile residual StudyVerse wording and the unconditional “authentication is simulated” footer in a later copy pass with mode-aware messaging. |
| Footer and contact | `components/layout/site-footer.tsx` shows support@studyverse.example, +91 20 4000 1234 and Pune, Maharashtra. Home FAQ and mock settings repeat contact details. | Use the confirmed support email and mobile in the planned global copy update. Section 10 lists the temporary address and social fields. |
| Metadata and assets | Root metadata and the admin title template named StudyVerse. Dynamic course/book/test titles can surface mock data. Existing `frontend/public/{file,globe,next,vercel,window}.svg` are starter/utility assets. No app manifest, sitemap or robots file was found. | Updated brand-bearing metadata. Preserve utility assets, including `file.svg` used by infrastructure verification. No branded loading component required replacement. |
| Design and tests | `app/globals.css` defines the teal palette, light/dark surfaces, contrast-adjusted colors and focus styles. Plus Jakarta Sans and Geist Mono are already used. Vitest, Playwright navigation, responsive, contrast, accessibility, learner and admin suites cover these surfaces. | Retain established tokens and typography. Distinguish verified identity from localStorage prototype state. |

## 5. Page-by-page content mapping

Each row is a proposed editorial change. Priority reflects order after approval. “Inputs” lists assets or missing information. “Depends on” identifies the approval or product decision required.

| Source | Target | Current content | Proposed content | Approach | Inputs | Priority | Depends on | Acceptance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Banner, lines 1–3 | Home Hero | “Crack your engineering entrance…” | “Why Study with Photon Educare?” and the supplied introductory line | Reuse Hero and existing heading/search | Approved final headline | High | Audience scope | One H1, clear program discovery, demo action still works |
| Banner, lines 4–7 | Home FeatureBand / WhySection | Structured courses, access plans and self-paced practice | Four supplied benefits in source order | Reuse benefit items and existing icons | Confirm “Top Educators” wording | High | Editorial sign-off | All four readable on mobile with no additional performance claims |
| Footer & About | Global footer and proposed About introduction | Engineering-only all-access description | Short extract from the coaching overview in footer, full approved paragraph on About | Reuse footer, add About later | Final short copy, contacts | High | Exam coverage | NEET, JEE and foundation named accurately, footer links reach their targets |
| Vision, Mission, Core Values | Proposed About | No dedicated page | Two distinct statements and the five values | Add semantic sections within one About page | Approved edits | Medium | Client editorial review | All values and both statements identifiable with headings |
| Founder message, signature and five pillars | Proposed About leadership section | Placeholder faculty/cards in catalog | Attributed founder message, 19+ years, Classes 6–10 and the five named pillars | Add one leadership section with readable paragraphs | Optional licensed portrait and credit | Medium | Credentials, experience and STEM wording confirmed | Exact speaker and credentials, no inferred company age |
| Director message and signature | Proposed About leadership section | No equivalent | “Nurturing Potential, Empowering Futures” and the signed message | Reuse leadership section | Optional approved portrait | Medium | Name/title approval | Message remains attributed to Asharani V Kalkori |
| Academic Programs introduction | Home course showcase and /courses | Popular JEE/MHT-CET mock lessons and seeded catalog | Academic Programs heading and supplied engineering/medical entrance overview | Reuse heading/catalog introduction, keep catalog mechanics | Approved list of available programs | High | Catalog ownership | Marketing entries resolve to real offerings or approved information pages |
| Class 6 title, four subjects, online experience | Proposed program detail, linked from /courses | Lesson-based course detail with mock faculty | Approved Class 6 name, subjects and delivery description | Dedicated static program detail if batches cannot fit existing course model | Foundation syllabus, recorded-session schedule and client-approved 10-year wording | High | Confirm what can be advertised | No implied courses for unprovided grades, explicit mode per batch |
| About the course table | Proposed Class 6 program detail | No batch comparison | Gold/Platinum table as transcribed in §2 | Accessible comparison table, accessible stacked alternative if needed | Period covered by the PTM counts | High | Confirm table cells | Every feature/fee clearly associated with its batch at 320 px and at zoom |
| “Buy now”, annual fees and ₹500 note | Program CTA, /subscribe decision | 30/90/365-day all-access mock plans priced ₹499/₹1,299/₹3,999 | Approved annual fees only in the correct offering, CTA to a verified destination | Keep transactional plans separate pending decision | Destination, taxes, kit delivery, grade schedule, terms | High | Commercial and entitlement sign-off | No extrapolated fee, incorrect checkout or misleading purchase button |
| Artwork tagline | Shared brand, prospective social card | Graduation cap and generic icon | Supplied full-color lockup and exact tagline as artwork | Reuse Logo/LogoMark | Small-size variant, optional social master | High | Final variant approval | Artwork proportional, name available to assistive technology |
| DOCX gaps and subsequent client contact details (§10) | Footer, FAQ, proposed Contact, testimonials, stats, auth side panel | Demo contact data, endorsements, rating, counts and policies | Remove/suppress unsupported public claims in an approved copy phase. Use the confirmed email and mobile | Reuse footer and FAQ. Plan Contact around email and mobile | Contact details, releases, policies and URLs | High | Client approvals | No fictional contact, result, policy, external link or endorsement presented as official |
| No book, test or account content supplied | /books, /tests, /dashboard, /admin, /login and account routes | Product workflows and prototype content | Shared brand treatment only in this phase | Reuse shell and route-specific branding | Separate product catalog and policy inputs if requested | Low | Product ownership | Workflow behavior, fixture identities and stored sessions preserved |

## 6. Proposed sitemap

Keep `/`, `/courses`, `/courses/[slug]`, `/tests`, `/tests/[testId]`, `/subscribe`, `/books`, `/books/catalog` and `/books/[slug]` at their current addresses. Add **/about** for the overview, purpose, values and leadership after editorial approval. A candidate **/programs/class-6-foundation** can house the batch table if existing course detail cannot express a program without changing entitlements. Link from the course catalog and homepage. Confirm one canonical program URL before publishing.

The proposed **/contact** page can use the confirmed support email and mobile. Keep signup, login, recovery, verification, invitations, dashboard, administration, cart, checkout, payment, result, exam and player URLs in their existing functional locations. There is no source justification for new class-specific pages for Grades 7–10 or standalone testimonial, achievement or faculty directories.

## 7. UI, UX and accessibility

- Keep search, demo and navigation discoverable. Lead with the approved educational offer, follow with the four benefits, then programs and a relevant next action. Move long leadership messages to About to keep the homepage scannable.
- Retain the existing heading scale, container widths and teal controls. Use the logo's white backing on dark surfaces. On tight headers prioritize account, menu and cart targets. Verify desktop at the inline-navigation breakpoint and signed-in mobile at 320–390 px.
- Use a caption, column headers and row headers for the fee comparison. Keep units and frequencies inside their cells. At narrow widths or 200% zoom, preserve the batch/feature association and a visible focus indicator for any scrollable region.
- Supply descriptive alt text for informative photos once approved. Decorative duplicates use empty alt text when adjacent text supplies the same label. Check screen-reader landmark order, keyboard focus, drawer dismissal, reduced motion and both themes. Manual assistive-technology review complements the existing contrast and axe checks.

## 8. SEO plan

The home title is now “Photon Educare”. Public page titles use the existing page name followed by the brand. The admin template keeps its admin qualifier. The subscription description identifies the page without implying that the client has approved the prototype’s all-access offer. After approval, a candidate homepage title is “Photon Educare | NEET, JEE and Foundation Programs”. A candidate description is “Explore Photon Educare’s NEET, JEE and foundation coaching, study materials and test series.” Use the published catalog to check every term before release. About and program pages should have one descriptive H1 and unique titles and summaries.

Use the confirmed production domain `photoneducare.com` for the planned HTTPS canonical, Open Graph and sitemap URLs. Commission a wide social-sharing card using the approved logo with clear space. Preview its safe area and text alternatives at common crops. Include only approved, public, indexable pages in the sitemap. Exclude private account/admin pages, token flows, checkout, personalised results and draft content from indexing. Robots directives do not enforce access control. Consider Organization structured data with verified name, URL and logo first. Add Course data only for actual published offerings and offer details after fee approval. Omit unverified addresses, ratings, alumni figures and social profiles.

## 9. Static content ownership

The Phase 1 display name lives in `lib/brand.ts`; the shared component owns the logo path and styling. In Phase 2, place approved company details, contact channels, tagline transcription and SEO defaults in a typed frontend static module alongside that file. Have the shared layouts consume it. Keep home/About editorial sections and program comparison rows in separate content modules when approved. Use absent optional fields to omit unknown contacts and social links. Keep stable route destinations separate from translated or edited navigation labels.

Mock catalogs, backend contracts, WebAuthn settings, environment variables, storage keys, cookies, package names, Docker service names and payment identifiers have separate owners. Do not feed marketing prices into access control or checkout. The current change needs no CMS, API, new library or database migration.

## 10. Client decisions and outstanding information

The client responded on 2 December 2026. The contact details below come from that response.

| Question | Status | Decision or outstanding detail |
| --- | --- | --- |
| 1. Brand identity | Confirmed | Public name **Photon Educare**, legal name **Photon Educare Private Limited**, supplied tagline and artwork, and use of a symbol-only export for small icons. The supplied full logo remains the available master pending a separate export. |
| 2. Foundation delivery and syllabus | Partially answered | Class 6 offers online live classes and recorded classes. Each live session lasts one hour. The named boards are Karnataka State Board and CBSE. The meaning of five weekly sessions for the recorded-only Gold batch, the separate foundation syllabus and the period covered by the Gold and Platinum PTM allowances remain open. |
| 3. Fees and enrollment | Partially answered | Fees increase by ₹500 per successive grade. The client quoted ₹13,000 for Class 7 and ₹13,500 for Class 8. These examples follow the Class 6 Gold fee of ₹12,500 per annum. The reply did not name the batch or specify the Platinum progression. Tax and kit details, eligibility, subscription relationship and enrollment destination remain open. |
| 4. Available programs | Deferred | Await the live NEET, JEE and foundation catalog and confirmation of any MHT-CET offering. |
| 5. Leadership and editorial content | Approved | Founder credentials, Director’s signature, the 19+ years of educator experience, 10 years of online classes, five pillars and spelling/localisation edits. The client approved using leadership photos or testimonials. Actual media, testimonial text, credits and rights-holder details are still outstanding. |
| 6. Contact and production details | Partially supplied | Use the domain, email and mobile below. The client requested temporary placeholders for address/service area and social URLs. A separate enquiry destination and legal, privacy and refund wording remain open. |

| Field | Value for content planning |
| --- | --- |
| Production domain | `photoneducare.com` |
| Support email | `support@photoneducare.com` |
| Telephone / mobile | `9731567830` |
| Address / service area | **Address / service area to be confirmed** (temporary display text) |
| Official social URLs | `https://example.invalid/photon-educare` (dummy URL for layout previews only). Render “Social links coming soon” as plain text until official profiles are supplied. |

## 11. Implementation roadmap

| Phase and objective | Files and changes | Depends on | Risk | Acceptance | Required tests |
| --- | --- | --- | --- | --- | --- |
| 1. Brand recognition | `components/brand.tsx`, `lib/brand.ts`, root icons/metadata, affected auth/player layouts and shared footer | Original artwork and correct Git baseline | Fine details vanish at tab size; header crowding | Full lockup, named home links, proportional icons, usable controls | Lint, typecheck, Vitest, build, browser and visual review |
| 2. Consistent global copy | Header/footer, static company module, auth/footer residual copy, shared support references | Approved contacts, naming and route targets | Demo details mistaken for live contacts | One owner per value, no invented details, working desktop/mobile navigation | Link and drawer E2E, both themes, accessible link names |
| 3. Accurate homepage | `app/(site)/page.tsx`, `features/home/`; replace benefits and program intro, retire unauthorised stats/quotes | Editorial approval, available program list | Unavailable programs or unsubstantiated claims | One H1, all four benefits, truthful primary CTA | Home navigation, search, demo, accessibility and responsive tests |
| 4. Detailed programs and company information | Proposed About, conditional Contact and Class 6 detail; reuse layout/table primitives | Approved biographies, program details, purchase/contact destinations | Pricing conflated with entitlements or kits with books | Every table cell source-traceable, private workflows intact | Route/status, keyboard table use, narrow viewport and link checks |
| 5. Discoverability and accessibility | App metadata, proposed OG image, sitemap, robots and structured data | Verified canonical domain, assets and public catalog | Mock or private pages indexed | Correct canonical and preview, no unsupported schema fields | Inspect rendered head, sitemap URLs, structured data, zoom and keyboard |
| 6. Release verification | Frontend test suites, integrated identity tests, client visual and editorial sign-off | Prior approvals and stable test environment | Logo approval mistaken for commercial approval | Sign-off for each page, price, asset and destination | Full frontend gates, supported browsers, real-device checks and client UAT |

## 12. Acceptance criteria

The Phase 1 diff contains the supplied logo, its icon renditions, shared rendering/brand metadata, directly affected views and this plan. The original PNG must compare byte-for-byte with the supplied file. At narrow sizes, artwork preserves its proportions and the home link remains named. Next must advertise loadable favicon and Apple icons. Shared theme tokens, identity logic, infrastructure, commerce state and database files are outside this diff.

Content publication requires a client-approved trace from each public claim, image and price to its source, verified destinations and a clear separation between annual programs and all-access entitlements. Do not publish unsupported arithmetic, contact details or outcomes.

## 13. Testing strategy

Use the repository Node version and frontend lockfile. Run frontend lint, type generation/TypeScript, Vitest, the Next production build and Chromium E2E. The existing E2E suite covers navigation, signup/login, learner and admin controls, exam/player, checkout, responsiveness and accessibility in prototype mode. Exercise the separate gateway identity journeys on a disposable database for real registration, email verification and Owner passkey sign-in. Compare before/after Chromium captures of desktop, tablet, narrow mobile, dark footer, learner login and admin login. Inspect generated icon links and responses. Preserve screenshots under ignored `frontend/reports/branding-review/` for local review.

### Phase 1 verification record

| Gate | Observed result |
| --- | --- |
| Frontend ESLint, TypeScript and Next production build | Passed. Prototype browser checks exercised the production build. The integrated frontend image also built successfully. |
| Vitest | 488 passed across 28 files. |
| Chromium E2E | 230 passed with retries disabled, including the existing 320 px visitor and signed-in reflow checks. The first run found 7 px of overflow on the Owner header. Giving the compact logo its own width fixed it. |
| Integrated gateway Chromium | 3 passed against an isolated tmpfs database: learner registration, email verification and sign-in; Owner passkey enrollment and subsequent sign-in; cross-origin write rejection and login behavior during API outage. |
| Browser and visual checks | Matched before/after captures at 1440, 1280, 768, 390 and 375 px, with light and dark surfaces. Both signed-in 320 px headers also had zero page overflow. Chromium fetched and decoded the logo. Both generated icon URLs returned HTTP 200 with the expected file signatures. |

Local evidence is in the ignored screenshots directory above. Screen-reader testing, physical Apple home-screen appearance and client acceptance of small-size artwork remain open. The final subscription metadata wording received a separate rendered-page check.

### Approved content verification record

| Check | Result |
| --- | --- |
| ESLint, TypeScript and production build | All passed. |
| Frontend Vitest | 490 passed (previously 488). Added active-link checks for About and Contact, and expanded desktop and mobile navigation expectations. |
| Chromium E2E | 231 passed (previously 230), with retries disabled. The suite now checks the leadership-to-contact journey, contact destinations and canonical URL. The route audit covers 58 page routes and the 320 px reflow audit includes both new pages. |
| Visual review | Home, About and Contact fit 1440, 1024 and 375 px viewports. The 375 px captures use dark mode. Each page exposed a single H1 and the expected production canonical and Open Graph URLs. Screenshots are in `frontend/reports/content-review/`. |
| Gateway integration | 3 passed (previously 3) against the integrated frontend image. Verified registration, email verification, learner sign-in, Owner passkey enrollment and repeat sign-in, cross-origin request rejection and outage handling. The isolated Compose project used a tmpfs PostgreSQL data directory and was torn down. |
| Accessibility | axe WCAG 2.0/2.1 A and AA checks reported zero violations on About and Contact in both light and dark themes. |

## 14. Risks and decisions

The provisional favicon deliberately preserves the wordmark and tagline at sizes where neither is legible. Delivery of the confirmed compact mark remains outstanding. The separate catalog, subscription and bookstore screens still contain prototype offers, prices, sample reviews and payment details. An approved live catalog and purchasing policy are required before presenting these flows as commercial offerings. Supply official address and social details before replacing their placeholders. Verify brief content and design on physical devices, including the Apple home-screen icon, before release.

## Audit appendix — reference index at the baseline

Line numbers refer to commit `03ac28f`. This index covers case-insensitive literal StudyVerse and study-verse references, including fixtures and internal identifiers. The split JSX wordmark and inline graduation-cap drawing were in `src/components/brand.tsx`; its placements are listed in §4.

| File under frontend/ | Lines | Treatment |
| --- | --- | --- |
| `e2e/accessibility/contrast.spec.ts` | 223, 225 | Test fixture or expectation. Preserve identifiers and payment test data. |
| `e2e/bookstore/checkout.spec.ts` | 77 | Test fixture or expectation. Preserve identifiers and payment test data. |
| `e2e/learner/access.spec.ts` | 154, 156 | Test fixture or expectation. Preserve identifiers and payment test data. |
| `e2e/support/fixtures.ts` | 7 | Test fixture or expectation. Preserve identifiers and payment test data. |
| `next.config.ts` | 3, 5, 9, 11, 15 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `package-lock.json` | 2, 8 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `package.json` | 2 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `playwright.config.ts` | 56 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/(auth)/forgot-password/page.tsx` | 9 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/(auth)/layout.tsx` | 17 | Brand signature, metadata or accessible home label updated in Phase 1. |
| `src/app/(auth)/login/page.tsx` | 12 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/(auth)/reset-password/page.tsx` | 12 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/(auth)/signup/page.tsx` | 12 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/(site)/dashboard/profile/page.tsx` | 8 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/(site)/page.tsx` | 422, 530, 533, 558, 571 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/app/(site)/subscribe/page.tsx` | 8 | Brand signature, metadata or accessible home label updated in Phase 1. |
| `src/app/admin/(console)/layout.tsx` | 5 | Brand signature, metadata or accessible home label updated in Phase 1. |
| `src/app/admin/(console)/profile/page.tsx` | 8 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/admin/(console)/staff/page.tsx` | 8 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/admin/login/page.tsx` | 11 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/globals.css` | 7 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/app/layout.tsx` | 19, 20 | Brand signature, metadata or accessible home label updated in Phase 1. |
| `src/components/layout/prototype-toolbar.tsx` | 25 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/components/layout/site-footer.tsx` | 45, 72 | Brand signature updated; demo contact and marketing copy pending. |
| `src/components/theme/theme-provider.tsx` | 5 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/features/admin/admin-login.tsx` | 47, 75 | Prototype UI and fixtures. Verify addresses, identifiers, publishers and payment details individually. |
| `src/features/admin/admin-settings.tsx` | 179, 208 | Prototype UI and fixtures. Verify addresses, identifiers, publishers and payment details individually. |
| `src/features/admin/admin-shell.tsx` | 143, 148 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/admin/admin-subscriptions.tsx` | 170 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/admin/bookstore-ops.tsx` | 248 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/admin/bookstore-orders.tsx` | 597, 599, 653, 717 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/auth/auth-forms.tsx` | 102, 241 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/bookstore/cart-checkout.test.tsx` | 190 | Test fixture or expectation. Preserve identifiers and payment test data. |
| `src/features/bookstore/my-orders.tsx` | 209, 222 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/bookstore/payment.tsx` | 138 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/bookstore/storefront.test.tsx` | 57, 59 | Test fixture or expectation. Preserve identifiers and payment test data. |
| `src/features/bookstore/storefront.tsx` | 87, 154 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/dashboard/dashboard-pages.tsx` | 282, 659 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/player/lesson-player.tsx` | 88 | Brand signature, metadata or accessible home label updated in Phase 1. |
| `src/features/results/answer-review.tsx` | 63 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/results/result-view.tsx` | 250 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/subscribe/subscribe-view.tsx` | 193 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/features/tests/test-detail.tsx` | 176 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/lib/bookstore-store.ts` | 311, 476 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/lib/identity-client.ts` | 5, 45, 51, 78, 115 | Mixed. Review the visible service-error message later; preserve request header, channel, synthetic origin and feature flag. |
| `src/lib/mock/bookstore.ts` | 26, 27, 29, 95, 100, 110, 115, 130, 145, 155, 165, 170, 347, 350 | Prototype UI and fixtures. Verify addresses, identifiers, publishers and payment details individually. |
| `src/lib/mock/courses.ts` | 383 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/lib/mock/seed.ts` | 138, 139, 140, 296, 297, 299, 309 | Prototype UI and fixtures. Verify addresses, identifiers, publishers and payment details individually. |
| `src/lib/mock/tests.ts` | 182 | Reader-facing or seeded content. Requires a later editorial or catalog decision. |
| `src/lib/store.test.ts` | 53 | Test fixture or expectation. Preserve identifiers and payment test data. |
| `src/lib/store.ts` | 31 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |
| `src/lib/types.ts` | 2 | Configuration, comments, state or identity feature flag. Keep engineering identifiers stable. |

Additional mock claims appear in the hero preview (12,000+), the 4.8 average across 6,500+ course ratings, feature illustrations, simulated learner progress and demo question/exam cards. Current payment terms, seeded addresses, textbook authors, ISBNs and prices are fixture data. The five starter SVGs are outside the new brand system. Outside the frontend, WebAuthn’s displayed relying-party name and transaction email subject also use StudyVerse; any future change belongs to an identity/email review and must preserve the RP ID and existing credentials.
