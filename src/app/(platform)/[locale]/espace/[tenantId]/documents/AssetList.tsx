import { getTranslations } from "next-intl/server";
import { ActionForm } from "@/components/admin/ActionForm";
import { Hidden } from "@/components/admin/fields";
import { panel } from "@/components/manager/DashboardWidgets";
import { deleteAssetAction } from "./actions";

/** Liste des signatures ou des tampons enregistrés, avec leur aperçu. */
export async function AssetList({
  tenantId,
  kind,
  items,
  canDelete,
}: {
  tenantId: string;
  kind: "signature" | "stamp";
  items: { id: string; name: string; src: string }[];
  canDelete: boolean;
}) {
  const t = await getTranslations("manager.documents.assets");
  if (items.length === 0) return <p className={`${panel} text-ink-soft`}>{t(`none.${kind}`)}</p>;
  return (
    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      {items.map((item) => (
        <li key={item.id} className={`${panel} flex min-w-0 items-center gap-3 sm:gap-4`}>
          {/* eslint-disable-next-line @next/next/no-img-element -- image privée en data URL */}
          <img
            src={item.src}
            alt={item.name}
            className="h-16 w-24 shrink-0 rounded-lg min-[400px]:w-32 border border-hairline bg-[repeating-conic-gradient(#f1f3f9_0_25%,#fff_0_50%)] bg-[length:12px_12px] object-contain"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-night">{item.name}</p>
            {canDelete && (
              <ActionForm
                action={deleteAssetAction}
                submitLabel={t("delete")}
                variant="link"
                confirm={t(`deleteConfirm.${kind}`, { name: item.name })}
              >
                <Hidden values={{ tenantId, assetId: item.id, kind }} />
              </ActionForm>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
