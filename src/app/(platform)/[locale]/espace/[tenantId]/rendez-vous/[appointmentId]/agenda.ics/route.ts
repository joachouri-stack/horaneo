import { env, publicAppUrl } from "@/config/env";
import { getTranslator, resolveLocale } from "@/i18n/translator";
import { appointmentIcsEvent } from "@/lib/calendar/appointment-event";
import { buildIcs } from "@/lib/calendar/ics";
import { agendaStaffFilter } from "@/modules/team/access";
import { loadManagerTenant, managerQuery } from "@/lib/manager/access";
import { getAppointmentDetail } from "@/modules/agenda/queries";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * « Ajouter à mon agenda » : un rendez-vous seul, au format iCalendar. Le téléphone propose
 * aussitôt de l'ajouter à son agenda (iPhone : Calendrier ; Android : l'application d'agenda).
 */
export async function GET(
  _request: Request,
  context: RouteContext<"/[locale]/espace/[tenantId]/rendez-vous/[appointmentId]/agenda.ics">,
) {
  const { locale: rawLocale, tenantId, appointmentId } = await context.params;
  if (!UUID.test(tenantId) || !UUID.test(appointmentId)) return new Response(null, { status: 404 });
  const locale = resolveLocale(rawLocale);
  let loaded;
  try {
    loaded = await managerQuery(tenantId, "agenda", async (tx, { space }) => {
      const item = await getAppointmentDetail(tx, tenantId, appointmentId, locale);
      // Collaborateur limité à son agenda : les rendez-vous des autres n'existent pas pour lui.
      const own = agendaStaffFilter(space);
      if (!item || (own && item.staffId !== own)) return null;
      const tenant = await loadManagerTenant(tx, tenantId);
      return tenant && { item, country: tenant.country };
    });
  } catch {
    return new Response(null, { status: 404 });
  }
  if (!loaded) return new Response(null, { status: 404 });
  const config = env();
  const t = await getTranslator(locale);
  const link = `${publicAppUrl()}/${locale}/espace/${tenantId}/rendez-vous/${appointmentId}`;
  const ics = buildIcs({
    name: config.PRODUCT_NAME,
    productId: config.PRODUCT_NAME,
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
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="rendez-vous.ics"',
      "Cache-Control": "no-store",
    },
  });
}
