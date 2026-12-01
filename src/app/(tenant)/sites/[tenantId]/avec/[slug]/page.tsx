import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { businessBio, businessRole } from "@/components/site/atelier/ProfessionalCards";
import { OpenFromHash } from "@/components/site/atelier/OpenFromHash";
import { ServiceAccordion } from "@/components/site/atelier/ServiceAccordion";
import { Tag } from "@/components/site/atelier/ui";
import { GoogleReviewCards, ReviewsSummary } from "@/components/site/GoogleReviews";
import { getSite } from "@/lib/site/load";
import { absoluteImageUrl, shareImage } from "@/lib/site/urls";
import { businessPath } from "@/modules/site/paths";

async function load(params: PageProps<"/sites/[tenantId]/avec/[slug]">["params"]) {
  const { tenantId, slug } = await params;
  const site = await getSite(tenantId);
  const index = site.businesses.findIndex((business) => business.slug === slug);
  if (index < 0 || !site.features.fullSite) notFound();
  const found = site.businesses[index];
  // Présentation : celle de sa fiche Équipe (écrite dans l'espace pro), sinon celle de l'entreprise.
  return {
    site,
    business: { ...found, role: businessRole(site, found), bio: businessBio(site, found) },
    index,
  };
}

export async function generateMetadata({
  params,
}: PageProps<"/sites/[tenantId]/avec/[slug]">): Promise<Metadata> {
  const { site, business } = await load(params);
  const title = business.title ? `${business.title} · ${business.name}` : business.name;
  return {
    title,
    description: [business.role, business.bio].filter(Boolean).join(" — ").slice(0, 160) || undefined,
    alternates: { canonical: businessPath(business.slug!) },
    // Remplace l'aperçu du site entier : on y remet une image (la photo de la professionnelle).
    openGraph: {
      siteName: site.tenant.name,
      title,
      images: [absoluteImageUrl(site, business.photo ?? shareImage(site))].filter((url) => url !== null),
    },
  };
}

/** Page d'une professionnelle : ses soins par catégorie (sa présentation est sur l'accueil). */
export default async function BusinessPage({ params }: PageProps<"/sites/[tenantId]/avec/[slug]">) {
  const { site, business, index } = await load(params);
  const t = await getTranslations("site.atelier");
  // Sa propre fiche Google (site à plusieurs entreprises) : ses avis sur sa page.
  const ownReviews = site.reviews.find((item) => item.businessId === business.id) ?? null;
  return (
    <main id="contenu" className={index % 2 === 1 ? "bg-site-surface" : ""}>
      <OpenFromHash />
      <div className="mx-auto max-w-7xl px-4 pb-8 pt-10 sm:px-8 sm:pt-14">
        <Tag tone={index % 2 === 1 ? "card" : "soft"}>{t("withName", { name: business.name })}</Tag>
        <h1 className="mt-4 font-site-display text-5xl font-medium sm:text-6xl">
          {business.title || business.name}
        </h1>
        <p className="mt-3 max-w-xl text-lg text-site-muted">{t("pageIntro")}</p>

        {/* Seulement ses prestations : sa présentation est sur l'accueil. */}
        <div className="mt-10 max-w-4xl">
          <ServiceAccordion site={site} businessId={business.id} />
        </div>
        {ownReviews && (
          <section aria-labelledby="avis-pro" className="mt-14">
            <h2 id="avis-pro" className="text-center font-site-display text-3xl font-medium sm:text-4xl">
              {t("testimonialsTitle")}
            </h2>
            <ReviewsSummary reviews={ownReviews} locale={site.locale} className="mt-3" />
            <div className="mt-8">
              <GoogleReviewCards reviews={ownReviews} />
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
