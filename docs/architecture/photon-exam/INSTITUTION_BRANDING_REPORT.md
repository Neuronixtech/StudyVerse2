# Institution branding and logos

Papers now carry the institution's own name and, if it has one, its logo. The line "Powered by Photon Educare" is gone from new papers. The work was finished and approved on 26 December 2026. It is on the branch `feature/institution-branding`, which builds on Phase 6. It adds one migration, applied only to disposable databases, and one backend dependency.

[Generation rules](EXAM_GENERATION_SPEC.md#implemented-with-institution-branding) · [Database](DATABASE_DESIGN.md) · [Decisions ADR-64 to ADR-69](ARCHITECTURE_DECISIONS.md#institution-branding) · [Readiness for PDF documents](PHASE_7A_READINESS.md)

## 1. What people can do

| Who | Can do | Where |
|---|---|---|
| Owner | Change the name. Upload, replace and remove the logo. Preview both on a sample paper. | The institution's page in the admin console |
| Institution with an active subscription | See its branding. Upload, replace and remove its logo. Preview it. | **My institution** |
| Institution, expired or suspended | Nothing of this | – |
| Staff, other institutions, visitors | Nothing of this | – |

There is no new page, menu entry or permission.

**On papers.** The logo stands above the name in its own proportions. Drafts and copies always show the current branding. A finalized paper keeps the name and logo it was finalized with, in all its sets.

## 2. How it stays correct

- **Uploads.** PNG, JPEG and WebP up to 2 MB, from 32 to 6000 pixels a side and at most 20 megapixels. The content decides the type, not the file name. SVG, animated images and damaged files are refused.
- **What is stored.** The image is decoded and drawn again as a PNG of at most 1000 pixels a side. Metadata and anything hidden in the file are lost, transparency is kept, and small images are not enlarged.
- **Private files.** Logos are in the same private storage as question images. Only the Owner and the institution itself, with an active subscription, can load them.
- **Versions.** Each different logo is a new version that is never changed or deleted. An institution can add 20 a day.
- **Finalizing.** Name, exact logo version and footer are part of what the institution confirms. If any of them changed since the preview, finalizing is refused and the new version has to be read first. Changes and finalizations of one institution follow one another.
- **Missing or damaged logo.** The paper says so, and the server writes it to its log. Another logo never takes its place. A draft with such a logo cannot be finalized.
- **Papers from before.** Nothing stored was rewritten. Papers of Phases 6D and 6E keep their footer and have no logo.

## 3. API and database

| Change | Place |
|---|---|
| Migration `20261228000000_institution_branding` | Table `institution_logos`, columns `institutions.logo_id` and `paper_snapshots.logo_id`, and a stricter check of finalized papers. It only adds. |
| Owner, under `/api/v1/admin/institutions/:id` | `PUT name`, `POST logo`, `POST logo/remove`, `GET logos/:logoId` |
| Institution, under `/api/v1/institution/branding` | `GET`, `POST logo`, `POST logo/remove`, `GET logos/:logoId` |
| Papers | New field `logo`. `footer` is empty for new papers. Finalized papers are stored in version 3 of the format; versions 1 and 2 stay readable. |
| Refusals | `invalid_image` (400), `edit_conflict`, `logo_limit`, `logo_unavailable` and `stale_preview` (409) |

**The new dependency.** The API now uses `sharp` 0.35.5 to decode images. The frontend already contains the same version through Next.js. Without a decoder, JPEG and WebP files cannot be checked beyond their first bytes. It is limited to the three formats and adds about 46 MB to the API image. It includes the library `libvips` under the LGPL licence.

## 4. Verification

All checks passed in disposable environments. Only a browser test was simplified after the restore rehearsal. Every other check ran on the final code.

| Check | Result |
|---|---|
| Migration checksums, schema, formatting, lint and types | Passed |
| Backend unit tests | 373 passed, 11 of them new |
| Backend integration tests on PostgreSQL | 416 passed, 22 of them new |
| Frontend unit tests | 748 passed, 11 of them new |
| Frontend browser suite, Chromium | 231 passed |
| Full browser journeys, as in CI | 10 staff and institution, 2 learner passed |
| Branding journey in Firefox and WebKit | Passed |
| Local Compose stack | 11 browser tests passed, with restart |
| Forced migration failure on the Compose stack | Passed |
| Staging stack, local disposable copy | Passed: 12 browser tests, restart |
| Backup and restore into a fresh stack | Passed: 9 files, both logo versions among them. A deleted historical logo was reported. |

**Existing tests that changed.** Tests that expected the platform footer now expect none. One browser test of the syllabus editor now waits for a fresh request window, because the new journey runs before it. No limit or security check was relaxed.

### The seventeen required cases

| Case | Covered by |
|---|---|
| 1. Upload, replace, remove | API, form and browser tests |
| 2. Invalid, oversized, malformed and disguised files | Unit, API and browser tests |
| 3. Other institutions | API tests, and the restored stack |
| 4. Expired and suspended institutions | API tests |
| 5. Staff, with every permission | API tests |
| 6. Changes after finalization | API and browser tests |
| 7. Finalized papers without a logo | API tests |
| 8. Old papers keep their footer | API, form and upgrade tests |
| 9. New papers have no platform footer | API, form and browser tests |
| 10. Copies get the current branding | API and browser tests |
| 11. Change between preview and finalization | API and browser tests: logo, replacement, removal and name |
| 12. Changes and finalizations at the same moment | API tests, with real database locks |
| 13. Same branding in all sets | API test with sets A to D, browser test with A and B |
| 14. Missing and damaged historical logos | API and form tests, and the restored stack |
| 15. Backup and restore | Rehearsal: a finalized paper, its logo and the logo that replaced it |
| 16. Fresh installation and upgrade | Migration tests from the Phase 6 tables, a forced failure, and fresh stacks |
| 17. Layouts and regressions | Browser tests on phone, tablet and desktop |

**Broken on purpose.** 31 safeguards were removed one at a time in a scratch copy. At first the tests missed five. Four were gaps, closed with new tests. The fifth is redundant: the Owner is checked twice before a logo is sent, and either check is enough.

**Appearance.** 16 views were checked at 1280 pixels in light and 390 pixels in dark. Nothing scrolled sideways. The automated WCAG A and AA scan found one fault: the sample paper could not be scrolled with the keyboard. It is fixed and has a test.

**Not tested.** Screen readers, physical phones and real printing.

The persistent database, the root `.env` file, the stack on port 8080, staging and production were not touched.

## 5. Before deployment

1. **Approve the migration** for each persistent environment and take a backup first. The Phase 6 migrations have to be applied before it.
2. **Deploy the backend, the frontend and the database image together.** The database image holds the backup check, which now covers logos.
3. **Know the limits of going back.** Phase 6E code runs on the new database but shows no logos, and papers it finalizes get the old footer for good. See the [deployment guide](../../deployment/COOLIFY_STAGING_DEPLOYMENT.md#18-rollback-limitations).

## 6. Limits

- **Institutions cannot change their name.** They are told to contact Photon Educare.
- **Every logo version is kept**, also those no paper uses.
- **A white logo is invisible on paper.** The preview shows this; nothing warns about it.
- **Uploading the same image again** repairs a lost file only while the image library is unchanged. After an update of the library, the same image can become a new version. Restoring the backup always works.
- **Colours** are stored for screens (sRGB). Special print colours are not kept.

## 7. Manual acceptance checklist

Use test accounts and an environment that may be changed.

**Institution**
- [ ] Upload a real logo as PNG, then as JPEG and as WebP. Each looks right and is not stretched.
- [ ] Upload a logo with a transparent background. The paper shows white behind it.
- [ ] Try an SVG, a PDF renamed to `.png` and a photo above 2 MB. Each is refused with a clear reason.
- [ ] Open **Preview on a paper** in light and dark theme, on a computer and a phone. The paper stays white and has no platform line.
- [ ] Do the same with the keyboard only: upload, preview, scroll, close, remove.

**Papers**
- [ ] Open a draft. It shows the current name and logo.
- [ ] Keep a preview open while the Owner replaces the logo, then finalize. It is refused, and the latest version is offered.
- [ ] Finalize a paper with several sets, then replace and remove the logo. Every set still shows the first logo.
- [ ] Duplicate that paper. The copy shows the current branding.
- [ ] Open a paper that was finalized before this release. It still has its footer and no logo.

**Owner and access**
- [ ] Change the name of an institution. New papers show it, finalized ones do not.
- [ ] Let a subscription end. The institution can no longer see its branding or open its papers.
- [ ] Sign in as Staff. The institution pages are not available.

**Operation**
- [ ] After the first scheduled backup, run `studyverse-verify-media`. It counts the logos and reports none missing.
- [ ] Print the preview of a paper with a logo from the browser. The logo is sharp.
