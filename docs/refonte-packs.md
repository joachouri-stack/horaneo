# Refonte d'Horaneo : une marque, trois solutions, trois packs

Octobre 2026. Ce document résume ce qui a été gardé, modifié et créé, ce qui est réellement disponible, et ce qui reste à décider.

## 1. Positionnement

« Votre activité. Un seul outil. Plus de liberté. » Horaneo devient le centre de gestion de l'activité du professionnel : site, réservations, clients, paiements, marketing, automatisations.

Une marque, trois solutions qui partagent le même compte, le même tableau de bord, le même abonnement :

| Solution | État |
|---|---|
| Réservation | Ouverte (en production) |
| Commerce | « Disponible bientôt » : présentée, pas de souscription |
| Formation | « Disponible bientôt » : présentée, pas de souscription |

L'état se règle dans `/admin/reglages` (Solutions).

## 2. Packs

| Pack | Prix (HT) | Points clés |
|---|---|---|
| Basic | 0 € | Fiche pro, 10 réservations/mois, 50 contacts, 10 photos, 1 utilisateur, rappels e-mail, domaine connectable |
| Pro | 39,90 €/mois | Site multipage, réservations et contacts illimités, 3 collaborateurs, plannings, Stripe et acomptes, 100 SMS/mois, codes promo, avis Google, statistiques avancées, assistance par ticket |
| Business | 46 € HT/mois | Configuration accompagnée, collaborateurs illimités, fidélisation, cartes cadeaux, 300 SMS/mois, rapports, nom de domaine offert, assistance prioritaire ; outils IA (quotas réglés, « Bientôt ») |

- Prix, quotas et fonctions : `/admin/packs` (base de données). Rien n'est écrit dans les composants.
- Prix affichés hors taxes (réglage `prices_display`), deux formules : sans engagement ou 12 mois (`commitment_months`, `offer_no_commitment`), sans frais de création.
- Le Basic actuel a été mis à jour (les sites déjà au Basic en profitent) ; les anciens packs restent en base, hors vente, pour leurs abonnés.

## 3. Ce qui est réellement disponible

| Promesse | État |
|---|---|
| Site, réservation, agenda, plannings, fichier clients, rappels e-mail et SMS, Stripe et acomptes, codes promo, avis Google, fidélité, cartes cadeaux, statistiques, résumé mensuel | Disponible |
| Limites Basic (réservations, contacts, photos, utilisateurs) | Vérifiées côté serveur |
| Chatbot IA, assistant WhatsApp, textes et images IA | « Bientôt » ; quotas prêts (compteurs, alerte au seuil, pause à la limite, recharges, remise à zéro mensuelle : `src/modules/billing/usage.ts`) |
| CRM et automatisations avancées, campagnes automatisées, SEO avancé, site en 5 langues | « Bientôt » |
| Modules Commerce et Formation | « Bientôt » (inclus dans Pro et Business à leur lancement) |
| Configuration accompagnée, nom de domaine offert, assistance prioritaire | Services assurés par l'équipe |

« Bientôt » se règle dans `/admin/reglages` (Fonctions annoncées) : décocher une fonction dès qu'elle est livrée.

## 4. Offre tablette

- Réglée dans `/admin/offres` : active ou non, nombre de places (100), réservée à l'engagement, conditions, date de fin.
- Une place est retenue à la commande du Business avec engagement, libérée sans paiement sous 24 h ou si la commande est refusée, confirmée par le premier paiement. L'équipe vérifie l'éligibilité, puis marque l'expédition.
- Les places restantes affichées sont exactes ; l'offre s'arrête d'elle-même une fois complète.

## 5. Source de vérité

`src/modules/billing/grid.ts` décrit chaque ligne (catégorie, fonction ou quota, solution concernée). Les cartes des packs, le comparatif de l'accueil et `/comparatif` en sont tirés, à partir des réglages des packs : les mêmes que ceux qui ouvrent les droits des abonnés (`tenantFeatures` / `tenantLimits`).

## 6. Conservé de l'étape précédente

Options à la carte (`/admin/options`) et leur facturation comme lignes de l'abonnement Stripe : elles ne sont plus présentées sur le site commercial, mais restent disponibles pour l'équipe.

## 7. Plus de pack gratuit à la vente (Starter)

