import { documentStorage } from "@/lib/storage";
import { invoiceLogoBytes } from "@/modules/documents/invoices";

/** Logo du modèle de facture en data URL (petite image PNG), pour l'afficher dans l'espace. */
export async function invoiceLogoDataUrl(key: string | null | undefined) {
  const bytes = await invoiceLogoBytes(documentStorage(), key);
  return bytes ? `data:image/png;base64,${Buffer.from(bytes).toString("base64")}` : null;
}
