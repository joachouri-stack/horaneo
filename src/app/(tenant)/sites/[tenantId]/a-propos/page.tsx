import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PillLink, SectionTitle } from "@/components/site/atelier/ui";
import { PageTitle } from "@/components/site/blocks";
import { SiteImage } from "@/components/site/SiteImage";
import { StoryText } from "@/components/site/StoryText";
import { PageBookBanner } from "@/components/site/WellnessHome";
import { requireSection } from "@/lib/site/guards";
import { getSite } from "@/lib/site/load";
import { ctaLabelKey, siteCta } from "@/modules/site/cta";
import { isAtelier } from "@/modules/site/data";
import { SITE_PATHS } from "@/modules/site/paths";

export async function generateMetadata({
  params,
}: PageProps<"/sites/[tenantId]/a-propos">): Promise<Metadata> {
  const site = await getSite((await params).tenantId);
  const t = await getTranslations({ locale: site.locale, namespace: "site.story" });
  const page = site.pages.story;
  return {
    title: page?.seoTitle || page?.texts.title || t("title"),
    description: page?.seoDescription || page?.texts.body?.slice(0, 160) || undefined,
    alternates: { canonical: SITE_PATHS.story },
  };
}

/** « À propos » : le texte de la gérante (son histoire, son parcours), écrit dans « Mon site ». */
export default async function StoryPage({ params }: PageProps<"/sites/[tenantId]/a-propos">) {
  const site = await getSite((await params).tenantId);
  requireSection(site, "story");
  const t = await getTranslations("site.story");
  const page = site.pages.story;
  const title = page?.texts.title || t("title");

  if (isAtelier(site)) {
    const tAtelier = await getTranslations("site.atelier");
    const tSite = await getTranslations("site");
    const cta = siteCta(site);
    return (
      <main id="contenu" className="mx-auto max-w-5xl px-5 py-14 sm:px-8 sm:py-20">
        <SectionTitle as="h1" start={title} />
        {page?.photo && (
          <SiteImage
            image={page.photo}
            sizes="(min-width: 1024px) 1024px, 100vw"
            priority
            className="mt-8 aspect-[16/9] w-full rounded-[2rem] object-cover"
          />
        )}
        {page?.texts.body && (
          <div className="mt-12 sm:mt-16">
            <StoryText text={page.texts.body} />
          </div>
        )}
        {cta && (
          <PillLink href={cta.href} size="lg" className="mt-14">
            {cta.kind === "book" ? tAtelier("takeAppointment") : tSite(ctaLabelKey(cta))}
          </PillLink>
        )}
      </main>
    );
  }

  return (
    <main id="contenu" className="mx-auto max-w-4xl space-y-10 px-4 py-12">
      <PageTitle title={title} />
      {page?.photo && (
        <SiteImage
          image={page.photo}
          sizes="(min-width: 896px) 896px, 100vw"
          priority
          className="w-full rounded-site object-cover"
        />
      )}
      {page?.texts.body && <StoryText text={page.texts.body} />}
      <PageBookBanner site={site} />
    </main>
  );
}
