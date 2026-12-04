import { type NextRequest, NextResponse } from "next/server";
import {
  isReferralCode,
  REFERRAL_COOKIE,
  REFERRAL_COOKIE_DAYS,
  REFERRAL_PARAM,
} from "@/modules/billing/referral-link";
import createIntlMiddleware from "next-intl/middleware";
import { authSecret, env } from "@/config/env";
import { platformLocaleRedirect } from "@/i18n/redirects";
import { routing } from "@/i18n/routing";
import { classifyHost } from "@/lib/tenancy/hosts";
import { buildHostConfig, lookup } from "@/lib/tenancy/runtime";
import { PREVIEW_HEADER, SITES_PREFIX } from "@/lib/tenancy/paths";
import {
  PREVIEW_COOKIE,
  PREVIEW_PARAM,
  PREVIEW_TTL_SECONDS,
  verifyPreviewToken,
} from "@/lib/tenancy/preview";
import { routeTenantHost } from "@/lib/tenancy/resolve";

/**
 * Traite chaque requête selon son nom de domaine :
 * - horaneo.com            → site commercial (avec la langue dans l'adresse)
 * - horaneo.fr, www.…      → redirection
 * - nom.horaneo.com, domaine propre d'un client → site du client
 *   (réécrit en interne vers /sites/<identifiant du tenant>/…)
 */

const intl = createIntlMiddleware(routing);
const settings = env();
const isProduction = settings.NODE_ENV === "production";

const hostConfig = buildHostConfig();

const INTERNAL_PATHS: Record<string, string> = {
  "/sitemap.xml": "/seo/sitemap",
  "/robots.txt": "/seo/robots",
};

/**
 * Adresses indépendantes du domaine : elles répondent sur n'importe quel nom (ancien domaine
 * compris), sans redirection que leurs appelants ne suivraient pas. La tâche planifiée est
 * protégée par son secret, les notifications Stripe par leur signature, les retours Brevo et
 * les agendas synchronisés par leur jeton.
 */
const MACHINE_PATHS = ["/api/health", "/api/cron", "/api/stripe", "/api/brevo", "/api/calendar"];

