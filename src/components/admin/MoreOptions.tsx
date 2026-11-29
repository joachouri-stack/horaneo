import { getTranslations } from "next-intl/server";

/**
 * Réglages rarement modifiés, repliés sous « Plus d'options ». Repliés, les champs restent
 * dans le formulaire : ils sont envoyés et enregistrés tels quels.
 */
export async function MoreOptions({ label, children }: { label?: string; children: React.ReactNode }) {
  const t = await getTranslations("common");
  return (
    <details className="group/opts rounded-xl bg-mist-50 px-4">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-medium text-night [&::-webkit-details-marker]:hidden">
        {label ?? t("moreOptions")}
        <span aria-hidden="true" className="shrink-0 text-ink/50 transition group-open/opts:rotate-180">
          ▾
        </span>
      </summary>
      <div className="space-y-4 pb-4">{children}</div>
    </details>
  );
}
