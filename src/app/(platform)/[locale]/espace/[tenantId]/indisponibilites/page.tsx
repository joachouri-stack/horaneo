import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { TimeOffForm } from "@/components/manager/TimeOffForm";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { managerPage } from "@/lib/manager/page";
import { agendaStaffFilter } from "@/modules/team/access";
import { loadBookingContext } from "@/modules/booking/availability";
import { utcToLocal } from "@/modules/booking/time";
import { listUpcomingTimeOff } from "@/modules/schedule/time-off";
import { deleteTimeOffAction } from "../actions";

const KINDS = ["block", "leave", "closure"] as const;

/** Congés, créneaux bloqués et fermetures. */
export default async function UnavailabilityPage({
  params,
  searchParams,
}: PageProps<"/[locale]/espace/[tenantId]/indisponibilites">) {
  const page = await managerPage(params, "agenda");
  const query = await searchParams;
  // Collaborateur limité à son agenda : ses propres absences, pas de fermeture de l'établissement.
  const ownStaff = agendaStaffFilter(page.space);
  const kinds = ownStaff ? KINDS.filter((value) => value !== "closure") : KINDS;
  const kind = kinds.find((value) => value === query.type) ?? "block";
  const t = await getTranslations("manager.unavailability");
  const tAgenda = await getTranslations("manager.agenda");
  const { staff, upcoming } = await page.db(async (tx) => {
    const all = {
      staff: (await loadBookingContext(tx, page.tenantId)).staff,
      upcoming: await listUpcomingTimeOff(tx, page.tenantId, new Date(), ownStaff),
    };
    return ownStaff
      ? {
          staff: all.staff.filter((member) => member.id === ownStaff),
          upcoming: all.upcoming.filter((item) => item.staffId === ownStaff),
        }
      : all;
  });
  const range = (start: Date, end: Date) => {
    const sameDay =
      utcToLocal(start, page.tenant.timezone).date ===
      utcToLocal(new Date(end.getTime() - 1), page.tenant.timezone).date;
    return sameDay
      ? `${page.fmt.short(start)} · ${page.fmt.time(start)} – ${page.fmt.time(end)}`
      : `${page.fmt.short(start)} → ${page.fmt.short(new Date(end.getTime() - 1))}`;
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-[1.75rem] font-semibold tracking-[-0.025em] text-night">
          {t("title")}
        </h1>
        <p className="mt-1 text-ink/70">{t("intro")}</p>
      </div>
      <div className="flex rounded-xl bg-[#eceff5] p-1">
        {kinds.map((value) => (
          <Link
            key={value}
            href={`${page.base}/indisponibilites?type=${value}`}
            aria-current={kind === value ? "page" : undefined}
            className="flex min-h-11 flex-1 items-center justify-center rounded-lg px-2 text-center text-sm font-medium text-ink-soft transition hover:text-night aria-[current=page]:bg-white aria-[current=page]:text-night aria-[current=page]:shadow-[0_1px_3px_rgba(15,24,48,.12)]"
          >
            {t(value)}
          </Link>
        ))}
      </div>
      <section className={ui.card}>
        <TimeOffForm
          key={kind}
          tenantId={page.tenantId}
          kind={kind}
          staff={staff}
          today={utcToLocal(new Date(), page.tenant.timezone).date}
          timeZone={page.tenant.timezone}
        />
      </section>
      <section aria-labelledby="a-venir" className="space-y-3">
        <h2 id="a-venir" className="text-lg font-semibold">
          {t("upcoming")}
        </h2>
        {upcoming.length === 0 ? (
          <p className="text-ink/70">{t("none")}</p>
        ) : (
          <ul className="space-y-2">
            {upcoming.map((item) => (
              <li
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-[var(--radius-card)] bg-white p-4 shadow-sm"
              >
                {/* Toucher la ligne ouvre l'indisponibilité pour la modifier. */}
                <Link href={`${page.base}/indisponibilites/${item.id}`} className="min-w-0 flex-1">
                  <span className="block font-semibold text-night">
                    {tAgenda(`timeOff.${item.kind}`)} · {item.staffName ?? t("everyone")}
                  </span>
                  <span className="block text-sm text-ink/70">
                    {range(item.startsAt, item.endsAt)}
                    {item.reason ? ` · ${item.reason}` : ""}
                  </span>
                </Link>
                <ActionForm
                  action={deleteTimeOffAction}
                  submitLabel={t("remove")}
                  confirm={t("removeConfirm")}
                  variant="danger"
                  className=""
                >
                  <Hidden values={{ tenantId: page.tenantId, id: item.id }} />
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
