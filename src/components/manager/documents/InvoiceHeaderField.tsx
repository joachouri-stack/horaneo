"use client";

import { useState } from "react";
import { SelectField, TextField } from "@/components/admin/fields";

type Mode = "site" | "custom" | "none";

/** Nom en haut des factures et devis : celui du site, un autre nom (champ affiché), ou aucun. */
export function InvoiceHeaderField({
  defaultMode,
  defaultName,
  labels,
}: {
  defaultMode: Mode;
  defaultName: string | null;
  labels: { mode: string; modeHint: string; site: string; custom: string; none: string; name: string };
}) {
  const [mode, setMode] = useState<Mode>(defaultMode);
  return (
    <div className="space-y-4">
      <SelectField
        name="headerMode"
        label={labels.mode}
        hint={labels.modeHint}
        defaultValue={defaultMode}
        onChange={(value) => setMode(value as Mode)}
        options={[
          { value: "site", label: labels.site },
          { value: "custom", label: labels.custom },
          { value: "none", label: labels.none },
        ]}
      />
      {mode === "custom" && (
        <TextField name="headerName" label={labels.name} defaultValue={defaultName} required />
      )}
    </div>
  );
}
