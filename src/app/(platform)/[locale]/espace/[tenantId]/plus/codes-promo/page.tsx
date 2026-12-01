import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, SelectField, TextField, ToggleField } from "@/components/admin/fields";
import { ui } from "@/components/ui/styles";
import { centsToInput } from "@/lib/format";
import { managerPage } from "@/lib/manager/page";
import { localToUtc } from "@/modules/booking/time";
import { listPromoCodes } from "@/modules/promo/codes";
import { deletePromoCodeAction, savePromoCodeAction } from "../../actions";

type PromoRow = Awaited<ReturnType<typeof listPromoCodes>>[number];

/** Codes promo : création, modification, désactivation. */
export default async function PromoCodesPage({
  params,
}: PageProps<"/[locale]/espace/[tenantId]/plus/codes-promo">) {
  const page = await managerPage(params, "marketing");
  const [t, tCommon] = await Promise.all([getTranslations("manager.promo"), getTranslations("common")]);
  const available = Boolean(page.tenant.features.promoCodes);
  const codes = available ? await page.db((tx) => listPromoCodes(tx, page.tenantId)) : [];
  const dateLabel = (date: string) => page.fmt.short(localToUtc(date, "12:00", page.tenant.timezone));

  const fields = (code: PromoRow | null) => {
    const key = code?.id ?? "new";
    return (
      <>
        <Hidden values={{ tenantId: page.tenantId, id: code?.id }} />
        <TextField
          id={`code-${key}`}
          name="code"
          label={t("code")}
          hint={t("codeHint")}
          defaultValue={code?.code}
          required
        />
        <div className="grid grid-cols-2 gap-3">
          <SelectField
            id={`type-${key}`}
            name="discountType"
            label={t("discountType")}
            defaultValue={code?.discountType ?? "percent"}
            options={[
              { value: "percent", label: t("percent") },
              { value: "fixed", label: t("fixed") },
            ]}
          />
          <TextField
            id={`value-${key}`}
            name="discountValue"
            inputMode="decimal"
            label={t("discountValue")}
            defaultValue={
              code
                ? code.discountType === "percent"
                  ? String(code.discountValue)
                  : centsToInput(code.discountValue)
                : undefined
            }
            required
          />
        </div>
        <ToggleField name="isActive" label={t("isActive")} defaultChecked={code?.isActive ?? true} />
        <details className="group/opts rounded-xl bg-mist-50 px-4">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between font-medium text-night [&::-webkit-details-marker]:hidden">
            {tCommon("moreOptions")}
            <span aria-hidden="true" className="text-ink/50 transition group-open/opts:rotate-180">
              ▾
            </span>
          </summary>
          <div className="space-y-4 pb-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <TextField
                id={`from-${key}`}
                name="validFrom"
                type="date"
                label={t("validFrom")}
                defaultValue={code?.validFromDate}
              />
              <TextField
                id={`until-${key}`}
                name="validUntil"
                type="date"
                label={t("validUntil")}
                defaultValue={code?.validUntilDate}
              />
            </div>
            <TextField
              id={`max-${key}`}
              name="maxUses"
              type="number"
              inputMode="numeric"
              label={t("maxUses")}
              defaultValue={code?.maxUses ?? undefined}
            />
          </div>
        </details>
      </>
    );
  };

  const summary = (code: PromoRow) => {
    const value =
      code.discountType === "percent"
        ? `− ${code.discountValue} %`
        : `− ${page.fmt.money(code.discountValue)}`;
    const period =
      code.validFromDate && code.validUntilDate
        ? t("period", { from: dateLabel(code.validFromDate), until: dateLabel(code.validUntilDate) })
        : code.validFromDate
          ? t("from", { from: dateLabel(code.validFromDate) })
          : code.validUntilDate
            ? t("until", { until: dateLabel(code.validUntilDate) })
            : null;
    const uses =
      code.maxUses !== null
        ? t("usesOf", { count: code.usedCount, max: code.maxUses })
        : t("uses", { count: code.usedCount });
    return [value, period, uses, code.isActive ? null : t("inactive")].filter(Boolean).join(" · ");
  };

  return (
    <div className="space-y-6">
      <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
        {t("title")}
      </h1>
      {!available ? (
        <p className={ui.card}>{t("unavailable")}</p>
      ) : (
        <>
          <p className="text-ink/80">{t("intro")}</p>
          {/* Ajout : un bouton en haut, le formulaire s'ouvre au toucher. */}
          <details className="group">
            <summary
              className={`${ui.primaryButton} cursor-pointer list-none group-open:hidden lg:w-auto [&::-webkit-details-marker]:hidden`}
            >
              + {t("new")}
            </summary>
            <div className={ui.card}>
              <h2 className="text-lg font-semibold text-night">{t("new")}</h2>
              <ActionForm
                action={savePromoCodeAction}
                submitLabel={tCommon("save")}
                resetOnSuccess
                className="mt-4 space-y-4"
              >
                {fields(null)}
              </ActionForm>
            </div>
          </details>
          {codes.length === 0 ? (
            <p className="text-ink/70">{t("empty")}</p>
          ) : (
            <ul className="space-y-3">
              {codes.map((code) => (
                <li key={code.id}>
                  <details name="code" className={`${ui.card} group`}>
                    <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block text-lg font-semibold ${code.isActive ? "text-night" : "text-ink/70"}`}
                        >
                          {code.code}
                        </span>
                        <span className="block text-sm text-ink/70">{summary(code)}</span>
                      </span>
                      <span
                        aria-hidden="true"
                        className="shrink-0 text-ink/50 transition group-open:rotate-180"
                      >
                        ▾
                      </span>
                    </summary>
                    <ActionForm
                      action={savePromoCodeAction}
                      submitLabel={tCommon("save")}
                      className="mt-4 space-y-4"
                    >
                      {fields(code)}
                    </ActionForm>
                    <ActionForm
                      action={deletePromoCodeAction}
                      submitLabel={t("delete")}
                      variant="link"
                      confirm={t("deleteConfirm")}
                      className="mt-2"
                    >
                      <Hidden values={{ tenantId: page.tenantId, id: code.id }} />
                    </ActionForm>
                  </details>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
