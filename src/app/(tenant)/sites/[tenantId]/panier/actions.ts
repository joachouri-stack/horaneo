"use server";

import { z } from "zod";
import { withTenant } from "@/db/access";
import { storage } from "@/lib/storage";
import { attemptForContacts, publicLimits } from "@/lib/site/current";
import { openShop } from "@/lib/site/shop";
import { AppError, type AppErrorCode } from "@/modules/errors";
import { sendQueuedSoon } from "@/lib/jobs/tick";
import { paymentGateway } from "@/lib/payments/stripe";
import { cartInput, lineKey, priceCart } from "@/modules/shop/catalog";
import {
  checkoutInput,
  orderReference,
  startShopCheckout,
  syncShopOrderPayment,
} from "@/modules/shop/orders";
import { deliveryFee, shopFulfillment } from "@/modules/shop/settings";
import { productPath } from "@/modules/site/paths";

/** Panier de la boutique : relu en base à chaque affichage (prix, stock, produits encore en vente). */

export type ShopResult<T> = { ok: true; data: T } | { ok: false; error: AppErrorCode; field?: string };

async function run<T>(fn: () => Promise<T>): Promise<ShopResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (error) {
    if (error instanceof AppError) return { ok: false, error: error.code, field: error.field };
    if (error instanceof z.ZodError) return { ok: false, error: "invalid" };
    throw error;
  }
}

export type CartView = {
  lines: {
    /** Clé de l'article (produit et variante), celle du panier du navigateur. */
    key: string;
    productId: string;
    variantId: string | null;
    name: string;
    href: string;
    photoUrl: string | null;
    priceCents: number;
    quantity: number;
    available: number | null;
    ok: boolean;
    totalCents: number;
  }[];
  removed: string[];
  totalCents: number;
  currency: string | null;
  ready: boolean;
  /** Modes de remise proposés par l'entreprise, avec les frais de livraison de ce panier. */
  fulfillment: {
    pickup: boolean;
    delivery: boolean;
    deliveryFeeCents: number;
    freeDeliveryFromCents: number | null;
  };
};

export async function viewCartAction(
  business: string,
  items: z.input<typeof cartInput>,
): Promise<ShopResult<CartView>> {
  return run(async () => {
    const { site, businessId, locale } = await openShop(business);
    if (!publicLimits.availability.attempt(site.ip)) throw new AppError("rate_limited");
    const { cart, settings } = await withTenant(
      site.tenantId,
      async (tx) => ({
        cart: await priceCart(tx, site.tenantId, businessId, items, locale),
        settings: await shopFulfillment(tx, businessId),
      }),
      undefined,
      businessId,
    );
    const store = storage();
    return {
      lines: cart.lines.map((line) => ({
        key: lineKey(line.product.id, line.variant?.id),
        productId: line.product.id,
        variantId: line.variant?.id ?? null,
        name: line.name,
        href: productPath(line.product.id),
        photoUrl: line.product.photo ? store.publicUrl(line.product.photo.key) : null,
        priceCents: line.unitPriceCents,
        quantity: line.quantity,
        available: line.available,
        ok: line.ok,
        totalCents: line.totalCents,
      })),
      removed: cart.removed,
      totalCents: cart.totalCents,
      currency: cart.currency,
      ready: cart.ready,
      fulfillment: {
        pickup: settings.pickup,
        delivery: settings.delivery,
        deliveryFeeCents: deliveryFee(settings, cart.totalCents),
        freeDeliveryFromCents: settings.freeDeliveryFromCents,
      },
    };
  });
}

export type ShopCheckout = {
  orderId: string;
  reference: string;
  amountCents: number;
  currency: string;
  holdExpiresAt: string;
  payment: { clientSecret: string; accountId: string; publishableKey: string };
};

/** Commande : panier relu en base, stock réservé, paiement créé sur le compte de l'entreprise. */
export async function startCheckoutAction(
  business: string,
  raw: Omit<z.input<typeof checkoutInput>, "locale">,
): Promise<ShopResult<ShopCheckout>> {
  return run(async () => {
    const { site, businessId, locale } = await openShop(business);
    if (!publicLimits.booking.attempt(site.ip)) throw new AppError("rate_limited");
    if (!site.preview && !attemptForContacts(site.tenantId, [raw.customerEmail, raw.customerPhone]))
      throw new AppError("rate_limited");
    return withTenant(
      site.tenantId,
      (tx) => startShopCheckout(tx, site.tenantId, { ...raw, locale }, paymentGateway()),
      undefined,
      businessId,
    );
  });
}

export type OrderOutcome = { status: string; reference: string; fulfillment: "pickup" | "delivery" };

/** Après le paiement dans le navigateur : la commande est confirmée dès que Stripe confirme. */
export async function confirmOrderAction(
  business: string,
  orderId: string,
): Promise<ShopResult<OrderOutcome>> {
  return run(async () => {
    const { site, businessId } = await openShop(business);
    if (!publicLimits.manage.attempt(site.ip)) throw new AppError("rate_limited");
    const order = await withTenant(
      site.tenantId,
      (tx) => syncShopOrderPayment(tx, site.tenantId, z.uuid().parse(orderId), paymentGateway()),
      undefined,
      businessId,
    );
    sendQueuedSoon();
    return { status: order.status, reference: orderReference(order.id), fulfillment: order.fulfillment };
  });
}
