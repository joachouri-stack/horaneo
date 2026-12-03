import { and, eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, TextArea, TextField } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { StaffPhotoUpload } from "@/components/manager/StaffPhotoUpload";
import { assets } from "@/db/schema";
import type { LocalizedText } from "@/i18n/locales";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { storage } from "@/lib/storage";
import { ownerCardMember } from "@/modules/team/staff";
import { businessLogoAction, businessPhotoAction, businessTextsAction } from "../../actions";
import { TEXT_LIMITS } from "@/config/text-limits";

/** « Plus » → Mon profil : la photo de la gérante et sa présentation sur le site. */
export default async function ProfilePage({ params }: PageProps<"/[locale]/espace/[tenantId]/plus/profil">) {
  const page = await managerPage(params, "owner");
  const t = await getTranslations("manager.more");
  const photoId = page.business.profile?.photoAssetId ?? null;
  const [photo] = photoId
    ? await page.db((tx) =>
        tx
          .select({ storageKey: assets.storageKey })
          .from(assets)
          .where(
            and(eq(assets.tenantId, page.tenantId), eq(assets.id, photoId), eq(assets.status, "active")),
          ),
      )
    : [];
  // Son logo (modèle Atelier : rond à côté de son nom sur sa carte du site).
  const logoId = page.business.profile?.logoAssetId ?? null;
  const [logo] =
    page.tenant.templateKey === "atelier" && logoId
      ? await page.db((tx) =>
          tx
            .select({ storageKey: assets.storageKey })
            .from(assets)
            .where(
              and(eq(assets.tenantId, page.tenantId), eq(assets.id, logoId), eq(assets.status, "active")),
            ),
        )
      : [];
  const profileName = page.multiBusiness ? page.business.name : page.tenant.name;
  // Textes de sa page, dans la langue principale du site (là où ils sont modifiés).
  const profile = page.business.profile;
  const profileText = (value: LocalizedText | null | undefined) =>
    value?.[page.tenant.defaultLocale as keyof typeof value] ?? "";
  const withTexts = page.tenant.templateKey === "atelier" || page.multiBusiness;
  // Son métier et sa présentation : ceux de sa fiche Équipe d'abord (ce que le site affiche).
  const cardMember = withTexts
    ? await page.db((tx) => ownerCardMember(tx, page.tenantId, page.business))
    : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("profilePage.title")}
        </h1>
        <p className="mt-1 text-ink-soft">
          {/* Sans présentation sur le site (équipe) : la photo ne sert qu'ici, le sous-titre le dit. */}
          {t(withTexts ? "profilePage.subtitle" : "profilePage.subtitleSpace")}
        </p>
      </div>

      <section aria-labelledby="profile-photo" className={`${panel} flex items-center gap-4 !p-4 sm:!p-5`}>
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={storage().publicUrl(photo.storageKey)}
            alt=""
            className="size-20 shrink-0 rounded-full object-cover ring-1 ring-hairline"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex size-20 shrink-0 items-center justify-center rounded-full bg-accent-soft text-2xl font-semibold text-accent-strong"
          >
            {profileName.trim().charAt(0).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 space-y-1.5">
          <h2 id="profile-photo" className="font-medium text-night">
            {t("profile.title")}
          </h2>
          <p className="text-sm text-ink-soft">
            {t(page.tenant.templateKey === "atelier" ? "profile.hint" : "profile.hintTeam")}{" "}
            {page.tenant.templateKey !== "atelier" && (
              <Link href={`${page.base}/plus/equipe`} className="font-medium text-accent underline">
                {t("profile.teamLink")}
              </Link>
            )}
          </p>
          <StaffPhotoUpload
            tenantId={page.tenantId}
            staffId={page.business.id}
            hasPhoto={Boolean(photo)}
            action={businessPhotoAction}
          />
        </div>
      </section>

      {page.tenant.templateKey === "atelier" && (
        <section aria-labelledby="profile-logo" className={`${panel} flex items-center gap-4 !p-4 sm:!p-5`}>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={storage().publicUrl(logo.storageKey)}
              alt=""
              className="size-20 shrink-0 rounded-full bg-white object-contain p-1.5 ring-1 ring-hairline"
            />
          ) : (
            <span
              aria-hidden="true"
              className="flex size-20 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-hairline text-xs text-ink-soft"
            >
              {t("logo.none")}
            </span>
          )}
          <div className="min-w-0 space-y-1.5">
            <h2 id="profile-logo" className="font-medium text-night">
              {t("logo.title")}
            </h2>
            <p className="text-sm text-ink-soft">{t("logo.hint")}</p>
            <StaffPhotoUpload
              tenantId={page.tenantId}
              staffId={page.business.id}
              hasPhoto={Boolean(logo)}
              action={businessLogoAction}
              labels={{ add: t("logo.add"), change: t("logo.change"), remove: t("logo.remove") }}
            />
          </div>
        </section>
      )}

      {withTexts && (
        <section aria-labelledby="profile-texts" className={panel}>
          <h2 id="profile-texts" className="font-medium text-night">
            {t("texts.title")}
          </h2>
          <p className="mt-1 mb-4 text-sm text-ink-soft">{t("texts.hint")}</p>
          <ActionForm
            action={businessTextsAction}
            submitLabel={t("texts.save")}
            successMessage={t("texts.saved")}
            className="space-y-4"
          >
            <Hidden values={{ tenantId: page.tenantId }} />
            <TextField
              name="role"
              label={t("texts.role")}
              hint={t("texts.roleHint")}
              defaultValue={profileText(cardMember?.role) || profileText(profile?.role)}
            />
            <TextArea
              name="bio"
              label={t("texts.bio")}
              defaultValue={profileText(cardMember?.bio) || profileText(profile?.bio)}
              maxLength={TEXT_LIMITS.businessBio}
              rows={6}
            />
            <TextArea
              name="quote"
              label={t("texts.quote")}
              hint={t("texts.quoteHint")}
              defaultValue={profileText(profile?.quote)}
              maxLength={TEXT_LIMITS.businessQuote}
              rows={2}
            />
            <TextField
              name="availability"
              label={t("texts.availability")}
              hint={t("texts.availabilityHint")}
              defaultValue={profileText(profile?.availability)}
            />
          </ActionForm>
        </section>
      )}
    </div>
  );
}
