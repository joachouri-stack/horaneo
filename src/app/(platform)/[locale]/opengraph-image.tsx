import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { getTranslations } from "next-intl/server";
import { env } from "@/config/env";
import { resolveLocale } from "@/i18n/translator";
import { shareFacts } from "@/lib/marketing/share";

/**
 * Image d'aperçu quand on partage un lien du site commercial (WhatsApp,
 * Facebook, LinkedIn…) : logo, accroche, « site web sur mesure », et ce qui décide à
 * cliquer : le prix du pack d'entrée et l'essai gratuit (réglages de l'admin).
 */

export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const COLORS = {
  night: "#0b1033",
  violet: "#7b3fe4",
  azure: "#2f80ff",
  white: "#ffffff",
  soft: "#c7cbe6",
};

const fonts = Promise.all([
  readFile(join(process.cwd(), "assets/fonts/bricolage-grotesque-latin-700.woff")),
  readFile(join(process.cwd(), "assets/fonts/outfit-latin-400.woff")),
]);

export async function generateImageMetadata({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "metadata" });
  return [{ id: "share", alt: t("share.title", { product: env().PRODUCT_NAME }), size, contentType }];
}

/** Logo officiel détouré (lettres blanches), en PNG : lisible par le générateur d'images. */
const logo = readFile(join(process.cwd(), "assets/brand-logo-on-dark.png")).then(
  (data) => `data:image/png;base64,${data.toString("base64")}`,
);

export default async function Image({ params }: { params: Promise<{ locale: string }> }) {
  const locale = resolveLocale((await params).locale);
  const t = await getTranslations({ locale, namespace: "home" });
  const tShare = await getTranslations({ locale, namespace: "metadata.share" });
  const facts = await shareFacts(locale);
  const offer = [
    facts.trialDays > 0 ? tShare("imageTrial", { days: facts.trialDays }) : "",
    facts.noCommitment ? tShare("imageNoCommitment") : "",
  ].filter(Boolean);
  const product = env().PRODUCT_NAME;
  const logoSrc = await logo;
  const gradient = `linear-gradient(120deg, ${COLORS.violet}, ${COLORS.azure})`;

  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "72px 80px",
        background: COLORS.night,
        position: "relative",
        fontFamily: "Body",
      }}
    >
      {/* Arcs lumineux, comme sur le logo. */}
      <div
        style={{
          position: "absolute",
          left: -300,
          top: -470,
          width: 700,
          height: 700,
          borderRadius: 9999,
          border: `3px solid ${COLORS.violet}`,
          opacity: 0.8,
        }}
      />
      <div
        style={{
          position: "absolute",
          right: -300,
          bottom: -420,
          width: 820,
          height: 820,
          borderRadius: 9999,
          border: `3px solid ${COLORS.azure}`,
          opacity: 0.8,
        }}
      />
      <img src={logoSrc} alt={product} width={350} height={132} />
      <div style={{ display: "flex", flexDirection: "column", maxWidth: 1040 }}>
        <div style={{ fontSize: 30, color: COLORS.soft, marginBottom: 18 }}>{t("hero.badge")}</div>
        <div
          style={{
            fontFamily: "Display",
            fontSize: 62,
            lineHeight: 1.08,
            color: COLORS.white,
            letterSpacing: -2,
          }}
        >
          {tShare("imageTitle")}
        </div>
        <div
          style={{
            fontFamily: "Display",
            fontSize: 62,
            lineHeight: 1.08,
            letterSpacing: -2,
            backgroundImage: gradient,
            backgroundClip: "text",
            color: "transparent",
          }}
        >
          {tShare("imageAccent")}
        </div>
        {/* Ce qui décide à cliquer : le prix du pack d'entrée, l'essai gratuit. */}
        <div style={{ display: "flex", alignItems: "center", gap: 24, marginTop: 36 }}>
          {facts.price && (
            <div
              style={{
                display: "flex",
                fontFamily: "Display",
                fontSize: 34,
                color: COLORS.white,
                backgroundImage: gradient,
                borderRadius: 9999,
                padding: "14px 32px",
                flexShrink: 0,
                whiteSpace: "nowrap",
              }}
            >
              {tShare("imagePrice", { plan: facts.plan, price: facts.price, display: facts.display })}
            </div>
          )}
          {offer.length > 0 && (
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                fontSize: 30,
                lineHeight: 1.3,
                color: COLORS.white,
              }}
            >
              {offer.map((line) => (
                <div key={line}>{line}</div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    {
      ...size,
      fonts: await fonts.then(([display, body]) => [
        { name: "Display", data: display, weight: 700 as const, style: "normal" as const },
        { name: "Body", data: body, weight: 400 as const, style: "normal" as const },
      ]),
    },
  );
}
