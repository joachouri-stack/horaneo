"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  createManualAction,
  freeSlotsAction,
  searchCustomersAction,
} from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import { ActionForm } from "@/components/admin/ActionForm";
import { formatPhone } from "@/modules/phone";
import { isoWeekday } from "@/modules/booking/time";
import { DayStrip } from "@/components/manager/DayStrip";
import { FreeSlotPicker } from "@/components/manager/FreeSlotPicker";
import { ui } from "@/components/ui/styles";
import { REPEAT_MONTHS, REPEAT_WEEKS, seriesDates } from "@/modules/agenda/series";
import { birthMonthNames } from "@/modules/customers/birthday";

type Props = {
  tenantId: string;
  /** `category` : nom de la catégorie (les prestations sont regroupées par catégorie). */
  services: { id: string; name: string; durationMinutes: number; category: string | null }[];
  staff: { id: string; name: string; serviceIds: string[] }[];
  defaults: {
    /** Aujourd'hui dans le fuseau de l'établissement (AAAA-MM-JJ). */
    today: string;
    /** Jours de fermeture habituels (1 = lundi … 7 = dimanche). */
    closedWeekdays: number[];
    date: string;
    time: string;
    /** Heure choisie dans l'agenda : on la garde même si elle n'est pas dans les créneaux libres. */
    timeChosen?: boolean;
    staffId: string | null;
    customer: { id: string; name: string } | null;
  };
};

type Found = { id: string; firstName: string; lastName: string | null; phone: string | null };

/** Créneaux libres rangés par moment de la journée (heure de début). */

/** Recherche sans tenir compte des accents ni des majuscules. */
const fold = (value: string) =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/**
 * Ajout d'un rendez-vous à la main (appel, passage), en trois étapes sur téléphone :
 * la cliente (recherche d'abord), les prestations (par catégorie), puis un créneau libre à toucher.
 */
