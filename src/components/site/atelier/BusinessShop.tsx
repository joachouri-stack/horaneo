import type { SiteImage as SiteImageData } from "@/modules/site/data";
import { SiteImage } from "../SiteImage";

/** Logo rond et nom de boutique d'une professionnelle (s'ils sont renseignés). */
export function BusinessShop({
  business,
  className = "",
}: {
  business: { shopName: string | null; logo: SiteImageData | null };
  className?: string;
}) {
  if (!business.shopName && !business.logo) return null;
  return (
    <div className={`flex items-center gap-4 ${className}`}>
      {business.logo && (
        // L'image remplit tout le cercle (recadrée au centre), sans marge blanche autour.
        <span className="h-20 w-20 shrink-0 overflow-hidden rounded-full border-2 border-white bg-white shadow-sm ring-1 ring-site-border sm:h-24 sm:w-24">
          <SiteImage
            image={business.logo}
            alt={business.shopName ? "" : business.logo.alt}
            sizes="96px"
            className="h-full w-full object-cover"
          />
        </span>
      )}
      {business.shopName && (
        // Couleur des titres (foncée) : lisible sur le fond rosé, sans se fondre dans la couleur d'accent.
        <p className="font-site-display text-2xl font-medium italic leading-tight text-site-heading sm:text-3xl">
          {business.shopName}
        </p>
      )}
    </div>
  );
}
