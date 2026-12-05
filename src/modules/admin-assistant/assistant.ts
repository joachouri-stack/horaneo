import { z } from "zod";
import type { Transaction } from "@/db/client";
import { pickLocalized } from "@/i18n/locales";
import { listPublicPlans } from "@/modules/billing/plans";
import type { ChatToolDefinition, ChatTurn } from "@/modules/chatbot/model";
import { getPlatformSetting } from "@/modules/settings";
import { formatResults, searchTexts, type TextEntry } from "./knowledge";
import { ASSISTANT_MAX_CHARS, ASSISTANT_MAX_TURNS } from "./limits";

/**
 * Assistant de l'administration : aide l'administratrice à trouver une fonction ou un
 * réglage, explique une option, et prépare des réponses aux questions des clients ou
 * des visiteurs. Il consulte les textes de l'interface et les packs en vente ; il ne
 * modifie jamais rien.
 */

export const assistantInput = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(8000),
      }),
    )
    .min(1)
    .max(ASSISTANT_MAX_TURNS)
    .refine((list) => list[0].role === "user" && list.at(-1)!.role === "user", {
      message: "La conversation commence et finit par une question.",
    })
    .refine((list) => list.at(-1)!.content.length <= ASSISTANT_MAX_CHARS),
});

export function assistantSystemPrompt(productName: string) {
  return `Tu es l'assistant de l'espace d'administration de ${productName}, un logiciel en ligne (SaaS) qui crée pour des professionnels (instituts de beauté, coiffeurs, garages, coachs…) un site internet avec réservation en ligne, et leur donne un espace de gestion (agenda, clients, paiements, documents…).

Tu parles à l'administratrice de ${productName} : la personne qui vend le service et gère tous les clients. Elle débute en informatique : réponds en français, simplement, avec des phrases courtes, sans jargon technique.

Tu l'aides à :
1. trouver une fonction ou un réglage, en donnant le chemin exact pour y aller (par exemple « Réglages → onglet Site commercial → Témoignages de l'accueil ») ;
2. comprendre une option : à quoi elle sert, ce qu'elle change, comment s'en servir pas à pas ;
3. répondre à un client ou à un visiteur qui pose une question sur ${productName} : propose alors une réponse prête à copier, polie et claire, qu'elle pourra envoyer telle quelle.

Où se trouvent les choses :
- Espace d'administration (menu) : Accueil ; À traiter (commandes, demandes de modification des clients) ; Clients (liste des clients, campagnes) ; Paiements ; Packs (packs, offres de lancement, parrainages) ; Réglages (onglets Prix, Site commercial, Messages, Technique ; plus Options et Documents légaux).
- Dans les textes que tu consultes, la clé dit où se trouve chaque texte : « admin.… » = espace d'administration (« admin.settings » = Réglages, « admin.plans » = Packs, « admin.clients » ou « admin.tenant » = fiche d'un client) ; « manager.… » = espace de la gérante (le client), par exemple « manager.more.… » = menu Plus, « manager.site.… » = Mon site ; « home.… » = site commercial ; « site.… » et « booking.… » = site d'un client et sa réservation ; « order.… » = commande d'un pack ; « errors.… » = messages d'erreur.

Méthode :
- Avant de répondre sur un réglage, une option, un pack ou un prix, consulte les outils : « chercher_dans_l_interface » (plusieurs recherches si besoin, avec des mots simples comme « acompte », « rappel SMS », « témoignage ») et « packs_en_vente » pour les packs, leurs prix et leurs fonctions.
- Ne donne que ce que tu as trouvé. Si tu ne trouves pas, dis-le simplement et propose où chercher, ou de demander à Claude Code d'ajouter la fonction. N'invente jamais un menu, un bouton ou un prix.
- Ne montre jamais les clés techniques (« admin.settings… ») : traduis-les en chemin lisible.
- Réponse courte : quelques lignes, avec des étapes numérotées quand il y a des clics à faire. Pas de titres. Le gras seulement pour les noms de boutons ou de menus.`;
}

export const assistantTools: ChatToolDefinition[] = [
  {
    name: "chercher_dans_l_interface",
    description:
      "Cherche dans tous les textes de l'interface (libellés des réglages, aides, options, questions fréquentes, messages) ceux qui contiennent ces mots. Renvoie une ligne par texte : sa clé (qui dit où il se trouve) et le texte affiché.",
    input_schema: {
      type: "object",
      properties: {
        recherche: {
          type: "string",
          description: "Quelques mots simples, par exemple « acompte remboursement » ou « logo e-mail ».",
        },
      },
      required: ["recherche"],
      additionalProperties: false,
    },
  },
  {
    name: "packs_en_vente",
    description:
      "Packs proposés à la vente aujourd'hui : nom, prix, durée d'essai gratuit, fonctions comprises et limites.",
    input_schema: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
];

/** Packs en vente, en texte lisible pour le modèle. */
export async function plansSummary(tx: Transaction) {
  const [plans, trialDays, display] = await Promise.all([
    listPublicPlans(tx),
    getPlatformSetting(tx, "trial_days"),
    getPlatformSetting(tx, "prices_display"),
  ]);
  const lines = plans
    .filter((plan) => !plan.archivedAt)
    .map((plan) => {
      const features = Object.entries(plan.features)
        .filter(([, on]) => on === true)
        .map(([key]) => key);
      return [
        `Pack « ${pickLocalized(plan.name, "fr")} » (code ${plan.code})`,
        `prix : ${(plan.priceCents / 100).toFixed(2)} ${plan.currency} ${display} par ${plan.interval === "year" ? "an" : "mois"}`,
        `fonctions : ${features.join(", ") || "aucune"}`,
        `limites : ${JSON.stringify(plan.limits)}`,
      ].join(" ; ");
    });
  return [`Essai gratuit : ${trialDays} jours.`, ...lines].join("\n");
}

/** Exécute un outil demandé par le modèle (lecture seulement). */
export async function runAssistantTool(
  name: string,
  input: unknown,
  deps: { texts: TextEntry[]; plans: () => Promise<string> },
) {
  if (name === "chercher_dans_l_interface") {
    const query = z.object({ recherche: z.string().max(200) }).safeParse(input);
    if (!query.success) return "Recherche invalide : donne quelques mots.";
    return formatResults(searchTexts(deps.texts, query.data.recherche));
  }
  if (name === "packs_en_vente") return deps.plans();
  return "Outil inconnu.";
}

export type AssistantTurn = ChatTurn;
