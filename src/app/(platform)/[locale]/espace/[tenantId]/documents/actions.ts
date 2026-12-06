"use server";

import { z } from "zod";
import { getLocale, getTranslations } from "next-intl/server";
import { redirect } from "@/i18n/navigation";
import { resolveLocale } from "@/i18n/translator";
import type { ActionResult } from "@/lib/actions/result";
import { form } from "@/lib/admin/mutation";
import { managerMutation, managerQuery } from "@/lib/manager/access";
import { documentFileUrl } from "@/lib/documents/link";
import { documentStorage } from "@/lib/storage";
import { documentSorter } from "@/lib/ai/document-sorter";
import { aiSortCandidate, applyAiSort } from "@/modules/documents/ai-sort";
import { createAsset, deleteAsset } from "@/modules/documents/assets";
import {
  cancelSignatureRequest,
  createSignatureRequest,
  remindSigners,
} from "@/modules/documents/signatures";
import {
  createCategory,
  deleteCategory,
  renameCategory,
  setCategoryColor,
} from "@/modules/documents/categories";
import {
  deleteDocumentForever,
  editDocument,
  extractDocumentPages,
  getDocument,
  organizeDocumentPages,
  restoreDocumentVersion,
  importDocument,
  importScannedDocument,
  moveDocument,
  restoreDocument,
  starDocument,
  trashDocument,
  updateDocument,
} from "@/modules/documents/documents";
import { assertFeature } from "@/modules/quotas";
import {
  createShare,
  quickShare,
  revokeShare,
  unlockDocument,
  zipCandidates,
} from "@/modules/documents/sharing";
import { publicAppUrl } from "@/config/env";
import { shareLinkToken } from "@/lib/documents/share-link";
import {
  correctInvoice,
  creditInvoice,
  issueInvoice,
  removeInvoiceLogo,
  saveInvoiceLogo,
  sendInvoice,
  updateInvoicingIdentity,
  updateInvoicingSettings,
} from "@/modules/documents/invoices";
import { invoiceQuote, issueQuote, reviseQuote, sendQuote, setQuoteStatus } from "@/modules/documents/quotes";
import { sendQueuedSoon } from "@/lib/jobs/tick";
import { formLinkToken } from "@/lib/documents/form-link";
import { cancelForm, deleteTemplate, requestForm, saveTemplate } from "@/modules/documents/forms";

/** Actions de la rubrique Documents : droits « documents » revérifiés à chaque fois. */

type Previous = ActionResult<unknown> | null;

const uuid = z.uuid();
const tenantIdOf = (data: FormData) => uuid.parse(form.text(data, "tenantId"));
const optionalId = (data: FormData, key: string) => {
  const value = form.text(data, key);
  return value === "" || value === "none" ? null : value;
};

/** Un fichier par appel : la page envoie les fichiers choisis l'un après l'autre (progression visible). */
export async function importDocumentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const file = data.get("file");
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  const fileName = file instanceof File ? file.name : "";
  const t = await getTranslations("manager.documents");
  const result = await managerMutation(tenantId, "documents", "document.imported", (tx, { userId }) =>
    importDocument(tx, documentStorage(), tenantId, {
      bytes,
      fileName,
      title: form.text(data, "title"),
      categoryId: optionalId(data, "categoryId"),
      customerId: optionalId(data, "customerId"),
      userId,
      fallbackTitle: t("untitled"),
    }),
  );
  if (!result.ok || !result.data) return result;
  const sortedInto = optionalId(data, "categoryId") ? null : await sortWithAi(tenantId, result.data.id);
  return { ...result, data: { ...result.data, sortedInto } };
}

/**
 * Drive rangé par l'IA (pack Business) : document importé sans dossier, rangé par l'IA
 * hors transaction. Renvoie le nom du dossier choisi, ou null (rien à faire, ou pas de choix sûr).
 */
