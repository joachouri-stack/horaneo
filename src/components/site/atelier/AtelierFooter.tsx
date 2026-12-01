import { ctaLabelKey, siteCta } from "@/modules/site/cta";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatPhone } from "@/modules/phone";
import type { SiteData } from "@/modules/site/data";
import { visibleSections } from "@/modules/site/data";
import { addressParts, directionsUrl, formatClock, summarizeHours } from "@/modules/site/format";
import { businessPath, SITE_PATHS } from "@/modules/site/paths";
import { SiteImage } from "../SiteImage";
import { AtelierBrand, isWideLogo, logoFit } from "./AtelierHeader";
import { FacebookIcon, InstagramIcon } from "./icons";
import { PillLink } from "./ui";

type Site = NonNullable<SiteData>;

/** Horaires résumés (« Lundi au vendredi · 9 h à 19 h »), affichés dans le pied de page. */
async function HoursSummary({ site }: { site: Site }) {
  const t = await getTranslations("site.atelier");
  const tDays = await getTranslations("weekdays");
  const day = (n: number) => tDays(String(n) as "1");
  const time = (value: string) => formatClock(value, site.locale);
  const rows = summarizeHours(site.openingHours);
  return (
    <dl className="space-y-2">
      {rows.map((row) => (
        <div
          key={`${row.from}-${row.kind}`}
          className={`flex justify-between gap-4 ${row.kind === "closed" ? "opacity-70" : ""}`}
        >
          <dt>
            {row.from === row.to
              ? day(row.from)
              : t("groupDays", { from: day(row.from), to: day(row.to).toLowerCase() })}
          </dt>
          <dd className="text-right">
            {row.kind === "closed"
              ? t("closed")
              : row.kind === "opensLater"
                ? t("opensAt", { time: time(row.opensAt) })
                : row.ranges
                    .map((range) => t("range", { from: time(range.opensAt), to: time(range.closesAt) }))
                    .join(", ")}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** Pied de page brun, nom en filigrane. Aucune marque du SaaS sur un site payant. */
export async function AtelierFooter({ site }: { site: Site }) {
  const t = await getTranslations("site.atelier");
  const tFooter = await getTranslations("site.footer");
  const tSite = await getTranslations("site");
  const tGift = await getTranslations("site.giftCard");
  const tShop = await getTranslations("site.shop");
  const tAccount = await getTranslations("site.account");
  const cta = siteCta(site);
  const { tenant } = site;
  const sections = visibleSections(site);
  const pages = site.businesses.filter((business) => business.slug && business.title);
  const phones = site.businesses.filter((business) => business.phone);
  const access = site.pages.practical?.texts.access;
  const credit = site.pages.legal?.texts.credit;
  const year = new Date().getFullYear();

  return (
    <footer className="relative mt-20 overflow-hidden rounded-t-[2.5rem] bg-site-text pb-28 text-site-bg sm:pb-0">
      <div className="relative z-10 mx-auto max-w-7xl px-4 pt-14 sm:px-8">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-4">
            <AtelierBrand site={site} size="lg" />
            <p className="max-w-xs opacity-85">{t("footerAbout", { city: tenant.city || "none" })}</p>
            {(tenant.social.instagram || tenant.social.facebook) && (
              <ul className="flex gap-3">
                {tenant.social.instagram && (
                  <li>
                    <a
                      href={tenant.social.instagram}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("instagram")}
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-current/30 hover:bg-white/10"
                    >
                      <InstagramIcon className="h-5 w-5" />
                    </a>
                  </li>
                )}
                {tenant.social.facebook && (
                  <li>
                    <a
                      href={tenant.social.facebook}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={t("facebook")}
                      className="flex h-11 w-11 items-center justify-center rounded-full border border-current/30 hover:bg-white/10"
                    >
                      <FacebookIcon className="h-5 w-5" />
                    </a>
                  </li>
                )}
              </ul>
            )}
          </div>

          <div>
            <h2 className="mb-4 font-site-display text-2xl">{t("footerServices")}</h2>
            <ul>
              {pages.map((business) => (
                <li key={business.id}>
                  <Link
                    href={businessPath(business.slug!)}
                    className="inline-flex min-h-11 items-center underline underline-offset-4 hover:opacity-80"
                  >
                    {t("businessLink", { title: business.title, name: business.name })}
                  </Link>
                </li>
              ))}
              {pages.length === 0 && sections.services && (
                <li>
                  <Link
                    href={SITE_PATHS.services}
                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    {tSite("nav.services")}
                  </Link>
                </li>
              )}
              {site.shopBusinessIds.length > 0 && (
                <li>
                  <Link
                    href={SITE_PATHS.shop}
                    className="inline-flex min-h-11 items-center underline underline-offset-4 hover:opacity-80"
                  >
                    {tShop("title")}
                  </Link>
                </li>
              )}
              {site.giftCardBusinessIds.length > 0 && (
                <li>
                  <Link
                    href={SITE_PATHS.giftCard}
                    className="inline-flex min-h-11 items-center underline underline-offset-4 hover:opacity-80"
                  >
                    {tGift("navLabel")}
                  </Link>
                </li>
              )}
              {sections.testimonials && (
                <li>
                  <Link
                    href={SITE_PATHS.testimonials}
                    className="inline-flex min-h-11 items-center underline underline-offset-4 hover:opacity-80"
                  >
                    {t("nav.testimonials")}
                  </Link>
                </li>
              )}
            </ul>
          </div>

          <div>
            <h2 className="mb-4 font-site-display text-2xl">{t("findUs")}</h2>
            <address className="space-y-1 not-italic">
              <a
                href={directionsUrl(addressParts(tenant, site.locale))}
                target="_blank"
                rel="noopener noreferrer"
                className="block py-1 underline decoration-current/40 underline-offset-4 hover:opacity-80"
              >
                {tenant.address && <span className="block">{tenant.address}</span>}
                <span className="block">{[tenant.postalCode, tenant.city].filter(Boolean).join(" ")}</span>
              </a>
              {access && <p className="whitespace-pre-line opacity-75">{access}</p>}
              <div className="pt-2">
                {phones.length > 1
                  ? phones.map((business) => (
                      <p key={business.id}>
                        {t("phoneOf", { name: business.name })}{" "}
                        <a
                          href={`tel:${business.phone}`}
                          className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
                        >
                          {formatPhone(business.phone, site.tenant.country)}
                        </a>
                      </p>
                    ))
                  : (phones[0]?.phone ?? tenant.phone) && (
                      <a
                        href={`tel:${phones[0]?.phone ?? tenant.phone}`}
                        className="inline-flex min-h-11 items-center font-semibold underline underline-offset-4"
                      >
                        {formatPhone(phones[0]?.phone ?? tenant.phone, site.tenant.country)}
                      </a>
                    )}
                {tenant.email && (
                  <p>
                    <a
                      href={`mailto:${tenant.email}`}
                      className="inline-flex min-h-11 items-center underline underline-offset-4"
                    >
                      {tenant.email}
                    </a>
                  </p>
                )}
              </div>
            </address>
          </div>

          {/* Sur téléphone, les horaires sur fond clair : le pied de page ne forme pas un seul long bloc foncé. */}
          <div className="rounded-[1.5rem] bg-site-bg p-6 text-site-text sm:rounded-none sm:bg-transparent sm:p-0 sm:text-inherit">
            <h2 className="mb-4 font-site-display text-2xl">{t("hoursTitle")}</h2>
            <HoursSummary site={site} />
            {cta && (
              <>
                <PillLink href={cta.href} className="mt-6 sm:hidden">
                  {tSite(ctaLabelKey(cta))}
                </PillLink>
                <PillLink href={cta.href} variant="light" className="mt-6 max-sm:hidden">
                  {tSite(ctaLabelKey(cta))}
                </PillLink>
              </>
            )}
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-4 border-t border-current/15 py-6 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="uppercase tracking-wide opacity-90">{t("rights", { year, name: tenant.name })}</p>
          <ul className="flex flex-wrap gap-x-6 gap-y-1">
            <li>
              <Link
                href={SITE_PATHS.legal}
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                {tFooter("legal")}
              </Link>
            </li>
            <li>
              <Link
                href={SITE_PATHS.privacy}
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                {tFooter("privacy")}
              </Link>
            </li>
            <li>
              <Link
                href={SITE_PATHS.cancellation}
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                {tFooter("cancellation")}
              </Link>
            </li>
            {site.features.customerSpace && (
              <li>
                <Link
                  href={SITE_PATHS.account}
                  className="inline-flex min-h-11 items-center underline underline-offset-4"
                >
                  {tAccount("navLink")}
                </Link>
              </li>
            )}
            <li>
              <a
                href={SITE_PATHS.pro}
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                {tFooter("pro")}
              </a>
            </li>
          </ul>
        </div>
        {credit && <p className="pb-4 text-right text-sm opacity-75">{credit}</p>}
      </div>
      {/* Signature : le logo, une fine ligne ornée, puis le nom en grand, en dégradé qui se fond dans le fond. */}
      <div aria-hidden="true" className="pointer-events-none relative select-none pt-10">
        {/* Le logo en grand, centré au-dessus du trait orné et du nom. */}
        {site.logo && (
          <div className="mb-6 flex justify-center px-4">
            {isWideLogo(site.logo) ? (
              // Logo en largeur : sur une carte claire (fond foncé), sans le rogner en rond.
              <span className="flex rounded-3xl bg-white px-6 py-4 shadow-[0_14px_34px_rgba(0,0,0,.3)] ring-4 ring-site-bg/15">
                <SiteImage
                  image={site.logo}
                  alt=""
                  sizes="320px"
                  className="h-20 w-auto max-w-[18rem] object-contain sm:h-24"
                />
              </span>
            ) : (
              <span className="flex h-32 w-32 items-center justify-center overflow-hidden rounded-full bg-white shadow-[0_14px_34px_rgba(0,0,0,.3)] ring-4 ring-site-bg/15 sm:h-40 sm:w-40">
                <SiteImage image={site.logo} alt="" sizes="160px" className={logoFit(site.logo)} />
              </span>
            )}
          </div>
        )}
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-4 sm:px-8">
          <span className="h-px flex-1 bg-gradient-to-r from-transparent to-site-bg/25" />
          <span className="h-2 w-2 rotate-45 bg-site-accent" />
          <span className="h-px flex-1 bg-gradient-to-l from-transparent to-site-bg/25" />
        </div>
        <p
          // Taille calculée d'après la longueur du nom : il tient toujours en entier
          // dans la largeur de l'écran, même long et sur téléphone.
          style={{
            fontSize: `min(10rem, ${(92 / (Math.max(tenant.name.length, 6) * 0.5)).toFixed(1)}vw)`,
            backgroundImage:
              "linear-gradient(180deg, color-mix(in srgb, var(--site-bg) 38%, transparent) 10%, color-mix(in srgb, var(--site-bg) 0%, transparent) 92%)",
          }}
          className="-mb-[0.18em] mt-2 overflow-hidden whitespace-nowrap bg-clip-text px-2 pb-[0.06em] text-center font-site-display italic leading-none tracking-[-0.01em] text-transparent"
        >
          {tenant.name}
        </p>
      </div>
    </footer>
  );
}
