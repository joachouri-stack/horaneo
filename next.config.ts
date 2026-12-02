import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { parseEnabledLocales } from "./src/i18n/enabled";

// Langues activées : chaque langue doit avoir son fichier de traduction.
const enabledLocales = parseEnabledLocales(process.env.ENABLED_LOCALES);
for (const locale of enabledLocales) {
  const file = path.join(process.cwd(), "messages", `${locale}.json`);
  if (!existsSync(file)) {
    throw new Error(`ENABLED_LOCALES contient "${locale}" mais ${file} n'existe pas.`);
  }
}

// Fichiers JS/CSS/polices servis depuis un bucket R2 public (voir scripts/upload-static-assets.mjs).
// Vide : servis par le site lui-même. Lu à la construction : à définir comme variable de build.
const staticAssetsUrl = process.env.STATIC_ASSETS_URL?.trim().replace(/\/$/, "") || undefined;
if (staticAssetsUrl && !/^https:\/\/[^/]+$/.test(staticAssetsUrl)) {
  throw new Error(`STATIC_ASSETS_URL doit être une adresse https sans chemin (ex. https://static.exemple.fr).`);
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  assetPrefix: staticAssetsUrl,
  // Lecture du texte des PDF côté serveur (rubrique Documents) : chargé tel quel depuis node_modules.
  serverExternalPackages: ["pdfjs-dist"],
  images: {
    // Photos des clients : stockage local (/media) ou domaine public R2.
    // Images du site commercial : /images.
    localPatterns: [
      { pathname: "/media/**", search: "" },
      { pathname: "/images/**", search: "" },
      // Logo et emblème : redimensionnés à leur taille d'affichage.
      { pathname: "/brand/**", search: "" },
    ],
    remotePatterns: process.env.R2_PUBLIC_URL
      ? [new URL(`${process.env.R2_PUBLIC_URL.replace(/\/$/, "")}/**`)]
      : [],
    formats: ["image/avif", "image/webp"],
  },
  experimental: {
    // Envoi de photos jusqu'à 10 Mo (plus la marge du formulaire).
    serverActions: { bodySizeLimit: "12mb" },
    // Même limite au niveau du proxy (10 Mo par défaut : au-delà, l'envoi échouait en erreur 500).
    proxyClientMaxBodySize: "12mb",
  },
  env: {
    NEXT_PUBLIC_ENABLED_LOCALES: enabledLocales.join(","),
  },
};

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

export default withNextIntl(nextConfig);