async function sortWithAi(tenantId: string, documentId: string): Promise<string | null> {
  const sorter = documentSorter();
  if (!sorter) return null;
  try {
    const candidate = await managerQuery(tenantId, "documents", (tx) =>
      aiSortCandidate(tx, tenantId, documentId),
    );
    if (!candidate) return null;
    const categoryId = await sorter.pick(candidate);
    if (!categoryId) return null;
    const applied = await managerMutation(tenantId, "documents", "document.auto_sorted", (tx, { userId }) =>
      applyAiSort(tx, tenantId, { documentId, categoryId, userId }),
    );
    return applied.ok ? (applied.data ?? null) : null;
  } catch {
    return null;
  }
}

/** Scan terminé : pages recadrées (dans l'ordre), texte lu, titre et classement choisis. */
export async function scanDocumentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const pages = await Promise.all(
    data
      .getAll("page")
      .filter((value): value is File => value instanceof File && value.size > 0)
      .map(async (file) => new Uint8Array(await file.arrayBuffer())),
  );
  const t = await getTranslations("manager.documents");
  const result = await managerMutation(tenantId, "documents", "document.scanned", (tx, { userId }) =>
    importScannedDocument(tx, documentStorage(), tenantId, {
      pages,
      title: form.text(data, "title"),
      categoryId: optionalId(data, "categoryId"),
      customerId: optionalId(data, "customerId"),
      ocrText: form.text(data, "ocrText"),
      userId,
      fallbackTitle: t("untitled"),
    }),
  );
  if (!result.ok || !result.data) return result;
  const sortedInto = optionalId(data, "categoryId") ? null : await sortWithAi(tenantId, result.data.id);
  return { ...result, data: { ...result.data, sortedInto } };
}

export async function updateDocumentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.updated", (tx, { userId }) =>
    updateDocument(tx, tenantId, {
      documentId: form.text(data, "documentId"),
      title: form.text(data, "title"),
      categoryId: optionalId(data, "categoryId"),
      customerId: optionalId(data, "customerId"),
      userId,
    }),
  );
}

/** Glisser-déposer du Drive : ranger un document dans un dossier (ou « Sans dossier »). */
export async function moveDocumentAction(tenantId: string, documentId: string, categoryId: string | null) {
  const id = uuid.parse(tenantId);
  return managerMutation(id, "documents", "document.updated", (tx, { userId }) =>
    moveDocument(tx, id, { documentId, categoryId, userId }),
  );
}

/** Drive : mettre un document en favori, ou l'en retirer. */
export async function starDocumentAction(tenantId: string, documentId: string, starred: boolean) {
  const id = uuid.parse(tenantId);
  return managerMutation(id, "documents", starred ? "document.starred" : "document.unstarred", (tx) =>
    starDocument(tx, id, { documentId, starred }),
  );
}

/** Drive : couleur d'un dossier (vide : couleur par défaut). */
export async function folderColorAction(tenantId: string, categoryId: string, color: string | null) {
  const id = uuid.parse(tenantId);
  return managerMutation(id, "documents", "document_category.colored", (tx) =>
    setCategoryColor(tx, id, { categoryId, color: color as never }),
  );
}

/**
 * Drive : lien de partage du document (réutilisé s'il en existe un encore valable), à envoyer
 * par e-mail, WhatsApp ou une autre application.
 */
export async function quickShareAction(tenantId: string, documentId: string) {
  const id = uuid.parse(tenantId);
  const locale = resolveLocale(await getLocale());
  return managerMutation(id, "documents", "document.shared", async (tx, { userId }) => {
    const { share, title } = await quickShare(tx, id, { documentId, userId });
    const token = shareLinkToken({ tenantId: id, businessId: share.businessId, shareId: share.id });
    return { url: `${publicAppUrl()}/${locale}/partage/${token}`, title };
  });
}

export async function trashDocumentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.trashed", (tx, { userId }) =>
    trashDocument(tx, tenantId, { documentId: uuid.parse(form.text(data, "documentId")), userId }),
  );
}

export async function restoreDocumentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.restored", async (tx, { userId }) => {
    await assertFeature(tx, tenantId, "documents");
    await restoreDocument(tx, tenantId, { documentId: uuid.parse(form.text(data, "documentId")), userId });
  });
}

