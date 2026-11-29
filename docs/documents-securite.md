# Rubrique Documents : sécurité, packs et données de santé

Rapport de fin des lots 1 à 9. Il dit comment les documents des entreprises
sont protégés, ce qui est vérifié par des tests, et ce qu'il reste à décider.

## 1. Ce que contient la rubrique

| Lot | Contenu |
|---|---|
| 1 | Import (PDF, photos converties en PDF), catégories, recherche, fiche cliente, corbeille, journal |
| 2 | Scanner au téléphone : recadrage, filtres, lecture du texte (français) |
| 3 | Visionneuse, « Modifier » (texte, zones cachées), versions |
| 4 | Pages : réorganiser, tourner, fusionner, extraire |
| 5 | Signatures et tampons de l'entreprise, images |
| 6 | Signature par des tiers (lien par e-mail), certificat avec piste d'audit |
| 7 | PDF protégé par mot de passe, PDF/A, images, ZIP, liens de partage |
| 8 | Factures et avoirs numérotés, formulaires et décharges liés aux prestations |
| 9 | Présentation dans les packs, droits, tests de sécurité, ce rapport |

## 2. Répartition par pack

Réglable dans Admin → Packs (fonctions et quotas en base, rien d'écrit en dur).

| | Basic | Starter | Pro | Business |
|---|---|---|---|---|
| Rubrique Documents | — | ✓ | ✓ | ✓ |
| Documents rangés | — | 200 | 1 000 | illimité |
| Stockage | — | 1 Go | 5 Go | 20 Go |
| Signatures par des clientes, par mois | — | 10 | 50 | 200 |
| PDF protégé, partage avec mot de passe | — | — | ✓ | ✓ |
| Factures et avoirs | — | — | ✓ | ✓ |
| Formulaires et décharges | — | — | ✓ | ✓ |
| Tampon électronique | — | — | — | ✓ |

Les factures et les PDF de formulaires signés sont toujours rangés, même si le
quota est atteint : ce sont des pièces obligatoires.

## 3. Comment les documents sont protégés

**Séparation entre entreprises.**
- Chaque table de la rubrique porte l'établissement et l'entreprise, avec des règles d'accès dans la base (RLS) activées et forcées.
- Une entreprise ne lit ni ne modifie jamais les lignes d'une autre, même sur le même site.
- C'est vérifié par `tests/db/isolation.test.ts`, qui couvre toutes les tables, et par les tests de chaque lot (« un autre site ne voit rien »).

**Fichiers chiffrés.**
- Chaque fichier est chiffré (AES-256-GCM) avant d'être stocké. Le stockage ne contient jamais un PDF en clair.
- Clé : `DOCUMENTS_ENCRYPTION_KEY` si elle est définie, sinon une clé dérivée de `BETTER_AUTH_SECRET`.
- ⚠️ **Ne jamais changer `BETTER_AUTH_SECRET`** tant que `DOCUMENTS_ENCRYPTION_KEY` n'est pas définie : les documents ne pourraient plus être lus.

**Aucune adresse publique permanente.**
- Un fichier ne s'ouvre que par un lien signé, créé pour une personne qui a le droit de le voir, et valable 15 minutes.
- Les liens envoyés par e-mail sont signés eux aussi, avec une clé différente pour chaque usage : signature, formulaire, partage.
- Ces liens sont revérifiés en base à chaque ouverture : expiration, annulation, document à la corbeille. Une signature annulée ou un partage désactivé ne donne plus rien.

**Mots de passe.**
- Le mot de passe d'un PDF protégé n'est gardé nulle part.
- Celui d'un lien de partage n'est gardé que sous forme d'empreinte (scrypt).
- Les essais sur une page publique sont limités.

**Droits dans l'espace.**
- Un collaborateur n'a accès à la rubrique que si la gérante coche « Documents ».
- Les tampons et les réglages de facturation restent réservés à la gérante.
- Chaque action revérifie les droits : `managerMutation` côté gérante, `adminMutation` côté admin.

**Journal.**
- Chaque document garde son journal : import, consultation (une fois par quart d'heure), téléchargement, modification, signature, partage, envoi, corbeille.
- Le journal est gardé même après la suppression définitive du document.
- Le journal n'est ni modifiable ni supprimable depuis l'espace gérante.

**Corbeille.**
- Un document mis à la corbeille est supprimé définitivement après 30 jours, fichiers compris, par la tâche planifiée.
- Une facture ou un avoir émis ne va jamais à la corbeille.

**Factures.**
- Le numéro est continu par année et par entreprise, sans trou.
- Le contenu est figé : la base refuse de modifier ou de supprimer une facture émise. Une erreur se corrige par un avoir.

**Preuves.**
- Une signature par une cliente est suivie d'un certificat : empreinte SHA-256 du document, dates, adresse IP, appareil, historique.
- Un formulaire signé garde aussi les preuves de remplissage.

### Tests qui le vérifient

- `tests/db/isolation.test.ts` : droits et règles d'accès de toutes les tables.
- `tests/db/documents.test.ts`, `signatures.test.ts`, `sharing.test.ts`, `invoices.test.ts`, `forms.test.ts` : chaque fonction, avec les refus attendus (autre site, pack, quota, lien fermé).
- `tests/documents-units.test.ts` : chiffrement (fichier modifié refusé), liens expirés ou modifiés.
- `tests/documents-security-units.test.ts` : liens falsifiés refusés par les adresses de fichiers, clés propres à chaque usage, droits des collaborateurs, données de santé désactivées.

## 4. Données de santé

**Décision actuelle : masquées** (`DOCUMENT_HEALTH_DATA_ENABLED = false`).
- Aucune catégorie « Ordonnances » ou « Questionnaire médical » n'est proposée.
- L'éditeur de formulaires rappelle de ne pas poser de questions de santé (traitements, allergies, grossesse…).

**Pourquoi.** En France, héberger des données de santé pour le compte d'un professionnel demande un hébergeur certifié HDS. Le serveur actuel (VPS) et le stockage R2 ne le sont pas. Aucune décision d'hébergement n'a été prise.

**Pour ouvrir ces données un jour, il faudrait :**
1. Choisir un hébergement certifié HDS pour la base et les fichiers, puis y déplacer ces données.
2. Signer un contrat de sous-traitance avec cet hébergeur, et adapter les CGV et la politique de confidentialité.
3. Ajouter le consentement explicite de la cliente et une durée de conservation.
4. Passer `DOCUMENT_HEALTH_DATA_ENABLED` à `true` : c'est le seul réglage qui rouvre ces catégories.

## 5. À faire de ton côté (configuration)

- **`DOCUMENTS_ENCRYPTION_KEY`** (recommandé) : une clé aléatoire d'au moins 32 caractères, à ajouter dans Coolify et à garder précieusement. Les documents déjà importés restent lisibles avec l'ancienne clé.
- **`R2_DOCUMENTS_BUCKET`** (recommandé) : un compartiment privé réservé aux documents, avec le versionnage activé chez Cloudflare. Sans lui, les documents sont dans le même stockage que les photos. La sauvegarde de nuit (`pnpm files:backup`) ne copie que le stockage local.
- **qpdf et Ghostscript** : installés automatiquement par `nixpacks.toml`. Sans eux, le mot de passe et le PDF/A affichent « non disponible ».

## 6. Limites connues

- Signature électronique « simple » : elle convient pour un devis, une décharge ou un contrat courant, pas pour un acte qui demande une signature « avancée » (identité vérifiée).
- La lecture du texte des scans ne connaît que le français.
- Les factures n'enregistrent pas les encaissements : ce n'est pas un logiciel de caisse.
- Facture électronique (réforme 2026-2027) : concerne surtout les factures entre professionnels. Rien de prévu à ce stade.
- Pas de relance automatique d'un formulaire non rempli.
