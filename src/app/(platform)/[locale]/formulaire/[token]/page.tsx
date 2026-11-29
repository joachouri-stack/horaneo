import { getTranslations, setRequestLocale } from "next-intl/server";
import { FormFill } from "@/components/documents/FormFill";
import { ui } from "@/components/ui/styles";
import { withTenant } from "@/db/access";
import { resolveLocale } from "@/i18n/translator";
import { readFormLinkToken } from "@/lib/documents/form-link";
import { loadFormSession } from "@/modules/documents/forms";

export const dynamic = "force-dynamic";

/** Formulaire ou décharge à remplir par la cliente, depuis l'e-mail ou sur la tablette du salon. */
export default async function FormPage({ params }: PageProps<"/[locale]/formulaire/[token]">) {
  const { locale: rawLocale, token } = await params;
  const locale = resolveLocale(rawLocale);
  setRequestLocale(locale);
  const t = await getTranslations("formFill");
  const link = readFormLinkToken(token);
  const session = link
    ? await withTenant(link.tenantId, (tx) => loadFormSession(tx, link), undefined, link.businessId).catch(
        () => null,
      )
    : null;

  if (!session) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <h1 className="font-display text-2xl font-semibold text-night">{t("invalidTitle")}</h1>
        <p className="mt-3 text-ink-soft">{t("invalidText")}</p>
      </main>
    );
  }
  const { response } = session;
  const snapshot = response.snapshot;
  const date = session.startsAt
    ? new Intl.DateTimeFormat(locale, {
        dateStyle: "full",
        timeStyle: "short",
        timeZone: session.timezone,
      }).format(session.startsAt)
    : null;

  return (
    <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6 sm:py-12">
      <header className="space-y-2">
        <p className="text-sm font-medium uppercase tracking-[0.08em] text-ink-soft">{session.business}</p>
        <h1 className="break-words font-display text-[1.7rem] font-semibold leading-tight tracking-[-0.02em] text-night">
          {snapshot.title}
        </h1>
        <p className="text-ink-soft">
          {date
            ? t("helloAppointment", { name: session.firstName, date })
            : t("hello", { name: session.firstName })}
        </p>
      </header>
      {session.state === "completed" ? (
        <p role="status" className={ui.success}>
          {t("completed")}
        </p>
      ) : session.state === "closed" ? (
        <p className={ui.warning}>{t("closed")}</p>
      ) : (
        <FormFill
          token={token}
          intro={snapshot.intro}
          fields={snapshot.fields}
          requireSignature={snapshot.requireSignature}
          name={session.customerName}
        />
      )}
    </main>
  );
}