export async function deleteDocumentForeverAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.deleted", (tx, { userId }) =>
    deleteDocumentForever(tx, documentStorage(), tenantId, {
      documentId: uuid.parse(form.text(data, "documentId")),
      userId,
    }),
  );
}

export async function createCategoryAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document_category.created", async (tx) => {
    await assertFeature(tx, tenantId, "documents");
    return createCategory(tx, tenantId, { name: form.text(data, "name") });
  });
}

export async function renameCategoryAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document_category.renamed", (tx) =>
    renameCategory(tx, tenantId, {
      categoryId: uuid.parse(form.text(data, "categoryId")),
      name: form.text(data, "name"),
    }),
  );
}

export async function deleteCategoryAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document_category.deleted", (tx) =>
    deleteCategory(tx, tenantId, { categoryId: uuid.parse(form.text(data, "categoryId")) }),
  );
}

/** « Modifier » : modifications envoyées par l'éditeur (nouvelle version du PDF). */
export async function editDocumentAction(tenantId: string, documentId: string, edits: unknown) {
  const tenant = uuid.parse(tenantId);
  return managerMutation(tenant, "documents", "document.edited", (tx, { userId }) =>
    editDocument(tx, documentStorage(), tenant, { documentId: uuid.parse(documentId), edits, userId }),
  );
}

export async function restoreVersionAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.version_restored", (tx, { userId }) =>
    restoreDocumentVersion(tx, documentStorage(), tenantId, {
      documentId: uuid.parse(form.text(data, "documentId")),
      versionId: uuid.parse(form.text(data, "versionId")),
      userId,
    }),
  );
}

/** Pages réorganisées (ordre, rotation, copies, retraits, fusion) : nouvelle version. */
export async function organizePagesAction(tenantId: string, documentId: string, layout: unknown) {
  const tenant = uuid.parse(tenantId);
  return managerMutation(tenant, "documents", "document.pages_organized", (tx, { userId }) =>
    organizeDocumentPages(tx, documentStorage(), tenant, {
      documentId: uuid.parse(documentId),
      layout,
      userId,
    }),
  );
}

/** Pages choisies copiées dans un nouveau document. */
export async function extractPagesAction(
  tenantId: string,
  documentId: string,
  layout: unknown,
  title: string,
) {
  const tenant = uuid.parse(tenantId);
  return managerMutation(tenant, "documents", "document.pages_extracted", (tx, { userId }) =>
    extractDocumentPages(tx, documentStorage(), tenant, {
      documentId: uuid.parse(documentId),
      layout,
      title: String(title),
      userId,
    }),
  );
}

/** Aperçu d'un autre document à ajouter (fusion) : lien signé et nombre de pages. */
export async function documentPreviewAction(tenantId: string, documentId: string) {
  const tenant = uuid.parse(tenantId);
  return managerQuery(tenant, "documents", async (tx, { userId }) => {
    const found = await getDocument(tx, tenant, uuid.parse(documentId));
    if (!found || found.document.deletedAt || !found.document.currentVersionId) return null;
    return {
      id: found.document.id,
      title: found.document.title,
      url: documentFileUrl({
        tenantId: tenant,
        businessId: found.document.businessId,
        versionId: found.document.currentVersionId,
        disposition: "inline",
        userId,
      }),
    };
  });
}

/**
 * Nouvelle signature (dessinée ou tapée : PNG transparent fait dans le navigateur ;
 * photographiée : fond clair rendu transparent) ou nouveau tampon (gérante seulement).
 */
export async function createAssetAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const kind = form.text(data, "kind") === "stamp" ? "stamp" : "signature";
  const bytes = (await form.file(data, "file")) ?? new Uint8Array();
  return managerMutation(
    tenantId,
    kind === "stamp" ? "owner" : "documents",
    `document_${kind}.created`,
    (tx, { userId }) =>
      createAsset(tx, documentStorage(), tenantId, {
        kind,
        name: form.text(data, "name"),
        removeBackground: form.bool(data, "removeBackground"),
        bytes,
        userId,
      }),
  );
}

