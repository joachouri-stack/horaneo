/** Échappe un texte pour l'insérer dans du HTML. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

type ActionEmail = {
  locale: string;
  brandName: string;
  title: string;
  paragraphs: string[];
  action: { label: string; url: string };
  /** Code à recopier, sous le bouton (connexion depuis un autre appareil). */
  code?: { label: string; value: string };
  footer: string;
};

/**
 * Mise en page simple d'un e-mail du SaaS avec un bouton d'action.
 * Les e-mails envoyés au nom d'un établissement utilisent `src/modules/messages/layout.ts`.
 */
export function renderActionEmail({
  locale,
  brandName,
  title,
  paragraphs,
  action,
  code,
  footer,
}: ActionEmail) {
  // Encodage, largeur d'écran, marges réduites sur téléphone et texte d'aperçu (premier paragraphe).
  const html = `<!doctype html>
<html lang="${escapeHtml(locale)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<style>
@media (max-width:480px){.hn-outer{padding:12px 8px!important}.hn-card{padding:24px 18px!important}}
</style>
</head>
<body style="margin:0;background:#F7F8FC;font-family:Arial,Helvetica,sans-serif;color:#2B2B2B">
  ${paragraphs[0] ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#F7F8FC;opacity:0">${escapeHtml(paragraphs[0].slice(0, 140))}</div>` : ""}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hn-outer" style="padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="hn-card" style="max-width:520px;background:#ffffff;border-radius:12px;padding:32px">
        <tr><td style="font-size:22px;font-weight:bold;color:#0B1033;padding-bottom:24px">${escapeHtml(brandName)}</td></tr>
        <tr><td style="font-size:20px;font-weight:bold;color:#0B1033;padding-bottom:16px">${escapeHtml(title)}</td></tr>
        ${paragraphs.map((p) => `<tr><td style="font-size:16px;line-height:1.5;padding-bottom:12px">${escapeHtml(p)}</td></tr>`).join("\n        ")}
        <tr><td style="padding:16px 0 24px">
          <a href="${escapeHtml(action.url)}" style="display:inline-block;background:#6D3AE0;color:#ffffff;font-weight:bold;font-size:18px;text-decoration:none;padding:14px 24px;border-radius:10px">${escapeHtml(action.label)}</a>
        </td></tr>
        ${
          code
            ? `<tr><td style="font-size:15px;line-height:1.5;padding-bottom:8px">${escapeHtml(code.label)}</td></tr>
        <tr><td style="padding-bottom:24px"><span style="display:inline-block;background:#F7F8FC;border-radius:10px;padding:12px 20px;font-size:30px;font-weight:bold;letter-spacing:8px;color:#0B1033;font-family:'Courier New',monospace">${escapeHtml(code.value)}</span></td></tr>`
            : ""
        }
        <tr><td style="font-size:13px;color:#6b6b6b;line-height:1.5">${escapeHtml(footer)}</td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
  const text = [
    title,
    "",
    ...paragraphs,
    "",
    `${action.label} : ${action.url}`,
    ...(code ? ["", `${code.label} ${code.value}`] : []),
    "",
    footer,
  ].join("\n");
  return { html, text };
}
