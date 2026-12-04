import { ensureContrast, HEX_COLOR } from "@/lib/colors";
import { escapeHtml } from "@/lib/email/layout";

/**
 * Mise en page des e-mails. Ceux envoyés aux clientes portent le nom et la
 * couleur de l'établissement ; ceux envoyés aux gérantes, la couleur du SaaS.
 */

export type EmailContent = {
  locale: string;
  brandName: string;
  /** Logo de l'établissement (adresse complète), affiché à la place du nom en tête d'e-mail. */
  logoUrl?: string | null;
  /** Couleur principale (titres, bouton). Rendue assez foncée pour rester lisible. */
  color?: string | null;
  title: string;
  /** Retours à la ligne gardés (texte écrit par l'établissement). */
  paragraphs: string[];
  /** Image sous le titre (photo du site d'une campagne). */
  image?: { url: string; alt: string } | null;
  /** Valeur mise en avant sous les paragraphes (ex. un code promo personnel). */
  highlight?: string;
  details?: { label: string; value: string }[];
  list?: string[];
  action?: { label: string; url: string } | null;
  /** Liens secondaires, sous le bouton (ex. « Ajouter à mon agenda »). */
  links?: { label: string; url: string }[];
  after?: string[];
  footer: string[];
  /** E-mails commerciaux : lien pour ne plus recevoir d'offres, sous le pied de page. */
  unsubscribe?: { label: string; url: string };
  /** E-mails de rendez-vous : invitation discrète à recevoir les offres (« Recevoir nos offres »). */
  optIn?: { text: string; label: string; url: string };
  /**
   * Texte d'aperçu affiché sous le sujet dans la boîte de réception (invisible dans l'e-mail).
   * Par défaut : les détails (date, avec qui…) ou, à défaut, le premier paragraphe utile.
   */
  preheader?: string;
};

/** Aperçu par défaut : les valeurs des détails, sinon le premier paragraphe qui n'est pas un « Bonjour ». */
function defaultPreheader(content: EmailContent) {
  if (content.details?.length) return content.details.map((item) => item.value).join(" · ");
  return content.paragraphs.find((text) => text.length > 30) ?? content.paragraphs[0] ?? "";
}

const DEFAULT_COLOR = "#0B1033";

