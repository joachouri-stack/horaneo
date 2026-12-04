import { SiteEditor } from "@/components/manager/site-editor/SiteEditor";
import { SiteMenuBlock } from "@/components/manager/site-editor/SiteMenuBlock";
import { managerPage } from "@/lib/manager/page";
import { canAccess } from "@/modules/team/access";
import {
  photoAction,
  removeStoryPhotoAction,
  restorePageVersionAction,
  removeHomeSecondPhotoAction,
  uploadHomeSecondPhotoAction,
  savePageTextsAction,
  savePaletteAction,
  saveSiteMenuAction,
  uploadHomeCoverAction,
  restoreHomeCoverAction,
  uploadLogoAction,
  uploadPhotoAction,
  uploadStoryPhotoAction,
} from "../actions";

/** « Mon site » : la gérante modifie son site bloc par bloc, avec l'aperçu à côté. */
export default async function MySitePage({ params }: PageProps<"/[locale]/espace/[tenantId]/site">) {
  const page = await managerPage(params, "site");
  return (
    <SiteEditor
      tenantId={page.tenantId}
      tenant={page.tenant}
      features={page.tenant.features}
      limits={page.tenant.limits}
      locale={page.locale}
      db={page.db}
      actions={{
        uploadLogo: uploadLogoAction,
        palette: savePaletteAction,
        cover: uploadHomeCoverAction,
        coverRestore: restoreHomeCoverAction,
        storyPhoto: uploadStoryPhotoAction,
        storyPhotoRemove: removeStoryPhotoAction,
        restoreVersion: restorePageVersionAction,
        homeSecondPhoto: uploadHomeSecondPhotoAction,
        homeSecondPhotoRemove: removeHomeSecondPhotoAction,
        pageTexts: savePageTextsAction,
        photo: photoAction,
        uploadPhoto: uploadPhotoAction,
      }}
      links={{
        services: `${page.base}/site/prestations`,
        hours: `${page.base}/site/horaires`,
        testimonials: `${page.base}/site/temoignages`,
        request: `${page.base}/plus/demandes?sujet=site`,
      }}
      // Établissement secondaire : le contenu du site se gère depuis l'établissement principal.
      sharedContent={!page.business.isPrimary}
      // Menu du site (site complet ; réglé par la gérante).
      menuBlock={
        page.tenant.features.fullSite && canAccess(page.space, "owner") ? (
          <SiteMenuBlock
            tenantId={page.tenantId}
            businessId={page.businessId}
            templateKey={page.tenant.templateKey}
            contentLocale={page.tenant.defaultLocale}
            db={page.db}
            action={saveSiteMenuAction}
            servicesHref={`${page.base}/site/prestations`}
          />
        ) : undefined
      }
    />
  );
}