export async function deleteAssetAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const kind = form.text(data, "kind") === "stamp" ? "stamp" : "signature";
  return managerMutation(
    tenantId,
    kind === "stamp" ? "owner" : "documents",
    `document_${kind}.deleted`,
    (tx, { userId }) =>
      deleteAsset(tx, documentStorage(), tenantId, {
        assetId: uuid.parse(form.text(data, "assetId")),
        userId,
      }),
  );
}

/** Envoi d'un document à signer (personnes, emplacements, ordre, délai, message). */
export async function createSignatureRequestAction(tenantId: string, payload: unknown) {
  const tenant = uuid.parse(tenantId);
  const body = (payload ?? {}) as Record<string, unknown>;
  return managerMutation(tenant, "documents", "document.signature_requested", (tx, { userId }) =>
    createSignatureRequest(tx, tenant, { ...(body as Parameters<typeof createSignatureRequest>[2]), userId }),
  );
}

export async function cancelSignatureRequestAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.signature_cancelled", (tx, { userId }) =>
    cancelSignatureRequest(tx, tenantId, { requestId: uuid.parse(form.text(data, "requestId")), userId }),
  );
}

export async function remindSignersAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.signature_reminded", (tx) =>
    remindSigners(tx, tenantId, { requestId: uuid.parse(form.text(data, "requestId")) }),
  );
}

/** Enlève le mot de passe d'un PDF importé (nouvelle version libre, modifiable). */
export async function unlockDocumentAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.unlocked", (tx, { userId }) =>
    unlockDocument(tx, documentStorage(), tenantId, {
      documentId: uuid.parse(form.text(data, "documentId")),
      password: String(data.get("password") ?? ""),
      userId,
    }),
  );
}

/** Lien de partage de la version actuelle (durée, mot de passe facultatif). */
export async function createShareAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.shared", async (tx, { userId }) => {
    await createShare(tx, tenantId, {
      documentId: uuid.parse(form.text(data, "documentId")),
      days: Number(form.text(data, "days")),
      password: String(data.get("password") ?? ""),
      restrict: form.bool(data, "restrict"),
      userId,
    });
  });
}

export async function revokeShareAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "document.share_revoked", (tx, { userId }) =>
    revokeShare(tx, tenantId, { shareId: uuid.parse(form.text(data, "shareId")), userId }),
  );
}

/** Liens signés des documents d'une page de la liste (même recherche), pour un ZIP fait dans le navigateur. */
export async function zipLinksAction(
  tenantId: string,
  filter: { q?: string; category?: string; sort?: string; page?: number; customerId?: string },
) {
  const tenant = uuid.parse(tenantId);
  return managerQuery(tenant, "documents", async (tx, { userId }) => {
    const rows = await zipCandidates(tx, tenant, {
      q: String(filter?.q ?? ""),
      category: String(filter?.category ?? ""),
      sort: (["recent", "oldest", "title"] as const).find((value) => value === filter?.sort) ?? "recent",
      page: Number(filter?.page ?? 1) || 1,
      customerId: filter?.customerId || undefined,
    });
    return rows.map((row) => ({
      title: row.title,
      url: documentFileUrl({
        tenantId: tenant,
        businessId: row.businessId,
        versionId: row.versionId,
        disposition: "attachment",
        userId,
      }),
    }));
  });
}

/** Réglages de facturation de l'entreprise (gérante seulement). */
export async function saveInvoicingSettingsAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "invoicing.settings_updated", (tx) =>
    updateInvoicingSettings(tx, tenantId, {
      vatRegime: form.text(data, "vatRegime") as "franchise" | "standard",
      vatRate: Number(form.text(data, "vatRate") || 2000),
      invoicePrefix: form.text(data, "invoicePrefix"),
      creditNotePrefix: form.text(data, "creditNotePrefix"),
      footer: form.text(data, "footer"),
      autoAttended: form.bool(data, "autoAttended"),
      autoShop: form.bool(data, "autoShop"),
      autoSend: form.bool(data, "autoSend"),
      quotePrefix: data.has("quotePrefix") ? form.text(data, "quotePrefix") : undefined,
      quoteValidityDays: data.has("quoteValidityDays")
        ? Number(form.text(data, "quoteValidityDays"))
        : undefined,
    }),
  );
}

