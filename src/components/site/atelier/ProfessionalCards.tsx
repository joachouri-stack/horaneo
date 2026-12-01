import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { SiteData } from "@/modules/site/data";
import { ctaLabelKey, siteCta } from "@/modules/site/cta";
import { businessPath } from "@/modules/site/paths";
import { Stars } from "../GoogleReviews";
import { SiteImage } from "../SiteImage";
import { BusinessShop } from "./BusinessShop";
import { PillLink, Tag } from "./ui";

type Site = NonNullable<SiteData>;

/**
 * Le membre de l'équipe qui est cette professionnelle : même entreprise et même prénom, ou seul
 * membre de son entreprise. Sa présentation (écrite par la gérante dans Équipe) passe en premier.
 */
function memberOf(site: Site, business: Site["businesses"][number]) {
  const team = site.staff.filter((member) => member.businessId === business.id);
  const name = business.name.trim().toLowerCase();
  return (
    team.find((member) => member.name.trim().toLowerCase() === name) ?? (team.length === 1 ? team[0] : null)
  );
}

/** Présentation affichée pour une professionnelle : celle de sa fiche Équipe, sinon celle de l'entreprise. */
export function businessBio(site: Site, business: Site["businesses"][number]) {
  return memberOf(site, business)?.bio || business.bio;
}

/** Métier affiché pour une professionnelle : celui de sa fiche Équipe, sinon celui de l'entreprise. */
export function businessRole(site: Site, business: Site["businesses"][number]) {
  return memberOf(site, business)?.role || business.role;
}

/** Les entreprises d'un site qui ont une page (photo, métier, présentation, soins phares). */
export function presentedBusinesses(site: Site) {
  return site.businesses.filter(
    (business) => business.slug && (businessRole(site, business) || businessBio(site, business)),
  );
}

/**
 * Membres de l'équipe à présenter sur le site : ceux qui ont écrit une présentation, sauf une
 * professionnelle déjà présentée par sa propre carte.
 */
export function presentedStaff(site: Site, shownBusinesses: Site["businesses"] = []) {
  const shown = new Set(shownBusinesses.map((business) => memberOf(site, business)?.id));
  return site.staff.filter((member) => member.bio && !shown.has(member.id));
}

