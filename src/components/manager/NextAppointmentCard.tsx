import { Link } from "@/i18n/navigation";

const ICONS = {
  call: "M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z",
  sms: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",
};

function Icon({ d }: { d: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-[18px] shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={d} />
    </svg>
  );
}

/**
 * Accueil : le prochain rendez-vous du jour mis en avant (qui arrive, quand), avec de quoi
 * appeler ou écrire à la cliente en un toucher (retard, question).
 */
export function NextAppointmentCard({
  when,
  time,
  name,
  services,
  staff,
  phone,
  href,
  labels,
}: {
  /** « Dans 25 min », « À 14:30 », « En cours ». */
  when: string;
  /** « 10:45 – 11:45 ». */
  time: string;
  name: string;
  services: string;
  staff: string | null;
  phone: string | null;
  href: string;
  labels: { title: string; call: string; sms: string; open: string };
}) {
  const button =
    "inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-4 text-[0.9375rem] font-medium transition sm:flex-none";
  return (
    <section
      aria-labelledby="prochain-rdv"
      className="rounded-[1.25rem] bg-night p-5 text-white shadow-[0_18px_40px_-24px_rgba(15,24,48,.6)] sm:p-6"
    >
      <p className="flex flex-wrap items-center gap-2 text-[0.8125rem] font-medium uppercase tracking-[0.08em] text-white/70">
        <span id="prochain-rdv">{labels.title}</span>
        <span className="rounded-full bg-white/15 px-2.5 py-0.5 normal-case tracking-normal text-white">
          {when}
        </span>
      </p>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate font-display text-[1.5rem] font-semibold leading-tight">{name}</p>
          <p className="mt-1 text-white/80">
            <span className="tabular-nums">{time}</span> · {services}
            {staff ? ` · ${staff}` : ""}
          </p>
        </div>
        <div className="flex w-full gap-2 sm:w-auto">
          {phone && (
            <>
              <a href={`tel:${phone}`} className={`${button} bg-white text-night hover:bg-white/90`}>
                <Icon d={ICONS.call} />
                {labels.call}
              </a>
              <a href={`sms:${phone}`} className={`${button} bg-white/15 text-white hover:bg-white/25`}>
                <Icon d={ICONS.sms} />
                {labels.sms}
              </a>
            </>
          )}
          <Link href={href} className={`${button} bg-white/15 text-white hover:bg-white/25`}>
            {labels.open}
          </Link>
        </div>
      </div>
    </section>
  );
}
