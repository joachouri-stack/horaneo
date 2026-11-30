import { formatPhone } from "@/modules/phone";
import type { IcsEvent } from "./ics";

/** Rendez-vous de l'agenda, tel que listAgenda le renvoie (champs utiles à l'agenda du téléphone). */
type AgendaEntry = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  updatedAt: Date;
  status: string;
  customerName: string;
  customerPhone: string | null;
  customerNote: string | null;
  services: string[];
  staffName: string;
};

type Translate = (key: "pending" | "noShow" | "with", values?: { name: string }) => string;

/**
 * Un rendez-vous écrit pour l'agenda du téléphone (lien d'abonnement, ou « Ajouter à mon agenda ») :
 * client et prestations en titre, membre, téléphone et lien vers la fiche en description.
 */
export function appointmentIcsEvent(
  a: AgendaEntry,
  options: { t: Translate; link: string; domain: string; country: string },
): IcsEvent {
  const state =
    a.status === "pending_payment"
      ? ` (${options.t("pending")})`
      : a.status === "no_show"
        ? ` (${options.t("noShow")})`
        : "";
  const services = a.services.join(" + ");
  return {
    uid: `${a.id}@${options.domain}`,
    start: a.startsAt,
    end: a.endsAt,
    updatedAt: a.updatedAt,
    summary: `${a.customerName}${services ? ` · ${services}` : ""}${state}`,
    description: [
      options.t("with", { name: a.staffName }),
      ...(a.customerPhone ? [formatPhone(a.customerPhone, options.country)] : []),
      ...(a.customerNote ? [a.customerNote] : []),
      options.link,
    ].join("\n"),
    url: options.link,
    status: a.status === "pending_payment" ? "TENTATIVE" : "CONFIRMED",
  };
}
