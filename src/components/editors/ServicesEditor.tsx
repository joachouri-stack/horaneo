import { getTranslations } from "next-intl/server";
import { ui } from "@/components/ui/styles";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, SelectField, TextArea, TextField, ToggleField } from "@/components/admin/fields";
import { MoreOptions } from "@/components/admin/MoreOptions";
import { MoveButtons } from "@/components/admin/MoveButtons";
import { PackageFields } from "@/components/admin/PackageFields";
import { PACKAGE_LABELS, type PackageLabel } from "@/components/admin/package-labels";
import { ServiceFields } from "@/components/admin/ServiceFields";
import { pickLocalized, type LocalizedText } from "@/i18n/locales";
import type { ActionResult } from "@/lib/actions/result";
import { formatMoney } from "@/lib/format";
import { CATEGORY_ICONS } from "@/modules/catalog/icons";
import type { listCategories, listServices } from "@/modules/catalog/services";
import type { listPackageItems } from "@/modules/catalog/packages";
import { TEXT_LIMITS } from "@/config/text-limits";

type Action = (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;

/**
 * Catégories et prestations d'un établissement. Partagé entre l'espace admin
 * et l'espace gérante : chacun fournit ses propres actions (droits différents).
 */
export async function ServicesEditor({
  tenantId,
  businessId,
  locale,
  limit,
  categories,
  services,
  packageItems = [],
  logoOptions,
  actions,
  variant = "admin",
}: {
  tenantId: string;
  /** Entreprise modifiée (espace admin, site à plusieurs entreprises). */
  businessId?: string;
  locale: string;
  limit: number | null | undefined;
  categories: Awaited<ReturnType<typeof listCategories>>;
  services: Awaited<ReturnType<typeof listServices>>;
  /** Contenu des forfaits. */
  packageItems?: Awaited<ReturnType<typeof listPackageItems>>;
  /** Photos du site proposées comme logos d'une page formation (espace admin). */
  logoOptions?: { value: string; label: string; src: string }[];
  actions: {
    saveCategory: Action;
    deleteCategory: Action;
    saveService: Action;
    /** Création et modification d'un forfait. */
    savePackage?: Action;
    deleteService: Action;
    /** Envoi d'un logo depuis la catégorie (espace admin). */
    addCategoryLogo?: Action;
    /** Place d'une catégorie ou d'une prestation (« monter » ou « descendre »). */
    move?: Action;
    /** Copie d'une prestation (espace gérante). */
    duplicateService?: Action;
    /** Hausse ou baisse de plusieurs prix d'un coup (espace gérante). */
    bulkPrices?: Action;
  };
  /**
   * Même présentation simplifiée (prestations d'abord, catégories repliées) ; « admin » ajoute
   * les réglages de catégorie réservés à l'admin (icône, spécialité, menu, formation, logos).
   */
  variant?: "admin" | "manager";
}) {
  const [t, tCommon] = await Promise.all([
    getTranslations("admin.tenant.services"),
    getTranslations("common"),
  ]);
  const text = (value: LocalizedText | null) => pickLocalized(value, locale as "fr");
  const iconOptions = [
    { value: "", label: t("noIcon") },
    ...CATEGORY_ICONS.map((icon) => ({ value: icon, label: t(`icons.${icon}`) })),
  ];
  const categoryOptions = categories.map((category) => ({ value: category.id, label: text(category.name) }));
  // Prestations rangées par catégorie (dans l'ordre des catégories), puis celles sans catégorie.
  const groups = [
    ...categories.map((category) => ({
      key: category.id,
      title: text(category.name),
      items: services.filter((service) => service.categoryId === category.id),
    })),
    {
      key: "none",
      title: categories.length > 0 ? t("noCategory") : null,
      items: services.filter(
        (service) =>
          !service.categoryId || !categories.some((category) => category.id === service.categoryId),
      ),
    },
  ].filter((group) => group.items.length > 0);
  const admin = variant === "admin";
  const moveLabels = { up: t("moveUp"), down: t("moveDown") };
  const activeCount = services.filter((service) => service.isActive).length;
  // Forfaits : prestations comprises (dans l'ordre) et choix proposés (prestations simples).
  const includedIds = (packageId: string) =>
    packageItems.filter((item) => item.packageId === packageId).map((item) => item.serviceId);
  const includedNames = (packageId: string) =>
    includedIds(packageId)
      .map((id) => services.find((service) => service.id === id))
      .filter((service) => service !== undefined)
      .map((service) => text(service.name))
      .join(" + ");
  const packageChoices = services
    .filter((service) => !service.isPackage)
    .map((service) => ({
      id: service.id,
      name: text(service.name),
      group: categoryOptions.find((option) => option.value === service.categoryId)?.label ?? null,
      durationMinutes: service.durationMinutes,
      priceCents: service.priceCents,
    }));
  const currency = services[0]?.currency;
  // Textes du formulaire de forfait (composant du navigateur) : bruts, les marques sont remplacées là-bas.
  const PACKAGE_KEYS: Partial<Record<PackageLabel, string>> = {
    name: "package.name",
    namePlaceholder: "package.namePlaceholder",
    services: "package.services",
    servicesHint: "package.servicesHint",
    noneSelected: "package.noneSelected",
    total: "package.total",
    price: "package.price",
    priceHint: "package.priceHint",
    hours: "package.hours",
    hoursMinutes: "package.hoursMinutes",
  };
  const packageLabels = Object.fromEntries(
    PACKAGE_LABELS.map((key) => [key, t.raw((PACKAGE_KEYS[key] ?? key) as "name") as string]),
  ) as Record<PackageLabel, string>;
  const canPackage = Boolean(actions.savePackage && currency && packageChoices.length >= 2);
  return (
    <>
      <section className={`${ui.card} space-y-5`}>
        {admin && <h2 className="text-xl font-bold">{t("title")}</h2>}
        {limit !== null && limit !== undefined && (
          <p className="text-sm text-ink/70">{t("quota", { used: activeCount, limit })}</p>
        )}
        {/* Ajout : un bouton par type, le formulaire s'ouvre au toucher. */}
        <div className="flex flex-wrap gap-3">
          <details className="group open:basis-full">
            <summary
              className={`${ui.primaryButton} cursor-pointer list-none group-open:hidden lg:w-auto [&::-webkit-details-marker]:hidden`}
            >
              + {t("addService")}
            </summary>
            <div className="rounded-xl border border-accent-line p-4">
              <h2 className="mb-4 text-lg font-semibold text-night">{t("newService")}</h2>
              <ActionForm action={actions.saveService} submitLabel={tCommon("add")} resetOnSuccess>
                <Hidden values={{ tenantId, businessId }} />
                <ServiceFields idPrefix="new" categories={categoryOptions} simple />
              </ActionForm>
            </div>
          </details>
          {canPackage && actions.savePackage && currency && (
            <details className="group open:basis-full">
              <summary
                className={`${ui.secondaryButton} cursor-pointer list-none group-open:hidden lg:w-auto [&::-webkit-details-marker]:hidden`}
              >
                + {t("addPackage")}
              </summary>
              <div className="rounded-xl border border-accent-line p-4">
                <h2 className="mb-4 text-lg font-semibold text-night">{t("newPackage")}</h2>
                <ActionForm action={actions.savePackage} submitLabel={tCommon("add")} resetOnSuccess>
                  <Hidden values={{ tenantId, businessId }} />
                  <PackageFields
                    idPrefix="new-package"
                    choices={packageChoices}
                    categories={categoryOptions}
                    currency={currency}
                    locale={locale}
                    labels={packageLabels}
                  />
                </ActionForm>
              </div>
            </details>
          )}
        </div>
        {actions.bulkPrices && services.length > 1 && (
          <details className="group/bulk rounded-xl border border-navy/10 open:border-accent-line">
            <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-night">{t("bulk.title")}</span>
                <span className="block text-sm text-ink/70">{t("bulk.hint")}</span>
              </span>
              <span aria-hidden="true" className="shrink-0 text-ink/50 transition group-open/bulk:rotate-180">
                ▾
              </span>
            </summary>
            <div className="border-t border-navy/10 p-4">
              <ActionForm
                action={actions.bulkPrices}
                submitLabel={t("bulk.apply")}
                confirm={t("bulk.confirm")}
                successMessage={t("bulk.done")}
              >
                <Hidden values={{ tenantId, businessId }} />
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem]">
                  <SelectField
                    id="bulk-scope"
                    name="scope"
                    label={t("bulk.scope")}
                    defaultValue="all"
                    options={[
                      { value: "all", label: t("bulk.allServices") },
                      ...categoryOptions,
                      ...(groups.some((group) => group.key === "none" && group.title)
                        ? [{ value: "none", label: t("noCategory") }]
                        : []),
                    ]}
                  />
                  <SelectField
                    id="bulk-change"
                    name="change"
                    label={t("bulk.change")}
                    defaultValue="up:amount"
                    options={[
                      { value: "up:amount", label: t("bulk.upAmount") },
                      { value: "down:amount", label: t("bulk.downAmount") },
                      { value: "up:percent", label: t("bulk.upPercent") },
                      { value: "down:percent", label: t("bulk.downPercent") },
                    ]}
                  />
                  <TextField
                    id="bulk-value"
                    name="value"
                    label={t("bulk.value")}
                    inputMode="decimal"
                    placeholder="5"
                    required
                  />
                </div>
                <p className="text-sm text-ink/70">{t("bulk.rounding")}</p>
              </ActionForm>
            </div>
          </details>
        )}
        {services.length === 0 && <p className="text-ink/70">{t("empty")}</p>}
        {groups.map((group) => (
          <div key={group.key}>
            {group.title && (
              <h3 className="mb-2 text-sm font-semibold uppercase tracking-[0.06em] text-ink/70">
                {group.title}
              </h3>
            )}
            <ul className="space-y-2">
              {group.items.map((service, serviceIndex) => (
                <li key={service.id} className="flex items-start gap-2">
                  <details
                    name="prestation"
                    className="group min-w-0 flex-1 rounded-xl border border-navy/10 bg-white open:border-accent-line"
                  >
                    <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate font-semibold ${service.isActive ? "text-night" : "text-ink/50"}`}
                        >
                          {text(service.name)}
                        </span>
                        <span className="block text-sm text-ink/70">
                          {t("minutes", { count: service.durationMinutes })} ·{" "}
                          {formatMoney(service.priceCents, service.currency, locale)}
                          {service.processingMinutes > 0 &&
                            ` · ${t("poseBadge", { minutes: service.processingMinutes })}`}
                        </span>
                        {service.isPackage && (
                          <span className="mt-0.5 block text-sm text-ink/70">
                            {t("includes", { list: includedNames(service.id) })}
                          </span>
                        )}
                        {service.isPackage && (
                          <span className="mr-1.5 mt-1 inline-block rounded-full bg-accent-soft px-2 py-0.5 text-xs font-semibold text-accent-strong">
                            {t("packageBadge")}
                          </span>
                        )}
                        {(!service.isActive || !service.isOnlineBookable) && (
                          <span className="mt-1 inline-block rounded-full bg-navy/5 px-2 py-0.5 text-xs font-medium text-ink/70">
                            {!service.isActive ? t("hiddenBadge") : t("notOnlineBadge")}
                          </span>
                        )}
                      </span>
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-ink/50 transition group-open:rotate-180"
                      >
                        ▾
                      </span>
                    </summary>
                    <div className="space-y-4 border-t border-navy/10 p-4">
                      {service.isPackage ? (
                        actions.savePackage &&
                        currency && (
                          <ActionForm action={actions.savePackage} submitLabel={tCommon("save")}>
                            <Hidden values={{ tenantId, businessId, id: service.id }} />
                            <PackageFields
                              idPrefix={service.id}
                              choices={packageChoices}
                              categories={categoryOptions}
                              currency={currency}
                              locale={locale}
                              labels={packageLabels}
                              value={{
                                name: text(service.name),
                                description: text(service.description),
                                categoryId: service.categoryId,
                                serviceIds: includedIds(service.id),
                                priceCents: service.priceCents,
                                isActive: service.isActive,
                                isOnlineBookable: service.isOnlineBookable,
                              }}
                            />
                          </ActionForm>
                        )
                      ) : (
                        <ActionForm action={actions.saveService} submitLabel={tCommon("save")}>
                          <Hidden values={{ tenantId, businessId, id: service.id }} />
                          <ServiceFields
                            idPrefix={service.id}
                            categories={categoryOptions}
                            simple
                            service={{
                              ...service,
                              name: text(service.name),
                              description: text(service.description),
                            }}
                          />
                        </ActionForm>
                      )}
                      <div className="flex flex-wrap items-start gap-3">
                        {actions.duplicateService && (
                          <ActionForm
                            action={actions.duplicateService}
                            submitLabel={t("duplicate")}
                            variant="secondary"
                            className=""
                            successMessage={t("duplicated")}
                          >
                            <Hidden values={{ tenantId, businessId, id: service.id }} />
                          </ActionForm>
                        )}
                        <ActionForm
                          action={actions.deleteService}
                          submitLabel={t("deleteService")}
                          variant="danger"
                          className=""
                          confirm={tCommon("confirmDelete")}
                        >
                          <Hidden values={{ tenantId, businessId, id: service.id }} />
                        </ActionForm>
                      </div>
                    </div>
                  </details>
                  {actions.move && group.items.length > 1 && (
                    <MoveButtons
                      action={actions.move}
                      values={{ tenantId, businessId, id: service.id, kind: "service" }}
                      canUp={serviceIndex > 0}
                      canDown={serviceIndex < group.items.length - 1}
                      labels={moveLabels}
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      {/* Catégories : moins souvent modifiées, repliées en bas de page. */}
      <details className={`${ui.card} group`}>
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
          <span>
            <span className="block text-lg font-semibold text-night">{t("manageCategories")}</span>
            <span className="block text-sm text-ink/70">{t("categoriesHint")}</span>
          </span>
          <span aria-hidden="true" className="shrink-0 text-ink/50 transition group-open:rotate-180">
            ▾
          </span>
        </summary>
        <div className="mt-4 space-y-4">
          <ul className="space-y-2">
            {categories.map((category, categoryIndex) => (
              <li key={category.id} className="flex items-start gap-2">
                <details
                  name="categorie"
                  className="group/cat min-w-0 flex-1 rounded-xl border border-navy/10 open:border-accent-line"
                >
                  <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
                    <span className="min-w-0 flex-1 truncate font-semibold text-night">
                      {text(category.name)}
                    </span>
                    <span
                      aria-hidden="true"
                      className="shrink-0 text-ink/50 transition group-open/cat:rotate-180"
                    >
                      ▾
                    </span>
                  </summary>
                  <div className="space-y-4 border-t border-navy/10 p-4">
                    <ActionForm action={actions.saveCategory} submitLabel={tCommon("save")}>
                      <Hidden values={{ tenantId, businessId, id: category.id }} />
                      <TextField
                        id={`cat-${category.id}`}
                        name="name"
                        label={t("categoryName")}
                        defaultValue={text(category.name)}
                        required
                      />
                      <TextField
                        id={`cat-desc-${category.id}`}
                        name="description"
                        label={t("categoryDescription")}
                        defaultValue={text(category.description)}
                      />
                      {/* Réglages du site réservés à l'admin : repliés, mais envoyés avec le formulaire. */}
                      {admin && (
                        <MoreOptions>
                          <SelectField
                            id={`cat-icon-${category.id}`}
                            name="icon"
                            label={t("icon")}
                            defaultValue={category.icon ?? ""}
                            options={iconOptions}
                          />
                          <div className="divide-y divide-navy/10">
                            <ToggleField
                              name="isFeatured"
                              label={t("featured")}
                              defaultChecked={category.isFeatured}
                            />
                            <ToggleField name="inMenu" label={t("inMenu")} defaultChecked={category.inMenu} />
                            <ToggleField
                              name="isTraining"
                              label={t("isTraining")}
                              defaultChecked={category.isTraining}
                            />
                          </div>
                          {logoOptions && logoOptions.length > 0 && (
                            <fieldset>
                              <legend className="font-semibold text-night">{t("trainingLogos")}</legend>
                              <p className="text-sm text-ink/70">{t("trainingLogosHint")}</p>
                              <input type="hidden" name="logoAssetIdsShown" value="1" />
                              <div className="grid sm:grid-cols-2">
                                {logoOptions.map((option) => (
                                  <label
                                    key={option.value}
                                    className="flex min-h-14 cursor-pointer items-center gap-3 text-ink"
                                  >
                                    <input
                                      type="checkbox"
                                      name="logoAssetIds"
                                      value={option.value}
                                      defaultChecked={category.logoAssetIds.includes(option.value)}
                                      className="h-6 w-6 shrink-0 accent-navy"
                                    />
                                    {/* Vignette : on reconnaît le logo même sans description. */}
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    <img
                                      src={option.src}
                                      alt=""
                                      className="h-12 w-16 shrink-0 rounded border border-navy/10 bg-white object-contain"
                                    />
                                    <span>{option.label}</span>
                                  </label>
                                ))}
                              </div>
                            </fieldset>
                          )}
                          <TextArea
                            id={`cat-details-${category.id}`}
                            name="details"
                            label={t("categoryDetails")}
                            hint={t("categoryDetailsHint")}
                            rows={5}
                            maxLength={TEXT_LIMITS.categoryDetails}
                            defaultValue={text(category.details)}
                          />
                        </MoreOptions>
                      )}
                    </ActionForm>
                    {admin && actions.addCategoryLogo && category.isTraining && (
                      <ActionForm
                        action={actions.addCategoryLogo}
                        submitLabel={t("addLogo")}
                        variant="secondary"
                        resetOnSuccess
                        className="space-y-3 rounded-lg bg-navy/5 p-4"
                      >
                        <Hidden values={{ tenantId, businessId, id: category.id }} />
                        <div>
                          <label htmlFor={`logo-file-${category.id}`} className="font-semibold text-night">
                            {t("addLogoFile")}
                          </label>
                          <input
                            id={`logo-file-${category.id}`}
                            name="file"
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml,image/avif"
                            required
                            className={`mt-1 ${ui.fileInput}`}
                          />
                          <p className="mt-1 text-sm text-ink/70">{t("addLogoHint")}</p>
                        </div>
                        <TextField id={`logo-alt-${category.id}`} name="alt" label={t("addLogoName")} />
                      </ActionForm>
                    )}
                    <ActionForm
                      action={actions.deleteCategory}
                      submitLabel={t("deleteCategory")}
                      variant="danger"
                      className=""
                      confirm={tCommon("confirmDelete")}
                    >
                      <Hidden values={{ tenantId, businessId, id: category.id }} />
                    </ActionForm>
                  </div>
                </details>
                {actions.move && categories.length > 1 && (
                  <MoveButtons
                    action={actions.move}
                    values={{ tenantId, businessId, id: category.id, kind: "category" }}
                    canUp={categoryIndex > 0}
                    canDown={categoryIndex < categories.length - 1}
                    labels={moveLabels}
                  />
                )}
              </li>
            ))}
          </ul>
          <ActionForm
            action={actions.saveCategory}
            submitLabel={t("addCategory")}
            variant="secondary"
            resetOnSuccess
            className="space-y-3"
          >
            <Hidden values={{ tenantId, businessId }} />
            <TextField id="new-category-name" name="name" label={t("newCategory")} required />
          </ActionForm>
        </div>
      </details>
    </>
  );
}
