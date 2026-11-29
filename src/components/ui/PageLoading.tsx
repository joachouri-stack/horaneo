import { getTranslations } from "next-intl/server";

/**
 * Affiché dès le clic, pendant que la page suivante se prépare (fichiers loading.tsx) :
 * on voit tout de suite que le clic a été pris en compte, sans devoir insister.
 */
export async function PageLoading() {
  const t = await getTranslations("common");
  return (
    <div
      role="status"
      aria-live="polite"
      className="page-loading flex min-h-[40vh] items-center justify-center"
    >
      <span className="flex items-center gap-3 text-ink-soft">
        <span
          aria-hidden="true"
          className="size-5 animate-spin rounded-full border-2 border-current/20 border-t-current motion-reduce:animate-none"
        />
        {t("loading")}
      </span>
    </div>
  );
}
