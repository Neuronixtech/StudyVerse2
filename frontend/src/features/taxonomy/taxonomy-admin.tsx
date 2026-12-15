"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Callout, PageHeader, Skeleton } from "@/components/ui/feedback";
import { Tabs } from "@/components/ui/tabs";
import { integratedIdentity, refreshIdentity, useIdentity, type Principal } from "@/lib/identity-client";
import { TAXONOMY_MANAGE } from "@/lib/taxonomy-client";
import { CataloguePanel } from "./catalogue-panel";
import { ProgrammesPanel } from "./programmes-panel";
import { SyllabiPanel } from "./syllabi-panel";
import { AccessContext, OwnerContext, useLostAccess } from "./taxonomy-shared";

type Section = "syllabi" | "programmes" | "catalogue";

/** Owner, or Staff whose effective permissions (as the server reports them) include taxonomy.manage. */
export function canManageTaxonomy(principal: Principal | null | undefined) {
  if (!principal?.administrative) return false;
  return principal.roles.includes("OWNER") || (principal.roles.includes("STAFF") && principal.permissions.includes(TAXONOMY_MANAGE));
}

/**
 * Academic taxonomy management. Everything shown comes from the API and every change
 * is confirmed by it; the server re-checks access on each request, so this screen's
 * own checks only decide what to offer.
 */
export function TaxonomyAdmin() {
  const { status, principal } = useIdentity();
  const [section, setSection] = useState<Section>("syllabi");
  const access = useLostAccess();

  if (!integratedIdentity)
    return (
      <div className="space-y-6">
        <PageHeader title="Academic taxonomy" />
        <Callout tone="info" title="Available with server sign-in">
          Academic taxonomy is stored by the StudyVerse API. This prototype build has no API connection, so nothing is shown
          or saved here.
        </Callout>
      </div>
    );
  if (status === "loading") return <Skeleton className="h-40 w-full" />;
  if (access.lost || !canManageTaxonomy(principal))
    return (
      <div className="space-y-6">
        <PageHeader title="Academic taxonomy" />
        <Callout
          tone="warning"
          title={access.lost ? "Your access changed" : "You don't have access to academic taxonomy"}
          action={
            access.lost ? (
              <Button type="button" variant="secondary" size="sm" onClick={() => void refreshIdentity().then(() => window.location.reload())}>
                Reload
              </Button>
            ) : undefined
          }
        >
          {access.lost
            ? "The server refused the last request. Your taxonomy permission may have been removed. Nothing more was changed."
            : "Ask the Owner to grant the “Maintain academic categories, syllabi and topic pools” permission."}
        </Callout>
      </div>
    );

  return (
    <AccessContext.Provider value={access.report}>
      <OwnerContext.Provider value={!!principal?.roles.includes("OWNER")}>
      <div className="space-y-6">
        <PageHeader
          title="Academic taxonomy"
          description="Exam categories, boards, levels and the syllabus editions that organise subjects, chapters and topics."
        />
        <Tabs<Section>
          label="Taxonomy sections"
          value={section}
          onChange={setSection}
          items={[
            { value: "syllabi", label: "Syllabi" },
            { value: "programmes", label: "Programmes" },
            { value: "catalogue", label: "Catalogue" },
          ]}
        />
        {section === "syllabi" && <SyllabiPanel />}
        {section === "programmes" && <ProgrammesPanel />}
        {section === "catalogue" && <CataloguePanel />}
      </div>
      </OwnerContext.Provider>
    </AccessContext.Provider>
  );
}
