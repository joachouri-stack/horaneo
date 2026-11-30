import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden, Section } from "@/components/admin/fields";
import { StaffFields, DEFAULT_COLOR } from "@/components/manager/TeamBoard";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { pickLocalized, type LocalizedText } from "@/i18n/locales";
import type { ActionResult } from "@/lib/actions/result";
import type { listServices } from "@/modules/catalog/services";
import type { listStaff } from "@/modules/team/staff";

type Action = (previous: ActionResult<unknown> | null, data: FormData) => Promise<ActionResult<unknown>>;

/**
 * Membres de l'équipe et prestations réalisées (espace admin) : bouton d'ajout en haut,
 * puis une ligne par membre, ouverte une à la fois. Mêmes champs que l'espace gérante
 * (prestations en pastilles, « Actif » en interrupteur, couleur et présentation repliées).
 */
export async function TeamEditor({
  tenantId,
  businessId,
  contentLocale,
  limit,
  staff,
  services,
  actions,
  memberHref,
  headingLevel,
}: {
  tenantId: string;
  /** Entreprise modifiée (espace admin, site à plusieurs entreprises). */
  businessId?: string;
  contentLocale: string;
  limit: number | null | undefined;
  staff: Awaited<ReturnType<typeof listStaff>>;
  services: Awaited<ReturnType<typeof listServices>>;
  actions: { save: Action; remove: Action };
  /** Lien vers la page des horaires d'un membre (espace gérante). */
  memberHref?: (staffId: string) => string;
  /** Niveau du titre principal : 1 quand l'éditeur forme toute la page (espace gérante). */
  headingLevel?: 1 | 2;
}) {
  const [t, tCommon, tManager] = await Promise.all([
    getTranslations("admin.tenant.team"),
    getTranslations("common"),
    getTranslations("manager.team"),
  ]);
  const text = (value: LocalizedText | null) => pickLocalized(value, contentLocale as "fr");
  const serviceName = (id: string) => {
    const service = services.find((item) => item.id === id);
    return service ? text(service.name) : null;
  };

  return (
    <Section
      title={t("title")}
      level={headingLevel}
      aside={
        limit !== null && limit !== undefined ? (
          <span className="text-sm text-ink/70">
            {t("quota", { used: staff.filter((member) => member.isActive).length, limit })}
          </span>
        ) : null
      }
    >
      {/* Nouveau membre : un bouton en haut, le formulaire s'ouvre au toucher. */}
      <details className="group mb-5">
        <summary
          className={`${ui.primaryButton} cursor-pointer list-none group-open:hidden sm:w-auto [&::-webkit-details-marker]:hidden`}
        >
          + {tManager("addMember")}
        </summary>
        <div className="rounded-xl border border-accent-line p-4">
          <h3 className="text-lg font-semibold text-night">{t("newMember")}</h3>
          <p className="mt-1 mb-4 text-sm text-ink/70">{t("hoursHint")}</p>
          <ActionForm action={actions.save} submitLabel={tCommon("add")} resetOnSuccess>
            {/* Un nouveau membre est actif : la case n'est proposée qu'en modification. */}
            <Hidden values={{ tenantId, businessId, isActive: "on" }} />
            <StaffFields
              prefix="new"
              member={{ name: "", bio: "", color: null, isActive: true, serviceIds: [] }}
              services={services}
              contentLocale={contentLocale}
            />
          </ActionForm>
        </div>
      </details>
      {staff.length === 0 && <p className="text-ink/70">{t("empty")}</p>}
      <ul className="space-y-2">
        {staff.map((member) => {
          const names = member.serviceIds.map(serviceName).filter((name) => name !== null);
          return (
            <li key={member.id}>
              <details
                name="membre"
                className="group rounded-xl border border-navy/10 bg-white open:border-accent-line"
              >
                <summary className="flex min-h-16 cursor-pointer list-none items-center gap-3 px-4 py-2 [&::-webkit-details-marker]:hidden">
                  <span
                    aria-hidden="true"
                    className="inline-block h-4 w-4 shrink-0 rounded-full"
                    style={{ background: member.color ?? DEFAULT_COLOR }}
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate font-semibold ${member.isActive ? "text-night" : "text-ink/50"}`}
                    >
                      {member.name}
                    </span>
                    <span className="block truncate text-sm text-ink/70">
                      {names.length === 0 ? tManager("noServices") : names.join(" · ")}
                    </span>
                    {!member.isActive && (
                      <span className="mt-1 inline-block rounded-full bg-navy/5 px-2 py-0.5 text-xs font-medium text-ink/70">
                        {tManager("inactive")}
                      </span>
                    )}
                  </span>
                  <span aria-hidden="true" className="shrink-0 text-ink/50 transition group-open:rotate-180">
                    ▾
                  </span>
                </summary>
                <div className="space-y-4 border-t border-navy/10 p-4">
                  {memberHref && (
                    <Link
                      href={memberHref(member.id)}
                      className="inline-block font-semibold text-night underline"
                    >
                      {tManager("schedule")} →
                    </Link>
                  )}
                  <ActionForm action={actions.save} submitLabel={tCommon("save")}>
                    <Hidden values={{ tenantId, businessId, id: member.id }} />
                    <StaffFields
                      prefix={member.id}
                      member={{ ...member, role: text(member.role), bio: text(member.bio) }}
                      services={services}
                      contentLocale={contentLocale}
                      withActive
                    />
                  </ActionForm>
                  <ActionForm
                    action={actions.remove}
                    submitLabel={tCommon("delete")}
                    variant="danger"
                    className=""
                    confirm={tCommon("confirmDelete")}
                  >
                    <Hidden values={{ tenantId, businessId, id: member.id }} />
                  </ActionForm>
                </div>
              </details>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}
