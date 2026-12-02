import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { BookingFlow } from "@/components/booking/BookingFlow";
import { PageTitle } from "@/components/site/blocks";
import { withTenant } from "@/db/access";
import { smsAvailable } from "@/modules/messages/sms-usage";
import { isDemoTenant } from "@/modules/site/demo";
import { pickLocalized } from "@/i18n/locales";
import { paymentGateway } from "@/lib/payments/stripe";
import { SiteImage } from "@/components/site/SiteImage";
import { customerSession } from "@/lib/site/customer-session";
import { getSite } from "@/lib/site/load";
import { contactForBooking } from "@/modules/customer-space/space";
import { isOnlineQuotaReached, loadBookingContext, onlineStaff } from "@/modules/booking/availability";
import { onlinePaymentReady } from "@/modules/payments/deposits";
import { formatPhone } from "@/modules/phone";
import { hasUsableGiftCards } from "@/modules/giftcards/giftcards";
import { hasActivePromoCodes } from "@/modules/promo/codes";
import { InstallAppBanner } from "@/components/site/InstallAppBanner";
import { APP_PATHS, SITE_PATHS } from "@/modules/site/paths";
import { DATE_PATTERN } from "@/modules/booking/time";

export async function generateMetadata({
  params,
}: PageProps<"/sites/[tenantId]/reserver">): Promise<Metadata> {
  const site = await getSite((await params).tenantId);
  const tSeo = await getTranslations({ locale: site.locale, namespace: "site.seo" });
  const t = await getTranslations({ locale: site.locale, namespace: "booking" });
  return {
    title: t("title"),
    description: tSeo("booking", { name: site.tenant.name }),
    alternates: { canonical: SITE_PATHS.booking },
    robots: { index: false },
  };
}

/**
 * Réservation en ligne. Si elle n'est pas possible (quota Basic atteint, aucune
 * prestation ou aucun membre), le téléphone est proposé, sans message d'erreur.
 */