function hasPrefix(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function notFound() {
  return new NextResponse("Not found", { status: 404, headers: { "content-type": "text/plain" } });
}

/** Adresse du site commercial (en développement : celle du serveur local). */
function platformOrigin(request: NextRequest): string {
  return isProduction
    ? `https://${settings.MAIN_DOMAIN}`
    : request.nextUrl.origin.replace(/\/\/[^/:]+/, "//localhost");
}

/**
 * En-têtes de sécurité sur chaque page : aucune page ne peut être affichée dans le cadre d'un
 * autre site (détournement de clic) ; les sites clients, seulement par le domaine principal
 * (aperçu dans l'admin et l'espace gérante).
 */
export async function proxy(request: NextRequest) {
  const response = await route(request);
  const kind = classifyHost(request.headers.get("host"), request.nextUrl, hostConfig).kind;
  const ancestors = kind === "tenant" ? `'self' ${platformOrigin(request)}` : "'self'";
  response.headers.set("Content-Security-Policy", `frame-ancestors ${ancestors}`);
  if (kind !== "tenant") response.headers.set("X-Frame-Options", "SAMEORIGIN");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (isProduction) response.headers.set("Strict-Transport-Security", "max-age=31536000");
  return response;
}

async function route(request: NextRequest): Promise<NextResponse> {
  const url = request.nextUrl;
  // Appels internes du serveur (tâche planifiée, vérification de santé) : Coolify les fait
  // sur http://localhost, qui n'est le domaine de personne. La tâche vérifie CRON_SECRET.
  if (MACHINE_PATHS.some((path) => hasPrefix(url.pathname, path))) return NextResponse.next();
  const host = classifyHost(request.headers.get("host"), url, hostConfig);

  switch (host.kind) {
    case "redirect":
      return NextResponse.redirect(host.location, 301);
    case "unknown":
      return notFound();
    case "platform":
      if (hasPrefix(url.pathname, SITES_PREFIX)) return notFound();
      if (hasPrefix(url.pathname, "/api") || hasPrefix(url.pathname, "/media")) return NextResponse.next();
      // Référencement du site commercial.
      if (url.pathname === "/sitemap.xml" || url.pathname === "/robots.txt") {
        return NextResponse.rewrite(
          new URL(`/platform-seo/${url.pathname.slice(1).split(".")[0]}`, request.url),
        );
      }
      if (hasPrefix(url.pathname, "/platform-seo")) return notFound();
      {
        const localeRedirect = platformLocaleRedirect(url);
        if (localeRedirect) return NextResponse.redirect(localeRedirect.url, localeRedirect.status);
      }
      return rememberReferral(url, await intl(request));
    case "tenant": {
      // La connexion n'existe que sur le domaine principal.
      if (hasPrefix(url.pathname, "/api/auth")) return notFound();
      // L'espace gérante est centralisé sur le domaine principal (décision n° 2).
      if (hasPrefix(url.pathname, "/espace")) {
        return NextResponse.redirect(`${platformOrigin(request)}${url.pathname}${url.search}`, 307);
      }
      const route = await routeTenantHost(host.hostname, url, lookup);
      if (route.kind === "not_found") return notFound();
      if (route.kind === "redirect") {
        return NextResponse.redirect(isProduction ? route.location : devLocation(route.location, url), 301);
      }
      if (hasPrefix(url.pathname, "/api") || hasPrefix(url.pathname, "/media")) return NextResponse.next();

      // Aperçu admin : le jeton reçu dans l'adresse est rangé dans un cookie, puis retiré de l'adresse.
      const secret = authSecret();
      const tokenInUrl = url.searchParams.get(PREVIEW_PARAM);
      if (tokenInUrl !== null) {
        const clean = url.clone();
        clean.searchParams.delete(PREVIEW_PARAM);
        if (!verifyPreviewToken(tokenInUrl, route.tenantId, secret)) return notFound();
        const response = NextResponse.redirect(clean, 307);
        response.cookies.set(PREVIEW_COOKIE, tokenInUrl, {
          httpOnly: true,
          secure: isProduction,
          sameSite: "lax",
          path: "/",
          maxAge: PREVIEW_TTL_SECONDS,
        });
        return response;
      }
      const preview = verifyPreviewToken(request.cookies.get(PREVIEW_COOKIE)?.value, route.tenantId, secret);
      if (route.previewOnly && !preview) return notFound();

      const target = url.clone();
      // sitemap.xml et robots.txt ont une adresse interne dédiée.
      const internalPath = INTERNAL_PATHS[url.pathname] ?? (url.pathname === "/" ? "" : url.pathname);
      target.pathname = `${SITES_PREFIX}/${route.tenantId}${internalPath}`;
      const headers = new Headers(request.headers);
      // Jamais transmis tel quel par le visiteur : seul le proxy le pose.
      headers.delete(PREVIEW_HEADER);
      if (preview) headers.set(PREVIEW_HEADER, "1");
      return NextResponse.rewrite(target, { request: { headers } });
    }
  }
}

/** Lien de parrainage (?parrain=…) : le code est retenu jusqu'à la commande. */
function rememberReferral(url: URL, response: NextResponse): NextResponse {
  const code = url.searchParams.get(REFERRAL_PARAM);
  if (isReferralCode(code)) {
    response.cookies.set(REFERRAL_COOKIE, code, {
      httpOnly: true,
      sameSite: "lax",
      secure: url.protocol === "https:",
      path: "/",
      maxAge: REFERRAL_COOKIE_DAYS * 24 * 3600,
    });
  }
  return response;
}

/** En développement, nom.horaneo.com devient nom.localhost:<port>. */
function devLocation(location: string, url: URL): string {
  const target = new URL(location);
  target.protocol = url.protocol;
  target.port = url.port;
  if (target.hostname.endsWith(`.${settings.MAIN_DOMAIN}`)) {
    target.hostname = `${target.hostname.slice(0, -settings.MAIN_DOMAIN.length)}localhost`;
  }
  return target.toString();
}

export const config = {
  // Tout sauf les fichiers techniques de Next.js et les fichiers avec extension.
  // Plus sitemap.xml et robots.txt, propres à chaque site client.
  // Les adresses internes (/sites, /platform-seo) passent toujours par le proxy, même avec
  // un point : elles ne doivent jamais être servies directement.
  matcher: [
    "/((?!_next|_vercel|.*\\..*).*)",
    "/sitemap.xml",
    "/robots.txt",
    "/sites/:path*",
    "/platform-seo/:path*",
  ],
};