/** Modèle des factures et devis : identité de l'entreprise (gérante seulement). */
export async function saveInvoicingIdentityAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "invoicing.identity_updated", (tx) =>
    updateInvoicingIdentity(tx, tenantId, {
      headerMode: (form.text(data, "headerMode") || "site") as "site" | "custom" | "none",
      headerName: form.text(data, "headerName"),
      legalName: form.text(data, "legalName"),
      siret: form.text(data, "siret"),
      vatNumber: form.text(data, "vatNumber"),
      addressLine1: form.text(data, "addressLine1"),
      postalCode: form.text(data, "postalCode"),
      city: form.text(data, "city"),
      email: form.text(data, "email"),
      phone: form.text(data, "phone"),
    }),
  );
}

/** Logo du modèle : nouvelle image (gérante seulement). */
export async function saveInvoiceLogoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const bytes = (await form.file(data, "logo")) ?? new Uint8Array();
  return managerMutation(tenantId, "owner", "invoicing.logo_updated", async (tx) => {
    await saveInvoiceLogo(tx, documentStorage(), tenantId, { bytes });
  });
}

export async function removeInvoiceLogoAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "owner", "invoicing.logo_removed", (tx) =>
    removeInvoiceLogo(tx, tenantId),
  );
}

/** « Modifier » un devis : nouvelle version, l'ancienne passe à « remplacé ». */
export async function reviseQuoteAction(tenantId: string, quoteId: string, payload: unknown) {
  const tenant = uuid.parse(tenantId);
  const body = (payload ?? {}) as Parameters<typeof issueQuote>[3];
  const result = await managerMutation(tenant, "documents", "quote.revised", async (tx, { userId }) => {
    const quote = await reviseQuote(tx, documentStorage(), tenant, {
      ...body,
      quoteId: uuid.parse(quoteId),
      userId,
    });
    return { id: quote.id, number: quote.number };
  });
  if (result.ok) sendQueuedSoon();
  return result;
}

/**
 * Émission d'une facture (formulaire de la gérante). Avec `correctsInvoiceId` : modification
 * d'une facture émise (avoir sur l'ancienne, puis la nouvelle facture, en une seule fois).
 */
export async function issueInvoiceAction(tenantId: string, payload: unknown) {
  const tenant = uuid.parse(tenantId);
  const { correctsInvoiceId, ...body } = (payload ?? {}) as Parameters<typeof issueInvoice>[3] & {
    correctsInvoiceId?: string | null;
  };
  if (correctsInvoiceId) {
    const invoiceId = uuid.parse(correctsInvoiceId);
    return managerMutation(tenant, "documents", "invoice.corrected", async (tx, { userId }) => {
      const { invoice } = await correctInvoice(tx, documentStorage(), tenant, { ...body, invoiceId, userId });
      return { id: invoice.id, number: invoice.number };
    });
  }
  return managerMutation(tenant, "documents", "invoice.issued", async (tx, { userId }) => {
    const invoice = await issueInvoice(tx, documentStorage(), tenant, { ...body, userId });
    return { id: invoice.id, number: invoice.number };
  });
}

export async function creditInvoiceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "invoice.credited", async (tx, { userId }) => {
    await creditInvoice(tx, documentStorage(), tenantId, {
      invoiceId: uuid.parse(form.text(data, "invoiceId")),
      reason: form.text(data, "reason"),
      send: form.bool(data, "send"),
      userId,
    });
  });
}

export async function sendInvoiceAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "documents", "invoice.sent", (tx, { userId }) =>
    sendInvoice(tx, tenantId, { invoiceId: uuid.parse(form.text(data, "invoiceId")), userId }),
  );
  if (result.ok) sendQueuedSoon();
  return result;
}

/** Émission d'un devis (formulaire de la gérante). */
export async function issueQuoteAction(tenantId: string, payload: unknown) {
  const tenant = uuid.parse(tenantId);
  const body = (payload ?? {}) as Parameters<typeof issueQuote>[3];
  const result = await managerMutation(tenant, "documents", "quote.issued", async (tx, { userId }) => {
    const quote = await issueQuote(tx, documentStorage(), tenant, { ...body, userId });
    return { id: quote.id, number: quote.number };
  });
  if (result.ok) sendQueuedSoon();
  return result;
}