export function ManualAppointmentForm({ tenantId, services, staff, defaults }: Props) {
  const t = useTranslations("manager.manual");
  const tCustomers = useTranslations("manager.customers");
  const locale = useLocale();
  // Une seule prestation au catalogue : déjà choisie.
  const [serviceIds, setServiceIds] = useState<string[]>(services.length === 1 ? [services[0].id] : []);
  const eligible = staff.filter((member) => serviceIds.every((id) => member.serviceIds.includes(id)));
  // Membres qui s'occupent du client : un seul le plus souvent, plusieurs si chacun fait une prestation.
  const [team, setTeam] = useState<string[]>(defaults.staffId ? [defaults.staffId] : []);
  const [date, setDate] = useState(defaults.date);
  // Les 14 jours à partir d'aujourd'hui (fuseau de l'établissement), en une bande qui défile ;
  // une date plus loin : « Autre date ».
  // Aucune heure tant qu'elle n'est pas touchée (sauf heure venue de l'agenda) : pas d'heure cachée.
  const [time, setTime] = useState(defaults.timeChosen ? defaults.time : "");
  // Heure saisie à la main (ou venue de l'agenda) : gardée même hors des créneaux libres.
  const [manualTime, setManualTime] = useState(Boolean(defaults.timeChosen));
  const [free, setFree] = useState<string[] | null>(null);
  const [mode, setMode] = useState<"existing" | "new">("existing");
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  // Recherche terminée pour ce texte (pour dire « aucun client » seulement une fois la réponse reçue).
  const [searched, setSearched] = useState("");
  // Prénom proposé quand la cliente cherchée n'existe pas encore.
  const [newFirstName, setNewFirstName] = useState("");
  const [customer, setCustomer] = useState<{ id: string; name: string } | null>(defaults.customer);
  // Nom tapé dans la recherche (pas un numéro) : prénom, puis le reste comme nom.
  const typedWords = /\d/.test(query) ? [] : query.trim().split(/\s+/).filter(Boolean);
  const typedName = { first: typedWords[0] ?? "", last: typedWords.slice(1).join(" ") };
  const [serviceQuery, setServiceQuery] = useState("");
  // Liste des prestations repliée dès qu'une est choisie (fiche courte) ; « Ajouter » la rouvre.
  const [pickingServices, setPickingServices] = useState(services.length !== 1);
  // Membre choisi (bouton « + » de sa colonne, ou pastille) : gardé tel quel. Sans choix, le premier
  // membre qui fait les prestations choisies, sinon le premier de l'équipe.
  const validTeam = team.filter((id) => staff.some((member) => member.id === id));
  const effectiveStaff = validTeam[0] ?? eligible[0]?.id ?? staff[0]?.id ?? "";
  const chosenTeam = validTeam.length > 0 ? validTeam : effectiveStaff ? [effectiveStaff] : [];
  // Pastille touchée : ajoutée à l'équipe du rendez-vous, ou retirée (il en reste toujours une).
  const toggleMember = (id: string) =>
    setTeam(
      chosenTeam.includes(id)
        ? chosenTeam.length > 1
          ? chosenTeam.filter((value) => value !== id)
          : chosenTeam
        : [...chosenTeam, id],
    );
  // Plusieurs membres : chaque prestation est faite par l'un d'eux, à la suite. Par défaut, la 1re
  // prestation au 1er membre touché, la 2e au 2e, etc. ; modifiable prestation par prestation.
  const [assigned, setAssigned] = useState<Record<string, string>>({});
  // Répéter (client régulier) : toutes les N semaines (0 : une seule fois) pendant M mois.
  const [repeatWeeks, setRepeatWeeks] = useState(0);
  const [repeatMonths, setRepeatMonths] = useState<number>(2);
  const series = repeatWeeks > 0 ? seriesDates(date, repeatWeeks, repeatMonths) : [date];
  const severalMembers = chosenTeam.length > 1;
  const staffOf = (serviceId: string) => {
    if (!severalMembers) return chosenTeam[0] ?? "";
    if (chosenTeam.includes(assigned[serviceId])) return assigned[serviceId];
    return chosenTeam[Math.min(Math.max(serviceIds.indexOf(serviceId), 0), chosenTeam.length - 1)];
  };
  const staffPlan = serviceIds.map(staffOf);
  const multi = new Set(staffPlan).size > 1;
  const planKey = multi ? staffPlan.join(",") : "";
  const nameOf = (id: string) => staff.find((member) => member.id === id)?.name ?? "";
  // Prestations choisies que leur membre n'a pas dans sa fiche (ajout possible quand même).
  const missingForStaff = serviceIds.filter(
    (id) => !staff.find((member) => member.id === staffOf(id))?.serviceIds.includes(id),
  );

  useEffect(() => {
    if (serviceIds.length === 0 || !effectiveStaff || !date) return;
    let cancelled = false;
    const plan = planKey ? planKey.split(",") : undefined;
    void freeSlotsAction(tenantId, serviceIds, effectiveStaff, date, plan).then((times) => {
      if (cancelled) return;
      setFree(times);
      // L'heure touchée n'est plus libre (autre jour, autre membre) : à choisir de nouveau.
      if (!manualTime) setTime((current) => (times.includes(current) ? current : ""));
    });
    return () => {
      cancelled = true;
    };
  }, [tenantId, serviceIds, effectiveStaff, date, manualTime, planKey]);

  useEffect(() => {
    if (mode !== "existing" || query.trim().length < 2) return;
    const timer = setTimeout(
      () =>
        void searchCustomersAction(tenantId, query).then((rows) => {
          setFound(rows);
          setSearched(query);
        }),
      250,
    );
    return () => clearTimeout(timer);
  }, [tenantId, query, mode]);

  // Prestations regroupées par catégorie, dans l'ordre du catalogue ; la recherche filtre la liste.
  const needle = fold(serviceQuery.trim());
  const groups: { name: string | null; items: Props["services"] }[] = [];
  for (const service of services) {
    if (needle && !fold(`${service.name} ${service.category ?? ""}`).includes(needle)) continue;
    const group = groups.find((item) => item.name === service.category);
    if (group) group.items.push(service);
    else groups.push({ name: service.category, items: [service] });
  }
  const selected = services.filter((service) => serviceIds.includes(service.id));
  // Dans l'ordre où elles ont été touchées : c'est l'ordre où elles seront faites.
  const inOrder = serviceIds
    .map((id) => services.find((service) => service.id === id))
    .filter((service) => service !== undefined);
  // La liste reste en place quand on touche une prestation : la page ne bouge pas.
  const toggle = (id: string, checked: boolean) => {
    setServiceIds(checked ? [...serviceIds, id] : serviceIds.filter((value) => value !== id));
    if (checked) {
      setPickingServices(false);
      setServiceQuery("");
    }
  };
  /** Durée lisible : « 45 min », « 1 h », « 1 h 10 ». */
  const duration = (minutes: number) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return h === 0 ? t("durationM", { m }) : m === 0 ? t("durationH", { h }) : t("durationHM", { h, m });
  };

  /** « mardi 1 décembre » : date du récapitulatif. */
  const longDate = (day: string) =>
    new Intl.DateTimeFormat(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }).format(new Date(`${day}T12:00:00Z`));
  const totalMinutes = selected.reduce((sum, service) => sum + service.durationMinutes, 0);
  const staffName = staff.find((member) => member.id === effectiveStaff)?.name ?? "";
  const pill =
    "min-h-11 rounded-full border-2 border-navy/15 px-4 font-semibold text-night first-letter:uppercase aria-pressed:border-navy aria-pressed:bg-navy aria-pressed:text-white";

  const chip =
    "relative cursor-pointer rounded-[var(--radius-card)] border-2 px-4 py-3 has-[:checked]:border-navy has-[:checked]:bg-navy has-[:checked]:text-white";
  const step = "flex items-center gap-2 text-lg font-semibold text-night";
  const number =
    "flex size-7 shrink-0 items-center justify-center rounded-full bg-navy text-sm font-semibold text-white";

  return (
    <ActionForm
      action={createManualAction}
      submitLabel={t("submit")}
      className="space-y-8"
      stickySubmit
      stickyBottomClass="bottom-[calc(4rem+1px+env(safe-area-inset-bottom))] lg:bottom-0"
    >
      <input type="hidden" name="tenantId" value={tenantId} />
      {/* Ordinateur : la fiche à gauche, le résumé de ce qui va être enregistré à droite. */}
      <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_17rem] lg:items-start lg:gap-8">
        <div className="min-w-0 space-y-8">
          {/* 1. La cliente : le plus souvent déjà connue, on la cherche d'abord. */}
          <fieldset className="min-w-0 space-y-3">
            <legend className={step}>
              <span className={number}>1</span>
              {t("customer")}
            </legend>
            {mode === "existing" ? (
              <div className="space-y-2">
                {customer && <input type="hidden" name="customerId" value={customer.id} />}
                {/*
              Nom tapé sans client correspondant : un nouveau client est créé avec ce nom. S'il y en a
              dans la liste, il faut en toucher un (ou « Créer ») : pas de doublon par mégarde.
            */}
                {!customer && typedName.first && searched === query && found.length === 0 && (
                  <>
                    <input type="hidden" name="firstName" value={typedName.first} />
                    <input type="hidden" name="lastName" value={typedName.last} />
                  </>
                )}
                <label htmlFor="m-search" className="sr-only">
                  {t("search")}
                </label>
                <input
                  id="m-search"
                  type="search"
                  placeholder={t("search")}
                  value={customer ? customer.name : query}
                  onChange={(event) => {
                    setCustomer(null);
                    setQuery(event.target.value);
                  }}
                  className={`${ui.input} ${customer ? "border-navy font-semibold" : ""}`}
                />
                {!customer && query.trim().length >= 2 && found.length > 0 && (
                  <ul className="divide-y divide-navy/10 rounded-[var(--radius-card)] border border-navy/10 bg-white">
                    {found.map((item) => (
                      <li key={item.id}>
                        <button
                          type="button"
                          onClick={() =>
                            setCustomer({
                              id: item.id,
                              name: [item.firstName, item.lastName].filter(Boolean).join(" "),
                            })
                          }
                          className="block min-h-11 w-full px-4 py-3 text-left hover:bg-mist-50"
                        >
                          <span className="font-semibold">
                            {[item.firstName, item.lastName].filter(Boolean).join(" ")}
                          </span>
                          {item.phone && (
                            <span className="ml-2 text-sm text-ink/70">{formatPhone(item.phone)}</span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {!customer && query.trim().length >= 2 && searched === query && (
                  <p className="text-sm text-ink/70">
                    {found.length > 0
                      ? t("tapToChooseOrNew", { name: query.trim() })
                      : typedName.first
                        ? t("willCreate", { name: query.trim() })
                        : t("noCustomerFound", { name: query.trim() })}
                  </p>
                )}
                {!customer && query.trim().length >= 2 && searched === query ? (
                  <button
                    type="button"
                    onClick={() => {
                      setNewFirstName(query.trim());
                      setMode("new");
                    }}
                    className="inline-flex min-h-11 items-center font-semibold text-night underline"
                  >
                    + {t("createCustomer", { name: query.trim() })}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomer(null);
                      setNewFirstName("");
                      setMode("new");
                    }}
                    className="inline-flex min-h-11 items-center font-semibold text-night underline"
                  >
                    + {t("newCustomer")}
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {(["firstName", "lastName", "phone", "email"] as const).map((field) => (
                    <div key={field}>
                      <label htmlFor={`m-${field}`} className={ui.label}>
                        {t(field)}
                      </label>
                      <input
                        id={`m-${field}`}
                        name={field}
                        type={field === "email" ? "email" : field === "phone" ? "tel" : "text"}
                        autoComplete="off"
                        required={field === "firstName"}
                        defaultValue={field === "firstName" ? newFirstName : undefined}
                        className={ui.input}
                      />
                    </div>
                  ))}
                </div>
                {/* Anniversaire (jour et mois, sans l'année) : facultatif, pour l'offre anniversaire. */}
                <fieldset>
                  <legend className={ui.label}>{tCustomers("birthday")}</legend>
                  <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-3">
                    <label htmlFor="m-birthDay" className="sr-only">
                      {tCustomers("birthdayDay")}
                    </label>
                    <select id="m-birthDay" name="birthDay" defaultValue="" className={ui.input}>
                      <option value="">{tCustomers("birthdayDay")}</option>
                      {Array.from({ length: 31 }, (_, i) => (
                        <option key={i + 1} value={i + 1}>
                          {i + 1}
                        </option>
                      ))}
                    </select>
                    <label htmlFor="m-birthMonth" className="sr-only">
                      {tCustomers("birthdayMonth")}
                    </label>
                    <select id="m-birthMonth" name="birthMonth" defaultValue="" className={ui.input}>
                      <option value="">{tCustomers("birthdayMonth")}</option>
                      {birthMonthNames(locale).map((item) => (
                        <option key={item.month} value={item.month}>
                          {item.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <p className="mt-1 text-sm text-ink/70">{tCustomers("birthdayHint")}</p>
                </fieldset>
                <button
                  type="button"
                  onClick={() => setMode("existing")}
                  className="inline-flex min-h-11 items-center font-semibold text-night underline"
                >
                  {t("searchExisting")}
                </button>
              </div>
            )}
          </fieldset>

          {/* 2. Les prestations, regroupées par catégorie, avec une recherche. */}
          <fieldset className="min-w-0 space-y-3">
            <legend className={step}>
              <span className={number}>2</span>
              {t("services")}
            </legend>
            {/* Prestations choisies (liste repliée) : retirer, ou en ajouter une autre. */}
            {!pickingServices && inOrder.length > 0 && (
              <div className="space-y-2">
                <ul className="divide-y divide-hairline rounded-[var(--radius-card)] border border-hairline bg-white">
                  {inOrder.map((service) => (
                    <li key={service.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
                      <span aria-hidden="true" className="text-accent">
                        ✓
                      </span>
                      <span className="min-w-0 flex-1 font-semibold text-night">{service.name}</span>
                      <span className="shrink-0 text-sm text-ink/70">
                        {duration(service.durationMinutes)}
                      </span>
                      {services.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = serviceIds.filter((value) => value !== service.id);
                            setServiceIds(next);
                            if (next.length === 0) setPickingServices(true);
                          }}
                          aria-label={t("removeService", { name: service.name })}
                          className="flex size-9 shrink-0 items-center justify-center rounded-full text-ink-soft transition hover:bg-mist-50 hover:text-danger"
                        >
                          <span aria-hidden="true">✕</span>
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
                {services.length > serviceIds.length && (
                  <button
                    type="button"
                    onClick={() => setPickingServices(true)}
                    className="inline-flex min-h-11 items-center font-semibold text-night underline"
                  >
                    + {t("addService")}
                  </button>
                )}
              </div>
            )}
            <div className={pickingServices || inOrder.length === 0 ? "space-y-3" : "hidden"}>
              {services.length > 6 && (
                <>
                  <label htmlFor="m-service-search" className="sr-only">
                    {t("searchService")}
                  </label>
                  <input
                    id="m-service-search"
                    type="search"
                    placeholder={t("searchService")}
                    value={serviceQuery}
                    onChange={(event) => setServiceQuery(event.target.value)}
                    className={ui.input}
                  />
                </>
              )}
              {groups.map((group) => (
                <div key={group.name ?? "other"} className="space-y-2">
                  {group.name && (
                    <p className="text-sm font-semibold tracking-wide text-ink/70 uppercase">{group.name}</p>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    {group.items.map((service) => (
                      <label key={service.id} className={`${chip} flex justify-between gap-2 border-navy/15`}>
                        <input
                          type="checkbox"
                          checked={serviceIds.includes(service.id)}
                          onChange={(event) => toggle(service.id, event.target.checked)}
                          className="sr-only"
                        />
                        <span className="font-semibold">
                          {serviceIds.includes(service.id) && <span aria-hidden="true">✓ </span>}
                          {service.name}
                        </span>
                        <span className="shrink-0 text-sm whitespace-nowrap opacity-80">
                          {duration(service.durationMinutes)}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              {inOrder.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPickingServices(false)}
                  className="inline-flex min-h-11 items-center font-semibold text-night underline"
                >
                  {t("closeServices")}
                </button>
              )}
            </div>
            {/* Prestations choisies, envoyées même quand la recherche les masque. */}
            {serviceIds.map((id) => (
              <input key={id} type="hidden" name="serviceIds" value={id} />
            ))}
          </fieldset>

          {/* 3. Quand : la date, puis un créneau libre à toucher. */}
          <fieldset className="min-w-0 space-y-3">
            <legend className={step}>
              <span className={number}>3</span>
              {t("when")}
            </legend>
            {/* Avec qui : une pastille par membre ; on peut en toucher plusieurs. */}
            {staff.length > 1 ? (
              <div>
                <p className={ui.label}>{t("staff")}</p>
                <div className="flex flex-wrap gap-2">
                  {staff.map((member) => (
                    <button
                      key={member.id}
                      type="button"
                      onClick={() => toggleMember(member.id)}
                      aria-pressed={chosenTeam.includes(member.id)}
                      className={pill}
                    >
                      {member.name}
                    </button>
                  ))}
                </div>
                <p className="mt-1.5 text-sm text-ink/70">{t("pickSeveral")}</p>
              </div>
            ) : (
              staff.length === 1 && (
                <p className="text-sm text-ink/70">{t("withStaff", { name: staff[0].name })}</p>
              )
            )}
            {/* Plusieurs membres : qui fait chaque prestation, à la suite. */}
            {severalMembers &&
              (serviceIds.length < 2 ? (
                <p className="rounded-xl bg-mist-50 px-3 py-2 text-sm text-ink/80">{t("needMoreServices")}</p>
              ) : (
                <div className="space-y-3">
                  <p className={ui.label}>{t("splitTitle")}</p>
                  {inOrder.map((service, index) => (
                    <div key={service.id} className="rounded-xl border border-hairline p-3">
                      <p className="mb-2 text-sm font-semibold text-night">
                        {index > 0 && <span className="font-normal text-ink/70">{t("then")} </span>}
                        {service.name}{" "}
                        <span className="font-normal text-ink/70">· {duration(service.durationMinutes)}</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {chosenTeam.map((memberId) => (
                          <button
                            key={memberId}
                            type="button"
                            onClick={() => setAssigned({ ...assigned, [service.id]: memberId })}
                            aria-pressed={staffOf(service.id) === memberId}
                            className={pill}
                          >
                            {nameOf(memberId)}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            <input type="hidden" name="staffId" value={staffPlan[0] ?? effectiveStaff} />
            {multi &&
              staffPlan.map((id, index) => <input key={index} type="hidden" name="staffPlan" value={id} />)}
            {missingForStaff.length > 0 && (
              <p className="rounded-xl bg-mist-50 px-3 py-2 text-sm text-ink/80">
                {[...new Set(missingForStaff.map(staffOf))].map((memberId) => (
                  <span key={memberId} className="block">
                    {t("notInStaffServices", {
                      name: nameOf(memberId),
                      services: services
                        .filter(
                          (service) =>
                            missingForStaff.includes(service.id) && staffOf(service.id) === memberId,
                        )
                        .map((service) => service.name)
                        .join(", "),
                    })}
                  </span>
                ))}
              </p>
            )}
            {/* Quel jour : une bande des 14 prochains jours qui défile, ou une autre date au calendrier. */}
            <DayStrip
              name="date"
              id="m-date"
              label={t("date")}
              from={defaults.today}
              today={defaults.today}
              value={date}
              onChange={setDate}
              closedWeekdays={defaults.closedWeekdays}
            />
            <input type="hidden" name="time" value={time} />
            {serviceIds.length === 0 ? (
              <p className="text-sm text-ink/70">{t("pickServicesFirst")}</p>
            ) : (
              free !== null && (
                <div>
                  <p className="mb-2 text-sm font-semibold text-night">{t("freeSlots")}</p>
                  {free.length === 0 ? (
                    <p className="text-sm text-ink/70">
                      {defaults.closedWeekdays.includes(isoWeekday(date))
                        ? t("closedDayHint")
                        : t("noFreeSlots")}
                    </p>
                  ) : (
                    <FreeSlotPicker
                      free={free}
                      time={time}
                      onPick={(slot) => {
                        setTime(slot);
                        setManualTime(false);
                      }}
                    />
                  )}
                </div>
              )
            )}
            {/* Heure à la main, toujours possible : hors créneaux libres, ou avant d'avoir la liste. */}
            <div className="max-w-56">
              <label htmlFor="m-time" className={ui.label}>
                {free !== null && free.length > 0 ? t("otherTime") : t("time")}
              </label>
              <input
                id="m-time"
                type="time"
                step={300}
                value={manualTime ? time : ""}
                onChange={(event) => {
                  setTime(event.target.value);
                  setManualTime(Boolean(event.target.value));
                }}
                className={ui.input}
              />
            </div>
            {/* Répéter : même jour de la semaine, même heure, pour un client régulier. */}
            <div>
              <p className={ui.label}>{t("repeat")}</p>
              <div className="flex flex-wrap gap-2">
                {[0, ...REPEAT_WEEKS].map((weeks) => (
                  <button
                    key={weeks}
                    type="button"
                    onClick={() => setRepeatWeeks(weeks)}
                    aria-pressed={repeatWeeks === weeks}
                    className={pill}
                  >
                    {weeks === 0 ? t("repeatOnce") : t("repeatEvery", { weeks })}
                  </button>
                ))}
              </div>
              {repeatWeeks > 0 && (
                <div className="mt-3">
                  <p className={ui.label}>{t("repeatFor")}</p>
                  <div className="flex flex-wrap gap-2">
                    {REPEAT_MONTHS.map((months) => (
                      <button
                        key={months}
                        type="button"
                        onClick={() => setRepeatMonths(months)}
                        aria-pressed={repeatMonths === months}
                        className={pill}
                      >
                        {t("repeatMonths", { months })}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 rounded-xl bg-mist-50 px-3 py-2 text-sm text-ink/80">
                    {t("repeatPreview", { count: series.length, last: longDate(series.at(-1) ?? date) })}
                  </p>
                  <input type="hidden" name="repeatWeeks" value={repeatWeeks} />
                  <input type="hidden" name="repeatMonths" value={repeatMonths} />
                </div>
              )}
            </div>
          </fieldset>

          <details>
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-night underline">
              {t("addNote")}
            </summary>
            <div className="mt-2">
              <label htmlFor="m-note" className={ui.label}>
                {t("note")}
              </label>
              <textarea id="m-note" name="internalNote" rows={2} className={ui.input} />
            </div>
          </details>
        </div>
        {/* Résumé (ordinateur) : toujours en vue pendant qu'on remplit la fiche. */}
        <aside
          aria-label={t("summary.title")}
          className="hidden rounded-[var(--radius-card)] border border-hairline bg-mist-50 p-5 lg:sticky lg:top-6 lg:block"
        >
          <p className="font-display text-lg font-semibold text-night">{t("summary.title")}</p>
          <dl className="mt-3 space-y-3 text-[0.9375rem]">
            {(
              [
                [
                  "customer",
                  customer?.name ?? (mode === "existing" && typedName.first ? query.trim() : null),
                ],
                [
                  "services",
                  inOrder.length > 0
                    ? `${inOrder.map((service) => service.name).join(" + ")} · ${duration(totalMinutes)}`
                    : null,
                ],
                ["when", time ? `${longDate(date)} · ${time}` : null],
                ["staff", multi ? [...new Set(staffPlan)].map(nameOf).join(", ") : staffName || null],
              ] as const
            ).map(([key, value]) => (
              <div key={key}>
                <dt className="text-[0.8125rem] font-medium uppercase tracking-[0.06em] text-ink-soft">
                  {t(`summary.${key}`)}
                </dt>
                <dd className={value ? "font-semibold text-night first-letter:uppercase" : "text-ink/60"}>
                  {value ?? t("summary.toChoose")}
                </dd>
              </div>
            ))}
            {repeatWeeks > 0 && (
              <div>
                <dt className="text-[0.8125rem] font-medium uppercase tracking-[0.06em] text-ink-soft">
                  {t("repeat")}
                </dt>
                <dd className="font-semibold text-night">
                  {t("recapRepeat", { weeks: repeatWeeks, count: series.length })}
                </dd>
              </div>
            )}
          </dl>
        </aside>
      </div>

      {/* Récapitulatif juste au-dessus du bouton : ce qui va être enregistré, ou ce qu'il manque. */}
      <p
        role="status"
        className={`rounded-xl px-4 py-3 text-[0.9375rem] lg:hidden ${
          time && serviceIds.length > 0 ? "bg-accent-soft font-semibold text-night" : "bg-mist-50 text-ink/70"
        }`}
      >
        {serviceIds.length === 0
          ? t("recapNoService")
          : !time
            ? t("recapNoTime")
            : `${t(multi ? "recapMulti" : "recap", {
                date: longDate(date),
                time,
                name: staffName,
                duration: duration(totalMinutes),
                parts: inOrder
                  .map((service) =>
                    t("recapPart", { service: service.name, name: nameOf(staffOf(service.id)) }),
                  )
                  .join(t("recapThen")),
              })}${free !== null && !free.includes(time) ? ` ${t("recapOutsideSuffix")}` : ""}${
                repeatWeeks > 0 ? ` · ${t("recapRepeat", { weeks: repeatWeeks, count: series.length })}` : ""
              }`}
      </p>
    </ActionForm>
  );
}
