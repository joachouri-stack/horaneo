import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, Section } from "@/components/admin/fields";
import { ui } from "@/components/ui/styles";
import { pickLocalized } from "@/i18n/locales";
import type { ActionResult } from "@/lib/actions/result";
import { formatDate } from "@/lib/format";
import { storage } from "@/lib/storage";
import type { listActiveAssets } from "@/modules/media/assets";

type Action = (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;
type Assets = Awaited<ReturnType<typeof listActiveAssets>>;
type Kind = "gallery" | "cover" | "staff" | "service" | "other";

/** Photos d'un établissement : liste, retrait, restauration (formulaire d'envoi fourni par l'espace). */
export async function PhotosEditor({
  tenantId,
  locale,
  contentLocale,
  limit,
  active,
  retired,
  photoAction,
  uploader,
  headingLevel,
  reorder = false,
}: {
  tenantId: string;
  locale: string;
  contentLocale: string;
  limit: number | null | undefined;
  active: Assets;
  retired: Assets;
  photoAction: Action;
  uploader: React.ReactNode;
  /** Niveau du titre principal : 1 quand l'éditeur forme toute la page (espace gérante). */
  headingLevel?: 1 | 2;
  /** Boutons « Monter » / « Descendre » (l'action accepte les opérations « up » et « down »). */
  reorder?: boolean;
}) {
  const t = await getTranslations("admin.tenant.photos");
  const photos = active.filter((asset) => asset.kind !== "logo");
  const store = storage();
  return (
    <>
      <Section
        title={t("title")}
        level={headingLevel}
        aside={
          limit !== null && limit !== undefined ? (
            <span className="text-sm text-ink/70">{t("quota", { used: photos.length, limit })}</span>
          ) : null
        }
      >
        {/* Ajout : un bouton en haut, le formulaire d'envoi s'ouvre au toucher. */}
        <details className="group mb-5">
          <summary
            className={`${ui.primaryButton} cursor-pointer list-none group-open:hidden sm:w-auto [&::-webkit-details-marker]:hidden`}
          >
            + {t("upload")}
          </summary>
          <div className="rounded-xl border border-accent-line p-4">
            <h3 className="mb-1 text-lg font-semibold text-night">{t("upload")}</h3>
            <p className="mb-4 text-sm text-ink/70">{t("uploadHint")}</p>
            {uploader}
          </div>
        </details>
        {photos.length === 0 && <p className="text-ink/70">{t("empty")}</p>}
        <ul className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {photos.map((photo) => {
            // Ordre parmi les photos du même emplacement (ex. la galerie).
            const sameKind = photos.filter((item) => item.kind === photo.kind);
            const position = sameKind.findIndex((item) => item.id === photo.id);
            return (
              <li key={photo.id} className="space-y-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={store.publicUrl(photo.storageKey)}
                  alt={pickLocalized(photo.alt, contentLocale as "fr")}
                  width={photo.width ?? undefined}
                  height={photo.height ?? undefined}
                  loading="lazy"
                  className="aspect-square w-full rounded-lg object-cover"
                />
                <p className="text-[0.8125rem] text-ink/70">{t(`kinds.${photo.kind as Kind}`)}</p>
                {reorder && sameKind.length > 1 && (
                  <div className="flex flex-wrap gap-x-4">
                    {position > 0 && (
                      <ActionForm action={photoAction} submitLabel={`← ${t("moveUp")}`} variant="link">
                        <Hidden values={{ tenantId, id: photo.id, operation: "up" }} />
                      </ActionForm>
                    )}
                    {position < sameKind.length - 1 && (
                      <ActionForm action={photoAction} submitLabel={`${t("moveDown")} →`} variant="link">
                        <Hidden values={{ tenantId, id: photo.id, operation: "down" }} />
                      </ActionForm>
                    )}
                  </div>
                )}
                <ActionForm action={photoAction} submitLabel={t("remove")} variant="danger" className="">
                  <Hidden values={{ tenantId, id: photo.id, operation: "retire" }} />
                </ActionForm>
              </li>
            );
          })}
        </ul>
      </Section>
      {retired.length > 0 && (
        <Section title={t("restore")}>
          <ul className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {retired.map((photo) => (
              <li key={photo.id} className="space-y-2 opacity-80">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={store.publicUrl(photo.storageKey)}
                  alt=""
                  loading="lazy"
                  className="aspect-square w-full rounded-lg object-cover grayscale"
                />
                <p className="text-[0.8125rem] text-ink/70">
                  {t("trashItem", { date: formatDate(photo.purgeAfter, locale) })}
                </p>
                <ActionForm action={photoAction} submitLabel={t("restore")} variant="link" className="">
                  <Hidden values={{ tenantId, id: photo.id, operation: "restore" }} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </Section>
      )}
    </>
  );
}
