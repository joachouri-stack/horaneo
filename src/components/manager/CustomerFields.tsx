import { getLocale, getTranslations } from "next-intl/server";
import { CheckboxField, SelectField, TextArea, TextField } from "@/components/admin/fields";
import { birthMonthNames } from "@/modules/customers/birthday";
import { TEXT_LIMITS } from "@/config/text-limits";

type Customer = {
  civility?: "mr" | "mrs" | null;
  firstName: string;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  birthMonth: number | null;
  birthDay: number | null;
  emailConsent?: boolean;
  marketingOptOutAt?: Date | null;
};

/**
 * Champs d'une fiche cliente (création et modification).
 * `quick` : création rapide, prénom et téléphone d'abord, le reste replié sous « Plus d'infos ».
 * `withNotes={false}` : sans la note (fiche cliente, où elle se modifie dans son propre encadré).
 */
export async function CustomerFields({
  customer,
  quick,
  withNotes = true,
}: {
  customer?: Customer;
  quick?: boolean;
  withNotes?: boolean;
}) {
  const t = await getTranslations("manager.manual");
  const tCustomers = await getTranslations("manager.customers");
  const locale = await getLocale();
  // Jour et mois (jamais l'année) : une option vide pour « non renseigné ».
  const empty = { value: "", label: tCustomers("birthdayEmpty") };
  const days = [
    empty,
    ...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) })),
  ];
  const months = [
    empty,
    ...birthMonthNames(locale).map((item) => ({ value: String(item.month), label: item.name })),
  ];
  // Madame / Monsieur : deux boutons à toucher, rien de choisi = non précisé.
  const civility = (
    <fieldset className="sm:col-span-2">
      <legend className="mb-2 block font-semibold text-night">{tCustomers("civility.legend")}</legend>
      <input type="hidden" name="civilityShown" value="1" />
      <div className="grid grid-cols-3 gap-2">
        {(["mrs", "mr", ""] as const).map((value) => (
          <label
            key={value || "none"}
            className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-hairline bg-white px-3 text-center text-[0.95rem] font-medium text-night transition has-[:checked]:border-night has-[:checked]:bg-night has-[:checked]:text-white"
          >
            <input
              type="radio"
              name="civility"
              value={value}
              defaultChecked={(customer?.civility ?? "") === value}
              className="sr-only"
            />
            {tCustomers(`civility.${value || "none"}`)}
          </label>
        ))}
      </div>
    </fieldset>
  );
  const lastName = <TextField name="lastName" label={t("lastName")} defaultValue={customer?.lastName} />;
  const details = (
    <>
      <TextField
        name="email"
        type="email"
        inputMode="email"
        label={t("email")}
        defaultValue={customer?.email}
      />
      {/* Accord pour les offres : déclaré par l'établissement, inscrit à l'historique de la fiche. */}
      <div className="sm:col-span-2">
        <input type="hidden" name="marketingConsentShown" value="1" />
        <CheckboxField
          name="marketingConsent"
          label={tCustomers("offers.field")}
          // Nouveau client : offres proposées par défaut (décochable) ; fiche existante : son accord actuel.
          defaultChecked={customer ? Boolean(customer.emailConsent && !customer.marketingOptOutAt) : true}
        />
        <p className="text-sm text-ink/70">
          {tCustomers(customer ? "offers.fieldHintEdit" : "offers.fieldHint")}
        </p>
      </div>
      <fieldset className="sm:col-span-2">
        <legend className="mb-2 block font-semibold text-night">{tCustomers("birthday")}</legend>
        <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-4">
          <SelectField
            name="birthDay"
            label={tCustomers("birthdayDay")}
            options={days}
            defaultValue={customer?.birthDay ? String(customer.birthDay) : ""}
          />
          <SelectField
            name="birthMonth"
            label={tCustomers("birthdayMonth")}
            options={months}
            defaultValue={customer?.birthMonth ? String(customer.birthMonth) : ""}
          />
        </div>
        <p className="mt-1 text-sm text-ink/70">{tCustomers("birthdayHint")}</p>
      </fieldset>
      {withNotes && (
        <div className="sm:col-span-2">
          <TextArea
            name="notes"
            label={tCustomers("notes")}
            hint={tCustomers("notesHint")}
            defaultValue={customer?.notes}
            maxLength={TEXT_LIMITS.customerNotes}
            rows={3}
          />
        </div>
      )}
    </>
  );
  if (quick)
    return (
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {civility}
          <TextField name="firstName" label={t("firstName")} defaultValue={customer?.firstName} required />
          <TextField
            name="phone"
            type="tel"
            inputMode="tel"
            label={t("phone")}
            defaultValue={customer?.phone}
          />
        </div>
        <details className="group rounded-xl border border-hairline px-4">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium text-night [&::-webkit-details-marker]:hidden">
            {tCustomers("moreInfo")}
            <span aria-hidden="true" className="text-ink-soft transition group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="grid gap-4 pb-4 pt-1 sm:grid-cols-2">
            {lastName}
            {details}
          </div>
        </details>
      </div>
    );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {civility}
      <TextField name="firstName" label={t("firstName")} defaultValue={customer?.firstName} required />
      {lastName}
      <TextField name="phone" type="tel" inputMode="tel" label={t("phone")} defaultValue={customer?.phone} />
      {details}
    </div>
  );
}