export function renderEmail(content: EmailContent) {
  const color = ensureContrast(
    content.color && HEX_COLOR.test(content.color) ? content.color : DEFAULT_COLOR,
    "#ffffff",
    4.5,
    "#000000",
  );
  const row = (html: string, style = "font-size:16px;line-height:1.5;padding-bottom:12px") =>
    `<tr><td style="${style}">${html}</td></tr>`;
  const details = content.details?.length
    ? row(
        // Chaque détail : son libellé en petit au-dessus de sa valeur (lisible sur téléphone).
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f4f0;border-radius:12px;padding:8px 18px">${content.details
          .map(
            (item) =>
              `<tr><td style="padding:10px 0"><div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#7a7a7a">${escapeHtml(item.label)}</div><div style="font-size:16px;line-height:1.4;font-weight:bold;color:#2B2B2B;padding-top:2px">${escapeHtml(item.value)}</div></td></tr>`,
          )
          .join("")}</table>`,
        "padding:4px 0 16px",
      )
    : "";
  const highlight = content.highlight
    ? row(
        `<div style="border:2px dashed ${color};border-radius:10px;padding:16px;text-align:center;font-family:'Courier New',Courier,monospace;font-size:26px;font-weight:bold;letter-spacing:3px;color:${color}">${escapeHtml(content.highlight)}</div>`,
        "padding:4px 0 16px",
      )
    : "";
  const list = content.list?.length
    ? row(
        `<ul style="margin:0;padding-left:20px">${content.list.map((item) => `<li style="padding:3px 0">${escapeHtml(item)}</li>`).join("")}</ul>`,
      )
    : "";
  const action = content.action
    ? row(
        `<a href="${escapeHtml(content.action.url)}" style="display:block;text-align:center;background:${color};color:#ffffff;font-weight:bold;font-size:17px;text-decoration:none;padding:15px 24px;border-radius:12px">${escapeHtml(content.action.label)}</a>`,
        "padding:8px 0 20px",
      )
    : "";

  const links = content.links?.length
    ? row(
        content.links
          .map(
            (link) =>
              `<a href="${escapeHtml(link.url)}" style="color:${color};font-weight:bold;text-decoration:underline">${escapeHtml(link.label)}</a>`,
          )
          .join(" &nbsp;·&nbsp; "),
        "font-size:15px;padding:0 0 20px",
      )
    : "";

  const preheader = (content.preheader ?? defaultPreheader(content)).slice(0, 140);
  // En-tête : encodage et largeur d'écran (sans quoi certaines messageries de téléphone
  // affichent l'e-mail en tout petit) ; marges réduites sur téléphone ; texte d'aperçu caché.
  const html = `<!doctype html>
<html lang="${escapeHtml(content.locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<style>
@media (max-width:480px){.hn-outer{padding:12px 8px!important}.hn-card{padding:24px 18px!important}}
</style>
</head>
<body style="margin:0;background:#FAF7F2;font-family:Arial,Helvetica,sans-serif;color:#2B2B2B">
  ${preheader ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#FAF7F2;opacity:0">${escapeHtml(preheader)}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>` : ""}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hn-outer" style="padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hn-card" style="max-width:560px;background:#ffffff;border-radius:14px;padding:32px;border-top:5px solid ${color}">
        ${
          content.logoUrl
            ? row(
                `<img src="${escapeHtml(content.logoUrl)}" alt="${escapeHtml(content.brandName)}" height="72" style="display:block;margin:0 auto;height:72px;width:auto;max-width:240px;border:0">`,
                "padding-bottom:24px;text-align:center",
              )
            : row(
                escapeHtml(content.brandName),
                `font-size:22px;font-weight:bold;color:${color};padding-bottom:24px;text-align:center`,
              )
        }
        ${row(escapeHtml(content.title), "font-size:22px;line-height:1.3;font-weight:bold;color:#2B2B2B;padding-bottom:16px")}
        ${content.image ? row(`<img src="${escapeHtml(content.image.url)}" alt="${escapeHtml(content.image.alt)}" width="520" style="display:block;width:100%;max-width:520px;height:auto;border-radius:14px">`, "padding-bottom:18px") : ""}
        ${content.paragraphs.map((text) => row(escapeHtml(text).replace(/\n/g, "<br>"))).join("\n        ")}
        ${highlight}
        ${details}
        ${list}
        ${action}
        ${links}
        ${(content.after ?? []).map((text) => row(escapeHtml(text), "font-size:15px;line-height:1.5;padding-bottom:10px;color:#444")).join("\n        ")}
        ${row(content.footer.map(escapeHtml).join("<br>"), "font-size:13px;color:#6b6b6b;line-height:1.5;padding-top:16px;border-top:1px solid #eee")}
        ${content.optIn ? row(`${escapeHtml(content.optIn.text)} <a href="${escapeHtml(content.optIn.url)}" style="color:${color}">${escapeHtml(content.optIn.label)}</a>`, "font-size:13px;line-height:1.5;padding-top:8px;color:#6b6b6b") : ""}
        ${content.unsubscribe ? row(`<a href="${escapeHtml(content.unsubscribe.url)}" style="color:#6b6b6b">${escapeHtml(content.unsubscribe.label)}</a>`, "font-size:13px;line-height:1.5;padding-top:8px") : ""}
      </table>
    </td></tr>
  </table>
</body>
</html>`;

  const text = [
    content.title,
    "",
    ...content.paragraphs,
    ...(content.highlight ? ["", content.highlight] : []),
    ...(content.details?.length
      ? ["", ...content.details.map((item) => `${item.label} : ${item.value}`)]
      : []),
    ...(content.list?.length ? ["", ...content.list.map((item) => `- ${item}`)] : []),
    ...(content.action ? ["", `${content.action.label} : ${content.action.url}`] : []),
    ...(content.links ?? []).map((link) => `${link.label} : ${link.url}`),
    ...(content.after?.length ? ["", ...content.after] : []),
    "",
    "--",
    ...content.footer,
    ...(content.optIn ? ["", `${content.optIn.text} ${content.optIn.label} : ${content.optIn.url}`] : []),
    ...(content.unsubscribe ? ["", `${content.unsubscribe.label} : ${content.unsubscribe.url}`] : []),
  ].join("\n");
  return { html, text };
}