/** Cartes de l'équipe : photo (ou initiales), prénom et présentation complète. */
export function StaffCards({ members }: { members: ReturnType<typeof presentedStaff> }) {
  return (
    <ul
      className={`mt-10 grid gap-6 ${members.length > 1 ? "md:grid-cols-2" : ""} ${members.length > 2 ? "lg:grid-cols-3" : ""}`}
    >
      {members.map((member) => (
        <li
          key={member.id}
          className="overflow-hidden rounded-[1.75rem] border border-site-border bg-site-bg"
        >
          {member.photo && (
            <SiteImage
              image={member.photo}
              alt={member.name}
              sizes="(min-width: 1024px) 30vw, (min-width: 768px) 45vw, 100vw"
              className="aspect-[4/3] w-full object-cover"
            />
          )}
          <div className="p-6 sm:p-8">
            <h3 className="font-site-display text-3xl font-medium">{member.name}</h3>
            {member.role && <p className="mt-1 font-semibold text-site-accent">{member.role}</p>}
            {member.bio && (
              <p className="mt-3 whitespace-pre-line leading-relaxed text-site-muted">{member.bio}</p>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/**
 * Cartes des professionnelles : photo, métier, présentation, sa phrase, ses avis Google, « Réserver » et « Tous ses soins ».
 * Toute la carte mène à la page de ses soins (lien étiré depuis son nom) ; les autres liens restent au-dessus.
 */
export async function ProfessionalCards({
  site,
  businesses,
}: {
  site: Site;
  businesses: ReturnType<typeof presentedBusinesses>;
}) {
  const t = await getTranslations("site.atelier");
  const tSite = await getTranslations("site");
  return (
    <ul className={`mt-10 grid gap-6 ${businesses.length > 1 ? "md:grid-cols-2" : ""}`}>
      {businesses.map((business) => {
        const cta = siteCta(site, { businessId: business.id });
        const reviews = site.reviews.find((item) => item.businessId === business.id);
        return (
          <li
            key={business.id}
            className="group relative overflow-hidden rounded-[1.75rem] border border-site-border bg-site-bg transition-shadow duration-300 hover:shadow-[0_20px_40px_-20px_rgba(0,0,0,0.25)]"
          >
            {business.photo && (
              <SiteImage
                image={business.photo}
                alt={business.photo.alt}
                sizes="(min-width: 768px) 45vw, 100vw"
                className="aspect-[16/10] w-full object-cover transition-transform duration-700 group-hover:scale-[1.03]"
              />
            )}
            <div className="p-6 sm:p-8">
              {business.title && <Tag>{business.title}</Tag>}
              <BusinessShop business={business} className="mt-4" />
              <h3 className="mt-3 font-site-display text-4xl font-medium">
                <Link
                  href={businessPath(business.slug!)}
                  className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:rounded-[1.75rem] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-site-accent"
                >
                  {business.name}
                </Link>
              </h3>
              {businessRole(site, business) && (
                <p className="mt-1 font-semibold text-site-accent">{businessRole(site, business)}</p>
              )}
              {/* Présentation : un aperçu de quelques lignes (tout le texte est sur sa page). */}
              {businessBio(site, business) && (
                <p className="mt-3 line-clamp-4 whitespace-pre-line text-site-muted">
                  {businessBio(site, business)}
                </p>
              )}
              {/* Sa phrase : grande, droite et foncée, avec un filet de couleur, pour se lire d'un coup d'œil. */}
              {business.quote && (
                <figure className="mt-6 rounded-r-[1.25rem] rounded-l-md border-l-4 border-site-accent bg-site-card px-5 py-4 sm:px-6">
                  {/* Police du texte, lettres resserrées, guillemets dans la phrase : compact et lisible d'un coup d'œil. */}
                  <blockquote className="font-site-body text-lg font-medium leading-snug tracking-[-0.01em] text-site-heading sm:text-xl">
                    <span aria-hidden="true" className="text-site-accent">
                      “
                    </span>
                    {business.quote}
                    <span aria-hidden="true" className="text-site-accent">
                      ”
                    </span>
                  </blockquote>
                  <figcaption className="mt-2 flex items-center gap-2 text-sm font-semibold text-site-accent">
                    <span aria-hidden="true" className="h-px w-5 bg-site-accent" />
                    {business.name}
                  </figcaption>
                </figure>
              )}
              {reviews && <BusinessReviews reviews={reviews} locale={site.locale} />}
              <div className="mt-6 flex flex-wrap gap-3">
                {cta && (
                  <PillLink href={cta.href} size="sm" className="relative z-10">
                    {tSite(ctaLabelKey(cta))}
                  </PillLink>
                )}
                <PillLink
                  href={businessPath(business.slug!)}
                  variant="outline"
                  size="sm"
                  className="relative z-10"
                >
                  {t("allTheirServices")}
                </PillLink>
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** Avis Google de la professionnelle : note, nombre d'avis et un extrait (tel que Google le fournit). */
async function BusinessReviews({ reviews, locale }: { reviews: Site["reviews"][number]; locale: string }) {
  const t = await getTranslations("site.reviews");
  const link =
    "relative z-10 inline-flex min-h-11 items-center font-semibold underline underline-offset-4 hover:opacity-80";
  if (reviews.rating === null) {
    return (
      <p className="mt-5 text-sm">
        <a href={reviews.url} target="_blank" rel="noopener noreferrer" className={link}>
          {t("seeOnGoogle")} ↗
        </a>
      </p>
    );
  }
  const rating = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(
    reviews.rating,
  );
  const excerpt = reviews.reviews[0];
  return (
    <div className="mt-5 border-t border-site-border pt-5">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <Stars rating={reviews.rating} className="text-base" />
        <span className="font-semibold">{t("summary", { rating, count: reviews.total })}</span>
        <a href={reviews.url} target="_blank" rel="noopener noreferrer" className={link}>
          {t("readAll")} ↗
        </a>
      </p>
      {excerpt && (
        <figure className="mt-3">
          <blockquote className="line-clamp-3 text-sm text-site-muted">« {excerpt.text} »</blockquote>
          <figcaption className="mt-1 text-xs text-site-muted">
            {excerpt.author} · {excerpt.relativeTime} · {t("google")}
          </figcaption>
        </figure>
      )}
    </div>
  );
}
