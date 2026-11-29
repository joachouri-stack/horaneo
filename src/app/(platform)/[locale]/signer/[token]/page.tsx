import { getTranslations } from "next-intl/server";
import { setRequestLocale } from "next-intl/server";
import { PdfWorkspace } from "@/components/manager/documents/PdfWorkspace";
import { SignerPad } from "@/components/documents/SignerPad";
import { ui } from "@/components/ui/styles";
import { withTenant } from "@/db/access";
import { resolveLocale } from "@/i18n/translator";
import { documentFileUrl } from "@/lib/documents/link";
import { readSignerLinkToken } from "@/lib/documents/signer-link";
import { loadSigningSession, recordSignerView } from "@/modules/documents/signatures";

export const dynamic = "force-dynamic";

/**
 * Page de signature ouverte depuis l'e-mail (sans compte) : le document, puis
 * la signature ; une fois tout signé, la version signée à télécharger.
 */
export default async function SignerPage({ params }: PageProps<"/[locale]/signer/[token]">) {
  const { locale: rawLocale, token } = await params;
  const locale = resolveLocale(rawLocale);
  setRequestLocale(locale);
  const t = await getTranslations("signer");
  const link = readSignerLinkToken(token);
  const session = link
    ? await withTenant(
        link.tenantId,
        async (tx) => {
          const found = await loadSigningSession(tx, link);
          if (found && found.state === "ready") await recordSignerView(tx, found.signer.id);
          return found;
        },
        undefined,
        link.businessId,
      ).catch(() => null)
    : null;

  if (!link || !session) {
    return (
      <main className="mx-auto max-w-xl px-4 py-16">
        <h1 className="font-display text-2xl font-semibold text-night">{t("invalidTitle")}</h1>
        <p className="mt-3 text-ink-soft">{t("invalidText")}</p>
      </main>
    );
  }
  const { request, signer, context, state, signers } = session;
  const fileUrl = (versionId: string, disposition: "inline" | "attachment") =>
    documentFileUrl({
      tenantId: link.tenantId,
      businessId: link.businessId,
      versionId,
      disposition,
      userId: null,
    });
  const signedVersion = request.status === "completed" ? request.signedVersionId : null;

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8 sm:px-6">
      <header className="space-y-1">
        <p className="text-sm font-medium uppercase tracking-[0.08em] text-ink-soft">
          {context.businessName}
        </p>
        <h1 className="break-words font-display text-[1.7rem] font-semibold leading-tight tracking-[-0.02em] text-night">
          {context.title}
        </h1>
        <p className="text-ink-soft">{t("hello", { name: signer.name, business: context.businessName })}</p>
      </header>
      {request.message && state === "ready" && (
        <p className={`${ui.card} whitespace-pre-line text-night`}>« {request.message} »</p>
      )}
      {state === "signed" && (
        <p role="status" className={ui.success}>
          {signedVersion ? t("state.completed") : t("state.signed")}
        </p>
      )}
      {state === "declined" && <p className={ui.warning}>{t("state.declined")}</p>}
      {state === "closed" && <p className={ui.warning}>{t("state.closed")}</p>}
      {state === "waiting" && <p className={ui.warning}>{t("state.waiting")}</p>}
      {signedVersion && (
        <a href={fileUrl(signedVersion, "attachment")} className={`${ui.primaryButton} sm:w-auto`}>
          {t("downloadSigned")}
        </a>
      )}
      {state !== "closed" && state !== "declined" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
          <div className="min-w-0">
            <PdfWorkspace url={fileUrl(signedVersion ?? request.sourceVersionId, "inline")} />
          </div>
          <div className="min-w-0 space-y-4 lg:sticky lg:top-6">
            {state === "ready" && <SignerPad token={token} name={signer.name} />}
            {signers.length > 1 && (
              <section className={`${ui.card} space-y-2`} aria-labelledby="signers-title">
                <h2 id="signers-title" className="font-medium text-night">
                  {t("signersTitle")}
                </h2>
                <ul className="space-y-1 text-sm">
                  {signers.map((item) => (
                    <li key={item.id} className="flex justify-between gap-3">
                      <span className="text-night">{item.name}</span>
                      <span className="text-ink-soft">{t(`signerStatus.${item.status}`)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
