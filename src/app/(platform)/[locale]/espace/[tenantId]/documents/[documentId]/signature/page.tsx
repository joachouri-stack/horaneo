import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { SignatureRequestForm } from "@/components/manager/documents/SignatureRequestForm";
import { ui } from "@/components/ui/styles";
import { customers } from "@/db/schema";
import { Link } from "@/i18n/navigation";
import { BackLink } from "@/components/manager/BackLink";
import { documentFileUrl } from "@/lib/documents/link";
import { managerPage } from "@/lib/manager/page";
import { getDocument } from "@/modules/documents/documents";
import { pendingRequestOf } from "@/modules/documents/signatures";

/** « Faire signer » : envoi du document à une ou plusieurs personnes, par e-mail. */
export default async function RequestSignaturePage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/documents/[documentId]/signature">) {
  const page = await managerPage(params, "documents");
  const { documentId } = await params;
  if (!page.tenant.features.documents) notFound();
  const t = await getTranslations("manager.documents.signature");
  const data = await page.db(async (tx) => {
    const found = await getDocument(tx, page.tenantId, documentId);
    if (!found || found.document.deletedAt || !found.document.currentVersionId) return null;
    const pending = await pendingRequestOf(tx, page.tenantId, found.document.id);
    const [customer] = found.document.customerId
      ? await tx
          .select({
            id: customers.id,
            firstName: customers.firstName,
            lastName: customers.lastName,
            email: customers.email,
          })
          .from(customers)
          .where(and(eq(customers.id, found.document.customerId), eq(customers.tenantId, page.tenantId)))
      : [];
    return { found, pending, customer: customer ?? null };
  });
  if (!data) notFound();
  const { document } = data.found;
  const back = `${page.base}/documents/${document.id}`;
  const heading = (
    <div>
      <BackLink href={back}>{t("back")}</BackLink>
      <h1 className="break-words font-display text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] text-night">
        {t("title", { title: document.title })}
      </h1>
      <p className="mt-1 text-sm text-ink-soft">{t("subtitle")}</p>
    </div>
  );
  if (document.lockedAt || data.pending) {
    return (
      <div className="space-y-4">
        {heading}
        <p className={ui.warning}>{document.lockedAt ? t("locked") : t("alreadyPending")}</p>
        <Link href={back} className="font-medium text-accent underline">
          {t("back")}
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-6">
      {heading}
      <SignatureRequestForm
        tenantId={page.tenantId}
        documentId={document.id}
        url={documentFileUrl({
          tenantId: page.tenantId,
          businessId: document.businessId,
          versionId: document.currentVersionId!,
          disposition: "inline",
          userId: page.userId,
        })}
        customer={
          data.customer
            ? {
                id: data.customer.id,
                name: [data.customer.firstName, data.customer.lastName].filter(Boolean).join(" "),
                email: data.customer.email,
              }
            : null
        }
      />
    </div>
  );
}
