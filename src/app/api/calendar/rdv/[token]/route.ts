import { eq } from "drizzle-orm";
import { env, publicAppUrl } from "@/config/env";
import { withTenant } from "@/db/access";
import { tenants } from "@/db/schema";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { appointmentIcsEvent } from "@/lib/calendar/appointment-event";
import { readCalendarEventToken } from "@/lib/calendar/feed-token";
import { buildIcs } from "@/lib/calendar/ics";
import { getAppointmentDetail } from "@/modules/agenda/queries";

/**
 * « Ajouter à mon agenda » : un rendez-vous seul, au format iCalendar, par un lien signé et
 * limité dans le temps. Il s'ouvre hors de l'espace pro installé sur l'écran d'accueil (où les
 * fichiers d'agenda sont ignorés) : Safari propose alors de l'ajouter au Calendrier.
 */
export const dynamic = "force-dynamic";

const notFound = () => new Response("Not found", { status: 404 });

export async function GET(_request: Request, { params }: RouteContext<"/api/calendar/rdv/[token]">) {
  const token = readCalendarEventToken((await params).token);
  if (!token) return notFound();
  const loaded = await withTenant(
    token.tenantId,
    async (tx) => {
      const [tenant] = await tx
        .select({ country: tenants.country, locale: tenants.defaultLocale })
        .from(tenants)
        .where(eq(tenants.id, token.tenantId));
      if (!tenant) return null;
      const locale = resolveLocale(tenant.locale);
      const item = await getAppointmentDetail(tx, token.tenantId, token.appointmentId, locale);
      return item && { item, locale, country: tenant.country };
    },
    undefined,
    token.businessId,
  ).catch(() => null);
  if (!loaded) return notFound();
  const config = env();
  const t = await getTranslator(loaded.locale);
  const link = `${publicAppUrl()}/${loaded.locale}/espace/${token.tenantId}/rendez-vous/${token.appointmentId}`;
  const ics = buildIcs({
    name: config.PRODUCT_NAME,
    productId: config.PRODUCT_NAME,
    single: true,
    events: [
      appointmentIcsEvent(loaded.item, {
        t: (key, values) => t(`manager.calendarFeed.ics.${key}`, values),
        link,
        domain: config.MAIN_DOMAIN,
        country: loaded.country,
      }),
    ],
  });
  return new Response(ics, {
    headers: {
      "content-type": "text/calendar; charset=utf-8",
      "content-disposition": 'inline; filename="rendez-vous.ics"',
      "cache-control": "no-store",
    },
  });
}
