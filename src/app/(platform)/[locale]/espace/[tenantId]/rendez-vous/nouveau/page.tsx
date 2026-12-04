import { eq } from "drizzle-orm";
import { getTranslations } from "next-intl/server";
import { ManualAppointmentForm } from "@/components/manager/ManualAppointmentForm";
import { ui } from "@/components/ui/styles";
import { customers, serviceCategories } from "@/db/schema";
import { closedWeekdays } from "@/modules/agenda/queries";
import { pickLocalized } from "@/i18n/locales";
import { managerPage } from "@/lib/manager/page";
import { agendaStaffFilter } from "@/modules/team/access";
import { loadBookingContext } from "@/modules/booking/availability";
import { DATE_PATTERN, utcToLocal } from "@/modules/booking/time";

/** Nouveau rendez-vous ajouté à la main. Paramètres facultatifs : date, heure, membre, cliente. */
export default async function NewAppointmentPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/rendez-vous/nouveau">) {
  const page = await managerPage(params, "agenda");
  const query = await searchParams;
  const t = await getTranslations("manager.manual");
  const value = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const customerId = value("cliente");
  const { context, categories, customer, closed } = await page.db(async (tx) => {
    const context = await loadBookingContext(tx, page.tenantId);
    return {
      context,
      // Jours de fermeture : marqués « Fermé » dans le choix du jour.
      closed: await closedWeekdays(tx, context.business.id),
      categories: await tx
        .select({ id: serviceCategories.id, name: serviceCategories.name })
        .from(serviceCategories),
      customer:
        customerId && /^[0-9a-f-]{36}$/i.test(customerId)
          ? (await tx.select().from(customers).where(eq(customers.id, customerId)))[0]
          : undefined,
    };
  });
  const ownStaff = agendaStaffFilter(page.space);
  const now = utcToLocal(new Date(), page.tenant.timezone);
  const date = value("date") && DATE_PATTERN.test(value("date")!) ? value("date")! : now.date;
  const time = value("heure") && /^\d{2}:\d{2}$/.test(value("heure")!) ? value("heure")! : "09:00";

  return (
    <div className="space-y-4">
      <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
        {t("title")}
      </h1>
      <div className={ui.card}>
        <ManualAppointmentForm
          tenantId={page.tenantId}
          services={context.services.map((service) => ({
            id: service.id,
            name: pickLocalized(service.name, page.locale),
            durationMinutes: service.durationMinutes,
            category: (() => {
              const category = categories.find((item) => item.id === service.categoryId);
              return category ? pickLocalized(category.name, page.locale) : null;
            })(),
          }))}
          // Collaborateur limité à son agenda : lui seul.
          staff={context.staff
            .filter((member) => !ownStaff || member.id === ownStaff)
            .map((member) => ({
              id: member.id,
              name: member.name,
              serviceIds: member.serviceIds,
            }))}
          defaults={{
            today: now.date,
            closedWeekdays: closed,
            date,
            time,
            timeChosen: time === value("heure"),
            staffId: value("membre") ?? null,
            customer: customer
              ? { id: customer.id, name: [customer.firstName, customer.lastName].filter(Boolean).join(" ") }
              : null,
          }}
        />
      </div>
    </div>
  );
}
