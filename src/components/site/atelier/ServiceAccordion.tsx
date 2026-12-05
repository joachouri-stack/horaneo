import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { formatMoney } from "@/lib/format";
import type { SiteData } from "@/modules/site/data";
import { formatDuration } from "@/modules/site/format";
import { detailBlocks } from "@/modules/site/details";
import { categoryPath, SITE_PATHS } from "@/modules/site/paths";
import { PriceTag } from "../PriceTag";
import { ArrowIcon, CheckIcon } from "./icons";
import { PillLink, Tag } from "./ui";
import { OpenFromHash } from "./OpenFromHash";
import { ScrollSpotlight } from "./ScrollSpotlight";
import { tidyDescription } from "@/lib/text-description";

type Site = NonNullable<SiteData>;

/**
 * Soins d'une entreprise, catégorie par catégorie (volets dépliables, le premier
 * ouvert) : durée, prix et flèche « Réserver » vers le parcours.
 */
export async function ServiceAccordion({
  site,
  businessId,
  openFirst = true,
  headingLevel = 2,
}: {
  site: Site;
  businessId: string;
  openFirst?: boolean;
  /** Niveau de titre des catégories (2 sous le titre de la page, 3 sous celui d'une professionnelle). */
  headingLevel?: 2 | 3;
}) {
  // Nom d'une prestation : un niveau sous celui de sa catégorie.
  const ServiceHeading = headingLevel === 2 ? "h3" : "h4";
  const t = await getTranslations("site.atelier");
  const tServices = await getTranslations("site.services");
  const tOffers = await getTranslations("site.offers");
  const own = site.categories.filter((category) => category.businessId === businessId);
  // Les formations ont leur propre page : un simple lien, sans liste de tarifs.
  const categories = own.filter((category) => !category.isTraining);
  const trainings = own.filter((category) => category.isTraining);
  const loose = site.uncategorized.filter((service) => service.businessId === businessId);
  const groups = [
    ...categories.map((category) => ({
      id: category.slug,
      name: category.name,
      details: category.details,
      featured: category.isFeatured,
      services: category.services,
    })),
    ...(loose.length > 0
      ? [
          {
            id: `autres-${businessId.slice(0, 8)}`,
            name: tServices("other"),
            details: "",
            featured: false,
            services: loose,
          },
        ]
      : []),
  ];
  // Catégorie sans réservation en ligne (ex. formations) : « Demander des informations ».
  const business = site.businesses.find((item) => item.id === businessId);
  const contactHref = business?.phone
    ? `tel:${business.phone}`
    : (business?.email ?? site.tenant.email)
      ? `mailto:${business?.email ?? site.tenant.email}`
      : null;
  const duration = (minutes: number) =>
    formatDuration((key, values) => tServices(key as "durationMinutes", values), minutes);

  return (
    <div className="space-y-3">
      <OpenFromHash />
      <ScrollSpotlight />
      {groups.map((group, position) => (
        <details
          key={group.id}
          id={group.id}
          open={openFirst && position === 0}
          className="group scroll-mt-28 rounded-[1.5rem] border border-site-border bg-site-card transition-shadow open:shadow-[0_10px_30px_-12px_rgba(0,0,0,0.15)]"
        >
          <summary className="flex cursor-pointer list-none items-center gap-4 px-5 py-5 sm:px-7 sm:py-6 [&::-webkit-details-marker]:hidden">
            {/* Titre de la catégorie : grand, en gras, souligné d'un trait de la couleur du site. */}
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-3">
                {/* Rôle de titre : une vraie balise de titre n'a pas sa place dans ce bouton. */}
                <span
                  role="heading"
                  aria-level={headingLevel}
                  className="font-site-display text-[1.9rem] leading-tight font-semibold tracking-[-0.01em] text-site-heading sm:text-[2.2rem]"
                >
                  {group.name}
                </span>
                {group.featured && <Tag>{t("speciality")}</Tag>}
              </span>
              <span className="mt-2 flex items-center gap-3 text-[0.8rem] font-semibold tracking-[0.14em] text-site-muted uppercase">
                <span aria-hidden="true" className="h-px w-8 bg-site-accent" />
                {t("servicesCount", { count: group.services.length })}
              </span>
            </span>
            <span
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-full bg-site-surface text-xl text-site-accent transition group-open:rotate-45 group-open:bg-site-button group-open:text-site-on-button"
            >
              +
            </span>
          </summary>
          {group.details && <CategoryDetails text={group.details} />}
          <ul className="grid gap-3 px-3 pb-4 sm:px-5 sm:pb-6">
            {group.services.map((service) => {
              const price = formatMoney(
                service.promo?.priceCents ?? service.priceCents,
                service.currency,
                site.locale,
              );
              // Prix barré : celui d'avant la promotion, ou celui des prestations d'un forfait prises à part.
              const wasCents = service.promo?.referenceCents ?? service.separateCents;
              const was = wasCents === null ? null : formatMoney(wasCents, service.currency, site.locale);
              const name = (
                <ServiceHeading className="font-site-body text-[1.08rem] leading-snug font-semibold text-site-heading sm:text-[1.15rem]">
                  {service.name}
                </ServiceHeading>
              );
              return (
                <li
                  key={service.id}
                  data-spot
                  className="group/svc relative overflow-hidden rounded-[1.15rem] border border-site-border/70 bg-site-bg p-4 shadow-[0_2px_10px_-6px_rgba(0,0,0,0.12)] transition duration-300 ease-out hover:-translate-y-0.5 hover:border-site-accent/60 hover:shadow-[0_16px_32px_-16px_rgba(0,0,0,0.3)] data-[spotlight=true]:-translate-y-0.5 data-[spotlight=true]:border-site-accent/60 data-[spotlight=true]:shadow-[0_16px_32px_-16px_rgba(0,0,0,0.3)] sm:p-5"
                >
                  {/* Filet de la couleur du site, à gauche : il se remplit au survol, ou quand la carte
                      passe au milieu de l'écran sur téléphone (comme les cartes de l'accueil). */}
                  <span
                    aria-hidden="true"
                    className="absolute inset-y-0 left-0 w-1 origin-top scale-y-[0.3] bg-site-accent transition-transform duration-500 ease-out group-hover/svc:scale-y-100 group-data-[spotlight=true]/svc:scale-y-100"
                  />
                  {/* Nom et prix sur la même ligne, comme une carte de soins. */}
                  <div className="flex items-start justify-between gap-3">
                    {name}
                    <span className="shrink-0 rounded-full bg-site-surface px-3 py-1 text-[1rem] font-bold whitespace-nowrap text-site-accent">
                      <PriceTag
                        price={service.priceFrom ? tServices("priceFrom", { price }) : price}
                        was={was}
                        wasLabel={was ? tOffers("was", { price: was }) : undefined}
                      />
                    </span>
                  </div>
                  {service.includes.length > 0 && (
                    <p className="mt-1.5 text-[0.95rem] text-site-muted">
                      {tServices("includes", { list: service.includes.join(" + ") })}
                    </p>
                  )}
                  {service.description && (
                    <ServiceDescription text={service.description} more={t("readMore")} />
                  )}
                  {/* Durée, puis « Réserver » (ou « Sur demande »). */}
                  <div className="mt-4 flex items-center justify-between gap-3 border-t border-site-border/60 pt-3">
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-site-surface px-3 py-1.5 text-sm font-medium text-site-text">
                      <ClockIcon />
                      {duration(service.durationMinutes)}
                    </span>
                    {service.bookOnline ? (
                      <Link
                        href={`${SITE_PATHS.booking}?prestation=${service.id}`}
                        aria-label={t("bookService", { service: service.name })}
                        className="group/book inline-flex min-h-11 items-center gap-2 rounded-full bg-site-surface py-1 pl-4 pr-1 text-sm font-semibold text-site-text transition hover:bg-site-button hover:text-site-on-button"
                      >
                        {t("book")}
                        <span className="flex size-9 items-center justify-center rounded-full bg-site-button text-site-on-button transition group-hover/book:translate-x-0.5">
                          <ArrowIcon />
                        </span>
                      </Link>
                    ) : (
                      !service.isOnlineBookable && (
                        <span className="text-xs text-site-muted">{t("onRequest")}</span>
                      )
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {contactHref && group.services.length > 0 && !group.services.some((s) => s.bookOnline) && (
            <div className="px-5 pb-5 sm:px-6">
              <PillLink href={contactHref} size="sm">
                {t("askInfo")}
              </PillLink>
            </div>
          )}
        </details>
      ))}
      {trainings.map((category) => (
        <Link
          key={category.id}
          id={category.slug}
          href={categoryPath(category.slug)}
          className="group flex scroll-mt-28 items-center gap-4 rounded-[1.5rem] border border-site-border bg-site-card px-5 py-4 transition-shadow hover:shadow-[0_10px_30px_-12px_rgba(0,0,0,0.15)] sm:px-6"
        >
          <span className="min-w-0 flex-1">
            <span className="block font-site-display text-2xl font-medium sm:text-[1.7rem]">
              {category.name}
            </span>
            {category.description && (
              <span className="block text-sm text-site-muted">{category.description}</span>
            )}
          </span>
          <span className="hidden text-sm font-semibold text-site-accent sm:inline">{t("seeTraining")}</span>
          <span
            aria-hidden="true"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-site-button text-site-on-button"
          >
            <ArrowIcon />
          </span>
        </Link>
      ))}
    </div>
  );
}

/** Présentation d'une catégorie : paragraphes, et les lignes « - … » en liste cochée. */
function CategoryDetails({ text }: { text: string }) {
  const blocks = detailBlocks(text);
  return (
    <div className="mx-5 mb-2 space-y-3 rounded-2xl bg-site-surface p-4 sm:mx-6 sm:p-5">
      {blocks.map((block, index) =>
        block.kind === "p" ? (
          <p key={index} className="text-site-muted">
            {block.text}
          </p>
        ) : (
          <ul key={index} className="grid gap-2 sm:grid-cols-2">
            {block.items.map((item) => (
              <li key={item} className="flex gap-2.5">
                <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-site-button text-site-on-button">
                  <CheckIcon className="h-3 w-3" />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}

/**
 * Description d'une prestation : deux lignes, puis « Lire la suite » pour la lire en entier
 * (sans script : un volet qui se déplie). Une description courte s'affiche telle quelle.
 */
function ServiceDescription({ text, more }: { text: string; more: string }) {
  // Retours à la ligne écrits par la gérante gardés (paragraphes), espaces en trop retirés.
  const clean = tidyDescription(text);
  const style = "mt-2 whitespace-pre-line text-[0.95rem] leading-relaxed text-site-muted";
  if (clean.length <= 110 && !clean.includes("\n")) return <p className={style}>{clean}</p>;
  return (
    <details className="group/desc">
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        <p className={`${style} line-clamp-2 group-open/desc:line-clamp-none`}>{clean}</p>
        <span className="mt-1 inline-flex min-h-8 items-center gap-1 text-sm font-semibold text-site-accent group-open/desc:hidden">
          {more}
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </span>
      </summary>
    </details>
  );
}

function ClockIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}
