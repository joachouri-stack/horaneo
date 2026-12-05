import { createHash } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import * as s from "@/db/schema";
import { DEFAULT_LOCALE } from "@/i18n/locales";
import { LEGAL_KEYS } from "@/modules/legal/documents";
import type { TestDb } from "./db";

let sequence = 0;

/**
 * Crée un tenant avec AU MOINS UNE LIGNE dans chaque table qui porte un
 * tenant_id. Les tests d'isolation vérifient ensuite chaque table.
 * Utilise la connexion propriétaire (sans restriction).
 */
export async function createTenantWithData(db: TestDb, label: string) {
  sequence += 1;
  const tag = `${label}-${sequence}-${Date.now()}`;
  const [plan] = await db.select().from(s.plans).where(eq(s.plans.code, "essentiel"));

  const [user] = await db
    .insert(s.users)
    .values({ email: `${tag}@example.com`, name: label })
    .returning();
  const [tenant] = await db
    .insert(s.tenants)
    .values({ slug: tag.toLowerCase(), name: `Institut ${label}`, planId: plan.id, status: "active" })
    .returning();
  const tenantId = tenant.id;
  const [business] = await db
    .insert(s.businesses)
    .values({ tenantId, name: `Institut ${label}`, siret: "12345678900012", isPrimary: true })
    .returning();
  const businessId = business.id;

  await db.insert(s.memberships).values({ businessId, userId: user.id, tenantId });
  const [domain] = await db
    .insert(s.tenantDomains)
    .values({
      tenantId,
      hostname: `${tag.toLowerCase()}.sirine.pro`,
      type: "subdomain",
      isPrimary: true,
      status: "active",
    })
    .returning();
  await db.insert(s.businessSettings).values({ businessId, tenantId });
  await db.insert(s.redirects).values({ tenantId, fromPath: "/ancien", toPath: "/" });

  const [asset] = await db
    .insert(s.assets)
    .values({
      tenantId,
      kind: "gallery",
      storageKey: `${tag}/photo.webp`,
      mimeType: "image/webp",
      bytes: 1000,
    })
    .returning();
  await db.insert(s.sitePages).values({ tenantId, pageKey: "home" });
  const [category] = await db
    .insert(s.serviceCategories)
    .values({ businessId, tenantId, name: { fr: "Visage" }, slug: { fr: "visage" } })
    .returning();
  const [service] = await db
    .insert(s.services)
    .values({
      businessId,
      tenantId,
      categoryId: category.id,
      name: { fr: "Soin" },
      durationMinutes: 60,
      priceCents: 6000,
    })
    .returning();
  const [staff] = await db
    .insert(s.staffMembers)
    .values({ businessId, tenantId, name: "Léa", photoAssetId: asset.id })
    .returning();
  await db.insert(s.staffServices).values({ businessId, tenantId, staffId: staff.id, serviceId: service.id });
  // Forfait : le soin et une seconde prestation.
  const [extra] = await db
    .insert(s.services)
    .values({ businessId, tenantId, name: { fr: "Massage" }, durationMinutes: 30, priceCents: 3000 })
    .returning();
  const [forfait] = await db
    .insert(s.services)
    .values({
      businessId,
      tenantId,
      name: { fr: "Forfait" },
      durationMinutes: 90,
      priceCents: 8000,
      isPackage: true,
    })
    .returning();
  await db.insert(s.servicePackageItems).values([
    { businessId, tenantId, packageId: forfait.id, serviceId: service.id, position: 0 },
    { businessId, tenantId, packageId: forfait.id, serviceId: extra.id, position: 1 },
  ]);
  await db.insert(s.testimonials).values({ tenantId, authorName: "Camille", text: { fr: "Super" } });

  await db
    .insert(s.openingHours)
    .values({ businessId, tenantId, weekday: 1, opensAt: "09:00", closesAt: "18:00" });
  await db
    .insert(s.staffSchedules)
    .values({ businessId, tenantId, staffId: staff.id, weekday: 1, startsAt: "09:00", endsAt: "18:00" });
  await db.insert(s.timeOff).values({
    businessId,
    tenantId,
    staffId: staff.id,
    kind: "leave",
    startsAt: new Date("2026-12-24T00:00:00Z"),
    endsAt: new Date("2026-12-26T00:00:00Z"),
  });

  const [customer] = await db
    .insert(s.customers)
    .values({
      businessId,
      tenantId,
      firstName: "Camille",
      email: `client-${tag}@example.com`,
      phone: "+33612345678",
    })
    .returning();
  const [promo] = await db
    .insert(s.promoCodes)
    .values({ businessId, tenantId, code: "BIENVENUE", discountType: "percent", discountValue: 10 })
    .returning();
  const [appointment] = await db
    .insert(s.appointments)
    .values({
      businessId,
      tenantId,
      customerId: customer.id,
      staffId: staff.id,
      promoCodeId: promo.id,
      startsAt: new Date("2026-11-16T09:00:00Z"),
      endsAt: new Date("2026-11-16T10:00:00Z"),
      blockedUntil: new Date("2026-11-16T10:00:00Z"),
      status: "confirmed",
      source: "online",
      totalCents: 6000,
      depositCents: 1800,
    })
    .returning();
  await db.insert(s.appointmentItems).values({
    businessId,
    tenantId,
    appointmentId: appointment.id,
    serviceId: service.id,
    position: 1,
    serviceName: { fr: "Soin" },
    durationMinutes: 60,
    priceCents: 6000,
  });
  await db.insert(s.usageCounters).values({ tenantId, period: "2026-11", onlineBookings: 1 });

  const [payment] = await db
    .insert(s.payments)
    .values({
      businessId,
      tenantId,
      appointmentId: appointment.id,
      stripePaymentIntentId: `pi_${tag}`,
      stripeAccountId: `acct_${tag}`,
      amountCents: 1800,
      currency: "EUR",
      status: "succeeded",
    })
    .returning();
  await db.insert(s.refunds).values({ businessId, tenantId, paymentId: payment.id, amountCents: 1800 });
  // Étape 9 bis (l'historique des prix est rempli par la base à la création de la prestation).
  const [promotion] = await db
    .insert(s.promotions)
    .values({
      businessId,
      tenantId,
      title: { fr: "Offre d'automne" },
      discountType: "percent",
      discountValue: 20,
      startsOn: "2026-11-01",
      endsOn: "2026-11-30",
    })
    .returning();
  await db
    .insert(s.promotionServices)
    .values({ businessId, tenantId, promotionId: promotion.id, serviceId: service.id });
  await db
    .insert(s.googleReviews)
    .values({ businessId, tenantId, placeId: `place-${tag}`, rating: 4.9, total: 12 });
  const [giftCard] = await db
    .insert(s.giftCards)
    .values({
      businessId,
      tenantId,
      codeHash: createHash("sha256").update(tag).digest("hex"),
      codeLast4: "ABCD",
      status: "active",
      initialCents: 5000,
      balanceCents: 5000,
      purchaserName: "Camille",
      purchaserEmail: `client-${tag}@example.com`,
      sendAt: new Date("2026-11-01T09:00:00Z"),
      expiresAt: new Date("2027-11-01T09:00:00Z"),
    })
    .returning();
  await db
    .insert(s.giftCardTransactions)
    .values({ businessId, tenantId, giftCardId: giftCard.id, kind: "purchase", amountCents: 5000 });
  // Boutique (solution Commerce).
  const [product] = await db
    .insert(s.products)
    .values({ businessId, tenantId, name: { fr: "Sérum éclat" }, priceCents: 2900, stockQuantity: 5 })
    .returning();
  await db
    .insert(s.productVariants)
    .values({ businessId, tenantId, productId: product.id, name: { fr: "30 ml" }, stockQuantity: 3 });
  const [shopOrder] = await db
    .insert(s.shopOrders)
    .values({
      businessId,
      tenantId,
      customerName: "Camille",
      customerEmail: `client-${tag}@example.com`,
      totalCents: 2900,
      status: "paid",
    })
    .returning();
  await db.insert(s.shopOrderItems).values({
    businessId,
    tenantId,
    orderId: shopOrder.id,
    productId: product.id,
    name: "Sérum éclat",
    unitPriceCents: 2900,
    quantity: 1,
  });
  await db.insert(s.subscriptions).values({ tenantId, planId: plan.id, status: "active" });
  const [order] = await db
    .insert(s.orders)
    .values({
      userId: user.id,
      planId: plan.id,
      businessName: `Institut ${label}`,
      activity: "beauté",
      phone: "+33612345678",
      status: "done",
      tenantId,
    })
    .returning();
  // Parrainage dont ce site est la marraine.
  await db.insert(s.referrals).values({ tenantId, orderId: order.id, rewardMonths: 1, status: "rewarded" });
  await db.insert(s.siteSetups).values({ tenantId, answers: { activity: "Soins" } });

  await db.insert(s.messageLog).values({
    businessId,
    tenantId,
    appointmentId: appointment.id,
    channel: "email",
    templateKey: "booking_confirmation",
    recipient: `client-${tag}@example.com`,
    locale: "fr",
  });
  await db
    .insert(s.updateRequests)
    .values({ tenantId, createdByUserId: user.id, subject: "Logo", message: "Nouveau logo" });
  await db.insert(s.auditLog).values({ action: "tenant.created", tenantId, actorUserId: user.id });
  // Espace des clientes et fidélité.
  const soon = new Date("2030-01-01T00:00:00Z");
  const identifier = `client-${tag}@example.com`;
  await db.insert(s.customerLoginCodes).values({
    tenantId,
    channel: "email",
    identifier,
    secretHash: tag.padEnd(64, "a"),
    expiresAt: soon,
  });
  await db.insert(s.customerSessions).values({
    tenantId,
    channel: "email",
    identifier,
    tokenHash: tag.padEnd(64, "b"),
    expiresAt: soon,
  });
  // Campagne e-mail envoyée, avec sa destinataire.
  const [campaign] = await db
    .insert(s.campaigns)
    .values({ businessId, tenantId, subject: "Offre de Noël", status: "sent" })
    .returning();
  await db.insert(s.campaignRecipients).values({
    businessId,
    tenantId,
    campaignId: campaign.id,
    customerId: customer.id,
    email: "fixture@example.com",
    status: "sent",
  });
  // Historique de l'accord pour les offres (preuve CNIL).
  await db
    .insert(s.customerConsentEvents)
    .values({ businessId, tenantId, customerId: customer.id, granted: true, source: "booking" });
  await db.insert(s.loyaltyEvents).values({
    businessId,
    tenantId,
    customerId: customer.id,
    kind: "manual_adjustment",
    points: 1,
  });
  await db.insert(s.loyaltyRewards).values({
    businessId,
    tenantId,
    customerId: customer.id,
    label: "Soin offert",
    visitsRequired: 10,
    expiresAt: soon,
  });
  await db
    .insert(s.customerDataRequests)
    .values({ businessId, tenantId, customerId: customer.id, kind: "export" });
  await db.insert(s.managerNotificationReads).values({ businessId, tenantId, userId: user.id, seenAt: soon });
  await db.insert(s.managerNotes).values({ businessId, tenantId, userId: user.id, body: "Note" });
  await db
    .insert(s.smsPacks)
    .values({ tenantId, quantity: 100, remaining: 100, priceCents: 800, status: "paid" });
  const [option] = await db.select().from(s.planOptions).where(eq(s.planOptions.code, "google-reviews"));
  await db.insert(s.tenantOptions).values({ tenantId, optionId: option.id });
  const [offer] = await db.select().from(s.launchOffers).limit(1);
  await db.insert(s.launchOfferClaims).values({ offerId: offer.id, tenantId, status: "shipped" });
  await db.insert(s.quotaUsage).values({ tenantId, period: "2026-10", key: "aiTexts", used: 3 });
  const [documentCategory] = await db
    .insert(s.documentCategories)
    .values({ businessId, tenantId, name: "Factures" })
    .returning();
  const [document] = await db
    .insert(s.documents)
    .values({
      businessId,
      tenantId,
      title: "Facture",
      categoryId: documentCategory.id,
      customerId: customer.id,
      mimeType: "application/pdf",
      bytes: 10,
    })
    .returning();
  await db.insert(s.documentVersions).values({
    businessId,
    tenantId,
    documentId: document.id,
    number: 1,
    storageKey: `documents/${tag}/v1.bin`,
    mimeType: "application/pdf",
    bytes: 10,
    sha256: "0".repeat(64),
    keyId: "auth1",
  });
  await db
    .insert(s.documentEvents)
    .values({ businessId, tenantId, documentId: document.id, documentTitle: "Facture", action: "imported" });
  const [signatureRequest] = await db
    .insert(s.signatureRequests)
    .values({
      businessId,
      tenantId,
      documentId: document.id,
      sourceVersionId: document.id,
      sourceSha256: "0".repeat(64),
      expiresAt: soon,
    })
    .returning();
  await db.insert(s.signatureSigners).values({
    businessId,
    tenantId,
    requestId: signatureRequest.id,
    position: 1,
    name: "Signataire",
    email: `${tag}-signataire@example.com`,
    page: 1,
    x: 10,
    y: 10,
    width: 170,
    height: 60,
  });
  await db.insert(s.documentShares).values({
    businessId,
    tenantId,
    documentId: document.id,
    versionId: document.id,
    expiresAt: soon,
  });
  const [formTemplate] = await db
    .insert(s.formTemplates)
    .values({ businessId, tenantId, title: "Fiche", fields: [] })
    .returning();
  await db.insert(s.formResponses).values({
    businessId,
    tenantId,
    templateId: formTemplate.id,
    customerId: customer.id,
    snapshot: { title: "Fiche", intro: "", fields: [], requireSignature: true, kind: "form" },
  });
  await db.insert(s.invoiceCounters).values({ businessId, tenantId, kind: "invoice", year: 2026, last: 1 });
  await db.insert(s.invoices).values({
    businessId,
    tenantId,
    kind: "invoice",
    number: "F2026-0001",
    year: 2026,
    sequence: 1,
    customerName: "Cliente",
    lines: [{ label: "Soin", quantity: 1, unitCents: 5000, vatRate: 0 }],
    totalCents: 5000,
    vatCents: 0,
    vatRegime: "franchise",
    seller: {
      name: "Institut",
      legalName: null,
      siret: null,
      vatNumber: null,
      address: null,
      email: null,
      phone: null,
    },
  });
  await db.insert(s.quoteCounters).values({ businessId, tenantId, year: 2026, last: 1 });
  await db.insert(s.quotes).values({
    businessId,
    tenantId,
    number: "D2026-0001",
    year: 2026,
    sequence: 1,
    validUntil: "2026-12-31",
    customerName: "Cliente",
    lines: [{ label: "Soin", quantity: 1, unitCents: 5000, vatRate: 0 }],
    totalCents: 5000,
    vatCents: 0,
    vatRegime: "franchise",
    seller: {
      name: "Institut",
      legalName: null,
      siret: null,
      vatNumber: null,
      address: null,
      email: null,
      phone: null,
    },
  });
  await db.insert(s.documentAssets).values({
    businessId,
    tenantId,
    kind: "signature",
    userId: user.id,
    name: "Signature",
    storageKey: `documents/${tag}/signature.bin`,
    keyId: "auth1",
    width: 10,
    height: 5,
    bytes: 10,
  });

  return { tenant, business, user, domain, service, staff, customer, appointment };
}

/**
 * Ouvre la commande en ligne des packs payants : publie les trois pages
 * légales (texte de test). Renvoie de quoi les retirer après les tests.
 */
export async function openSales(db: TestDb) {
  const rows = await db
    .insert(s.legalDocuments)
    .values(
      LEGAL_KEYS.map((key) => ({
        key,
        locale: DEFAULT_LOCALE,
        version: 1000 + Math.floor(Math.random() * 1_000_000),
        title: key,
        content: "Texte de test.",
        publishedAt: new Date(),
      })),
    )
    .returning({ id: s.legalDocuments.id });
  return () =>
    db.delete(s.legalDocuments).where(
      inArray(
        s.legalDocuments.id,
        rows.map((row) => row.id),
      ),
    );
}