export default async function BookingPage({ params, searchParams }: PageProps<"/sites/[tenantId]/reserver">) {
  const { tenantId } = await params;
  const site = await getSite(tenantId);
  const t = await getTranslations("booking");
  const tSite = await getTranslations("site");
  const query = await searchParams;

  // Site à plusieurs entreprises : la cliente choisit d'abord avec qui elle réserve
  // (ou l'entreprise découle de la prestation choisie sur le site).
  // Seules les entreprises qui prennent des rendez-vous en ligne sont proposées.
  const open = site.businesses.filter((item) => item.bookingEnabled);
  if (open.length === 0) redirect(SITE_PATHS.home);
  const requestedService = site.services.find((service) => service.id === query.prestation);
  const business =
    open.length === 1
      ? open[0]
      : open.find((item) => item.id === (requestedService ? requestedService.businessId : query.avec));
  const multi = open.length > 1;
  if (!business) {
    // Nombre d'étapes affiché : « Avec qui ? », puis le parcours (avec l'acompte si l'une le demande).
    const contexts = await Promise.all(
      open.map((item) =>
        withTenant(tenantId, (tx) => loadBookingContext(tx, tenantId), undefined, item.id).catch(() => null),
      ),
    );
    const anyDeposit = contexts.some(
      (context) =>
        context?.settings.depositEnabled &&
        context.settings.depositScope === "all" &&
        onlinePaymentReady(context.business, context.features, paymentGateway()),
    );
    const total = anyDeposit ? 5 : 4;
    return (
      <main id="contenu" className="mx-auto max-w-3xl px-4 py-10">
        <h1 className="sr-only">{t("title")}</h1>
        <p className="text-sm text-site-muted">
          {t("stepOf", { current: 1, total, label: t("business.stepLabel") })}
        </p>
        <ol className="mt-6 flex gap-2" aria-hidden="true">
          {Array.from({ length: total }, (_, i) => (
            <li
              key={i}
              className={`h-1.5 flex-1 rounded-full ${i === 0 ? "bg-site-button" : "bg-site-border"}`}
            />
          ))}
        </ol>
        <form action={SITE_PATHS.booking} className="mt-6 space-y-4">
          <fieldset className="space-y-3">
            <legend className="mb-4 font-site-display text-3xl font-semibold text-site-heading">
              {t("business.title")}
            </legend>
            {/* Aucune présélection : la cliente choisit elle-même avec qui elle réserve. */}
            {open.map((item) => {
              const team = site.staff.filter((member) => member.businessId === item.id);
              const detail =
                item.role ||
                team
                  .map((member) => member.name)
                  .filter((name) => name !== item.name)
                  .join(", ");
              const photo = item.photo ?? team.find((member) => member.photo)?.photo;
              return (
                <label
                  key={item.id}
                  className="flex cursor-pointer items-center gap-4 rounded-site border-2 border-site-border bg-site-card p-4 has-[:checked]:border-site-button has-[:focus-visible]:outline has-[:focus-visible]:outline-2"
                >
                  <input
                    type="radio"
                    name="avec"
                    value={item.id}
                    required
                    className="h-5 w-5 accent-[var(--site-button)]"
                  />
                  {photo && (
                    <SiteImage
                      image={photo}
                      alt=""
                      sizes="56px"
                      className="h-14 w-14 rounded-full object-cover"
                    />
                  )}
                  <span>
                    <span className="block text-lg font-semibold">{item.name}</span>
                    {detail && <span className="block text-sm text-site-muted">{detail}</span>}
                  </span>
                </label>
              );
            })}
          </fieldset>
          <button
            type="submit"
            className="inline-flex min-h-14 w-full items-center justify-center rounded-site bg-site-button px-6 text-lg font-semibold text-site-on-button sm:w-auto"
          >
            {t("continue")}
          </button>
        </form>
      </main>
    );
  }

  // Cliente connectée à son espace : ses coordonnées sont déjà remplies.
  const session = site.features.customerSpace ? await customerSession(tenantId) : null;
  const { context, quotaReached, promoEnabled, giftCardsEnabled, prefill, smsSent } = await withTenant(
    tenantId,
    async (tx) => {
      const context = await loadBookingContext(tx, tenantId);
      return {
        context,
        quotaReached: await isOnlineQuotaReached(tx, context),
        promoEnabled: Boolean(context.features.promoCodes) && (await hasActivePromoCodes(tx, tenantId)),
        // Champ carte cadeau : pack qui les inclut, ou cartes déjà vendues encore valables.
        giftCardsEnabled: Boolean(context.features.giftCards) || (await hasUsableGiftCards(tx, tenantId)),
        prefill: session ? await contactForBooking(tx, tenantId, session) : null,
        // SMS à la cliente (confirmation, rappel) : établissement qui a des SMS, jamais sur le
        // site de démonstration.
        smsSent: (await smsAvailable(tx, tenantId)) && !(await isDemoTenant(tx, tenantId)),
      };
    },
    undefined,
    business.id,
  );
  const phone = business.phone ?? site.tenant.phone;
  // Membres proposés en ligne (limite du pack).
  const bookableStaff = onlineStaff(context);

  const bookable = context.services.filter(
    (service) =>
      service.isOnlineBookable && bookableStaff.some((member) => member.serviceIds.includes(service.id)),
  );

  if (quotaReached || bookable.length === 0) {
    return (
      <main id="contenu" className="mx-auto max-w-2xl px-4 py-12">
        <PageTitle title={phone ? t("unavailable.title") : t("unavailable.titleNoPhone")} />
        {phone ? (
          <p className="text-lg">
            {t("unavailable.text")}{" "}
            <a href={`tel:${phone}`} className="text-2xl font-semibold text-site-accent underline">
              {formatPhone(phone)}
            </a>
          </p>
        ) : (
          <p className="text-lg">{t("unavailable.noPhone")}</p>
        )}
      </main>
    );
  }

  const categoryName = (id: string | null) => {
    const category = site.categories.find((item) => item.id === id);
    return category ? category.name : null;
  };
  const preselected =
    typeof query.prestation === "string" && bookable.some((s) => s.id === query.prestation)
      ? query.prestation
      : null;

  return (
    <main id="contenu" className="mx-auto max-w-3xl px-4 py-10 lg:max-w-4xl">
      <h1 className={multi ? "sr-only" : "mb-6 font-site-display text-4xl font-semibold text-site-heading"}>
        {t("title")}
      </h1>
      <BookingFlow
        locale={site.locale}
        timezone={context.tenant.timezone}
        currency={context.tenant.currency}
        services={bookable.map((service) => ({
          id: service.id,
          name: pickLocalized(service.name, site.locale),
          description: pickLocalized(service.description, site.locale),
          durationMinutes: service.durationMinutes,
          priceCents: service.priceCents,
          regularPriceCents: service.promotion ? service.promotion.referenceCents : null,
          priceFrom: service.priceFrom,
          categoryName: categoryName(service.categoryId),
        }))}
        staff={bookableStaff.map((member) => ({
          id: member.id,
          name: member.name,
          serviceIds: member.serviceIds,
        }))}
        maxServices={context.settings.maxServicesPerBooking}
        preselectedServiceId={preselected}
        preselectedStaffId={typeof query.membre === "string" ? query.membre : null}
        startAtSlot={Boolean(preselected)}
        preselectedDate={
          preselected && typeof query.date === "string" && DATE_PATTERN.test(query.date) ? query.date : null
        }
        prefill={prefill}
        initialGiftCode={typeof query.carte === "string" ? query.carte.slice(0, 40) : undefined}
        deposit={{
          // Acompte demandé seulement si le compte Stripe de l'établissement peut encaisser.
          enabled:
            context.settings.depositEnabled &&
            // Acompte réservé aux clients souvent absents : demandé à la fin, s'il y a lieu.
            context.settings.depositScope === "all" &&
            onlinePaymentReady(context.business, context.features, paymentGateway()),
          type: context.settings.depositType,
          value: context.settings.depositValue,
        }}
        promoEnabled={promoEnabled}
        // Date d'anniversaire demandée seulement si l'entreprise a l'offre (et le pack les codes promo).
        birthdayOffer={context.settings.birthdayOfferEnabled && Boolean(context.features.promoCodes)}
        giftCardsEnabled={giftCardsEnabled}
        // SMS de confirmation et de rappel : seulement s'ils partent vraiment (comme leur envoi).
        smsReminders={smsSent}
        smsConfirmation={smsSent && context.settings.smsConfirmationEnabled}
        holdMinutes={context.settings.holdMinutes}
        maxAdvanceDays={context.settings.maxAdvanceDays}
        cancellationHours={context.settings.cancellationDeadlineHours}
        privacyPath={SITE_PATHS.privacy}
        conditionsPath={SITE_PATHS.cancellation}
        managePath={SITE_PATHS.appointment}
        stepOffset={multi ? 1 : 0}
        previousHref={multi ? SITE_PATHS.booking : undefined}
        payeeName={multi ? business.name : site.tenant.name}
        afterBooking={
          site.tenant.status === "active" ? (
            <InstallAppBanner
              inline
              iconUrl={APP_PATHS.icon(192)}
              labels={{
                title: tSite("install.afterBookingTitle"),
                text: tSite("install.afterBookingText"),
                install: tSite("install.install"),
                later: tSite("install.later"),
                iosHowTo: tSite("install.iosHowTo"),
                close: tSite("install.close"),
              }}
            />
          ) : undefined
        }
        siteName={site.tenant.name}
        address={[site.tenant.address, [site.tenant.postalCode, site.tenant.city].filter(Boolean).join(" ")]
          .filter(Boolean)
          .join(", ")}
      />
    </main>
  );
}
