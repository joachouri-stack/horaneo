import { canAccess } from "@/modules/team/access";
import { FeatureLocked } from "@/components/manager/FeatureLocked";
import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { DocumentScanner } from "@/components/manager/documents/DocumentScanner";
import { DOCUMENT_CATEGORY_KEYWORDS, DOCUMENT_DEFAULT_CATEGORIES } from "@/config/documents";
import { customers } from "@/db/schema";
import { managerPage } from "@/lib/manager/page";
import { foldText } from "@/lib/documents/suggest";
import { ensureDefaultCategories, listCategories } from "@/modules/documents/categories";

const UUID = /^[0-9a-f-]{36}$/i;

/** Scanner un document avec l'appareil photo (téléphone ou tablette). */
export default async function DocumentScannerPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/documents/scanner">) {
  const page = await managerPage(params, "documents");
  // Rubrique hors du pack : ce qu'elle apporte et le pack qui la comprend.
  if (!page.tenant.features.documents)
    return (
      <FeatureLocked
        area="documents"
        feature="documents"
        page={{ ...page, canSeePlans: canAccess(page.space, "owner") }}
      />
    );
  const t = await getTranslations("manager.documents");
  const raw = (await searchParams).cliente;
  const customerId = typeof raw === "string" && UUID.test(raw) ? raw : null;
  const defaults = DOCUMENT_DEFAULT_CATEGORIES.map((key) => ({ key, name: t(`defaultCategories.${key}`) }));
  const { categories, customer } = await page.db(async (tx) => {
    await ensureDefaultCategories(
      tx,
      page.tenantId,
      defaults.map((item) => item.name),
    );
    const [found] = customerId
      ? await tx
          .select({ id: customers.id, firstName: customers.firstName, lastName: customers.lastName })
          .from(customers)
          .where(and(eq(customers.id, customerId), eq(customers.tenantId, page.tenantId)))
      : [];
    return { categories: await listCategories(tx, page.tenantId), customer: found ?? null };
  });
  // Mots repérés pour proposer une catégorie : ceux de la catégorie de départ du même nom.
  const withKeywords = categories.map((category) => {
    const match = defaults.find((item) => foldText(item.name) === foldText(category.name));
    return {
      id: category.id,
      name: category.name,
      keywords: match ? DOCUMENT_CATEGORY_KEYWORDS[match.key] : [],
    };
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("scan.pageTitle")}
        </h1>
        <p className="mt-1 text-ink-soft">{t("scan.subtitle")}</p>
      </div>
      <DocumentScanner
        tenantId={page.tenantId}
        categories={withKeywords}
        customer={
          customer
            ? { id: customer.id, label: [customer.firstName, customer.lastName].filter(Boolean).join(" ") }
            : null
        }
      />
    </div>
  );
}