export async function sendQuoteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "documents", "quote.sent", (tx, { userId }) =>
    sendQuote(tx, tenantId, { quoteId: uuid.parse(form.text(data, "quoteId")), userId }),
  );
  if (result.ok) sendQueuedSoon();
  return result;
}

const quoteStatus = z.enum(["pending", "accepted", "declined"]);

/** Réponse de la cliente notée par la gérante (bouton choisi : champ « status »). */
export async function setQuoteStatusAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "quote.answered", async (tx) => {
    await setQuoteStatus(tx, tenantId, {
      quoteId: uuid.parse(form.text(data, "quoteId")),
      status: quoteStatus.parse(form.text(data, "status")),
    });
  });
}

/** Facture établie à partir d'un devis, puis ouverture de cette facture. */
export async function invoiceQuoteAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "documents", "quote.invoiced", async (tx, { userId }) => {
    const invoice = await invoiceQuote(tx, documentStorage(), tenantId, {
      quoteId: uuid.parse(form.text(data, "quoteId")),
      send: form.bool(data, "send"),
      userId,
    });
    return invoice.id;
  });
  if (!result.ok) return result;
  sendQueuedSoon();
  const locale = resolveLocale(await getLocale());
  redirect({ href: `/espace/${tenantId}/documents/factures/${result.data}`, locale });
  return result;
}

/** Modèle de formulaire ou de décharge (créé ou modifié). */
export async function saveFormTemplateAction(tenantId: string, payload: unknown) {
  const tenant = uuid.parse(tenantId);
  return managerMutation(tenant, "documents", "form_template.saved", (tx) =>
    saveTemplate(tx, tenant, (payload ?? {}) as Parameters<typeof saveTemplate>[2]),
  );
}

/** Suppression d'un modèle, puis retour à la liste (sa page n'existe plus). */
export async function deleteFormTemplateAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "documents", "form_template.deleted", (tx) =>
    deleteTemplate(tx, tenantId, uuid.parse(form.text(data, "templateId"))),
  );
  if (!result.ok) return result;
  redirect({ href: `/espace/${tenantId}/documents/formulaires`, locale: resolveLocale(await getLocale()) });
  return result;
}

/** Formulaire envoyé à la cliente d'un rendez-vous (par e-mail). */
export async function requestFormAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  const result = await managerMutation(tenantId, "documents", "form.requested", async (tx, { userId }) => {
    await requestForm(tx, tenantId, {
      templateId: uuid.parse(form.text(data, "templateId")),
      customerId: uuid.parse(form.text(data, "customerId")),
      appointmentId: optionalId(data, "appointmentId"),
      send: true,
      userId,
    });
  });
  if (result.ok) sendQueuedSoon();
  return result;
}

/** « Remplir sur place » : formulaire créé sans envoi, adresse à ouvrir sur la tablette du salon. */
export async function fillFormOnSiteAction(
  tenantId: string,
  input: { templateId: string; customerId: string; appointmentId: string | null },
) {
  const tenant = uuid.parse(tenantId);
  return managerMutation(tenant, "documents", "form.on_site", async (tx, { userId }) => {
    const response = await requestForm(tx, tenant, {
      templateId: uuid.parse(input.templateId),
      customerId: uuid.parse(input.customerId),
      appointmentId: input.appointmentId ? uuid.parse(input.appointmentId) : null,
      send: false,
      userId,
    });
    return {
      path: `/formulaire/${formLinkToken({
        tenantId: tenant,
        businessId: response.businessId,
        responseId: response.id,
        version: response.linkVersion,
      })}`,
    };
  });
}

export async function cancelFormAction(_previous: Previous, data: FormData) {
  const tenantId = tenantIdOf(data);
  return managerMutation(tenantId, "documents", "form.cancelled", (tx) =>
    cancelForm(tx, tenantId, uuid.parse(form.text(data, "responseId"))),
  );
}