Le Starter (19,99 € HT par mois, mêmes fonctions et limites que l'ancien Basic) remplace le Basic gratuit sur le site commercial (migration `0028_starter_plan`). Le Basic reste en base, hors vente :

- les sites qui l'avaient le gardent ;
- il reçoit les sites dont l'abonnement payant se termine. Tant qu'aucun pack gratuit n'est vendu, ces sites sont mis en pause (statut « suspendu », rien n'est supprimé) et reviennent en ligne dès le prochain abonnement payé ;
- la gérante arrête son abonnement par « Arrêter mon abonnement » (fin à l'échéance, pas avant la fin de l'engagement).

Remettre un pack gratuit en vente (Admin → Packs) rétablit l'ancien fonctionnement : retour au pack gratuit, sans mise en pause.

## 8. À décider ou à faire

1. Tarifs des recharges (IA, SMS supplémentaires déjà réglés) et unité de consommation WhatsApp selon le fournisseur.
2. Paiement à l'année : en place (sélecteur Mensuel / Annuel, 2 mois offerts par défaut, réglable dans `/admin/reglages`). Vérifier la réduction souhaitée.
3. Garde-fous anti-abus des e-mails du Basic : seuil à définir.
4. Adresse de démonstration (`/admin/reglages`) : le bouton apparaît dès qu'elle est saisie.
5. Anciens abonnés : leurs prix étaient TTC ; l'affichage passe en HT. À vérifier pour leurs factures (leurs prix Stripe ne changent pas).
6. Conditions générales de vente : engagement, offre tablette, quotas, propriété des données.

## 9. Grille à deux packs et SMS en option (novembre 2026)

Le Starter et le Pro sont réunis ; il ne reste que deux packs en vente (migration `0097_two_plans`) :

| Pack (code) | Prix (HT) | Différences |
|---|---|---|
| Pro (`pro-v2`) | 19,90 €/mois | Toutes les fonctions de l'ancien Pro, 2 collaborateurs, aucun SMS inclus, sans factures numérotées |
| Business (`business-v2`) | 32,90 €/mois | Toutes les fonctions de l'ancien Business, 5 collaborateurs, aucun SMS inclus, factures numérotées préremplies, devis préremplis |

- Les nouveaux packs ont repris les réglages de l'ancien Pro et de l'ancien Business au moment de la migration ; tout se modifie ensuite dans `/admin/packs`.
- Starter, ancien Pro et ancien Business restent en base, hors vente : leurs abonnés les gardent, à leur prix et avec leurs SMS inclus.
- SMS : aucun pack n'en inclut. La gérante active ou arrête l'option « Rappels par SMS » elle-même (Plus → Abonnement) ; elle devient une ligne de son abonnement mensuel, facturée au prorata. Les recharges ponctuelles restent possibles. Une carte sur l'accueil l'invite à l'activer (masquable 30 jours).
- Tarifs par défaut : option 7,90 € HT par mois pour 100 SMS, recharge de 100 SMS à 9 € (migrations `0099` et `0100`, seulement si l'admin n'avait rien fixé). Tout se modifie dans `/admin/options` (option, nombre de SMS par mois) et `/admin/reglages` (recharge).
- L'option n'est proposée qu'avec un abonnement mensuel payant en cours : jamais de SMS offerts par erreur.
- Une dépendance d'option déjà comprise dans le pack (ex. réservation en ligne) n'a plus à être activée séparément.

- Offre tablette : rattachée au nouveau Business (migration `0101`), toujours suspendue et invisible des prospects ; elle se réactive dans `/admin/offres`.

## 10. Devis (Business)

Documents → Devis (migration `0098_quotes`, module `src/modules/documents/quotes.ts`) :

- Nouveau devis vide, ou prérempli à partir d'un rendez-vous (« Faire un devis » sur la fiche du rendez-vous) ; les prestations du catalogue s'ajoutent en un clic (aussi dans le formulaire des factures).
- Numérotation propre par année (`D2026-0001`, préfixe et durée de validité proposée dans les réglages de facturation), date de validité sur le PDF, mention « Bon pour accord » à signer.
- PDF rangé dans Documents (dossier Devis), envoi par e-mail avec lien de téléchargement.
- La gérante note la réponse (accepté, refusé, remis en attente) ; « Transformer en facture » crée la facture avec les mêmes lignes et la même cliente. Un devis expiré est signalé, sans blocage.
- Contenu figé après émission (garde-fou en base) : pour corriger, on refait un devis. Contrairement aux factures, un devis peut aller à la corbeille.
- Mêmes réglages que les factures (régime de TVA, SIRET, adresse) : ils doivent être complets avant le premier devis.
