import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { PushSettings } from "@/components/manager/PushSettings";
import { env } from "@/config/env";
import { vapidPublicKey } from "@/lib/push/send";
import { ui } from "@/components/ui/styles";
import { Link } from "@/i18n/navigation";
import { pickLocalized } from "@/i18n/locales";
import { resolveLocale } from "@/i18n/translator";
import { adminQuery } from "@/lib/admin/mutation";
import { requireAdmin } from "@/lib/auth/session";
import { PLATFORM_CURRENCY } from "@/config/billing";
import { formatMoney } from "@/lib/format";
import { billingGateway } from "@/lib/payments/stripe-billing";
import { paymentGateway } from "@/lib/payments/stripe";
import { liveRevenue } from "@/modules/billing/admin";
import { getPlatformSetting } from "@/modules/settings";
import { listPendingOrders } from "@/modules/orders/orders";
import { salesOpen } from "@/modules/legal/documents";
import { getDashboardStats } from "@/modules/tenants/queries";
import { siteReadiness } from "@/modules/tenants/readiness";

export async function generateMetadata({ params }: PageProps<"/[locale]/admin">): Promise<Metadata> {
  const t = await getTranslations({ locale: resolveLocale((await params).locale), namespace: "admin" });
  return { title: t("metaTitle") };
}

/** Pictogrammes des chiffres (traits fins, comme le menu). */
const STAT_ICONS = {
  clients:
    "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 19v-1a4 4 0 0 0-3-3.87M16 2.13a4 4 0 0 1 0 7.75",
  revenue: "M3 6h18v12H3zM3 10h18M7 15h3",
  trial:
    "M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7",
  new: "M12 5v14M5 12h14",
  cancelled: "M18 6 6 18M6 6l12 12",
} as const;

function Stat({
  label,
  value,
  hint,
  icon,
  href,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: keyof typeof STAT_ICONS;
  href: string | { pathname: string; query?: Record<string, string> };
}) {
  return (
    <Link
      href={href}
      className="group flex h-full flex-col rounded-[1.2rem] border border-hairline bg-white p-4 shadow-[0_1px_2px_rgba(15,24,48,.04)] transition hover:border-accent-line hover:shadow-[0_10px_24px_-16px_rgba(91,70,240,.45)]"
    >
      <span className="flex items-start justify-between gap-2">
        <span className="text-sm leading-snug text-ink-soft">{label}</span>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-[18px]"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={STAT_ICONS[icon]} />
          </svg>
        </span>
      </span>
      <span className="mt-2 font-display text-2xl font-semibold tracking-[-0.02em] text-night">{value}</span>
      {hint && <span className="mt-1 text-sm leading-snug text-ink-soft">{hint}</span>}
    </Link>
  );
}

type Todo = {
  key: string;
  text: string;
  href: string | { pathname: string; query?: Record<string, string> };
  action: string;
  urgent?: boolean;
};

/**
 * Accueil de l'espace admin : d'abord la liste « À faire » (une ligne = une action),
 * triée par urgence, puis les chiffres clés.
 */
export default async function AdminHomePage({ params }: PageProps<"/[locale]/admin">) {
  const locale = resolveLocale((await params).locale);
  setRequestLocale(locale);
  await requireAdmin(locale);
  const [t, stats, revenue, open] = await Promise.all([
    getTranslations("admin"),
    adminQuery((tx) => getDashboardStats(tx)),
    adminQuery((tx) => liveRevenue(tx)),
    adminQuery((tx) => salesOpen(tx)),
  ]);
  const display = String(await adminQuery((tx) => getPlatformSetting(tx, "prices_display")));
  const [pendingOrders, readiness] = await Promise.all([
    adminQuery((tx) => listPendingOrders(tx)).then(
      (rows) => rows.filter((row) => row.order.status !== "in_creation").length,
    ),
    adminQuery((tx) =>
      siteReadiness(
        tx,
        stats.draftTenants.map((tenant) => tenant.id),
      ),
    ),
  ]);
  const tTodo = await getTranslations("admin.dashboard.todo");
  const tPush = await getTranslations("manager.notifications.push");
  const list = new Intl.ListFormat(locale, { type: "conjunction" });

  // Du plus urgent au moins urgent : ventes bloquées, argent, sites à finir, demandes.
  const todos: Todo[] = [];
  if (!open)
    todos.push({
      key: "sales",
      text: tTodo("salesClosed"),
      href: "/admin/documents",
      action: tTodo("open"),
      urgent: true,
    });
  // Paiement par carte non configuré sur ce serveur : ni abonnement ni acompte possibles.
  if (!billingGateway() || !paymentGateway())
    todos.push({
      key: "payments",
      text: tTodo("paymentsMissing"),
      href: "/admin/paiements",
      action: tTodo("see"),
      urgent: true,
    });
  if (pendingOrders > 0)
    todos.push({
      key: "orders",
      text: t("dashboard.pendingOrders", { count: pendingOrders }),
      href: "/admin/commandes",
      action: tTodo("review"),
      urgent: true,
    });
  if (revenue.pastDue > 0)
    todos.push({
      key: "pastDue",
      text: t("dashboard.pastDue", { count: revenue.pastDue }),
      href: "/admin/paiements",
      action: tTodo("see"),
      urgent: true,
    });
  for (const tenant of stats.draftTenants) {
    const missing = readiness.find((item) => item.tenantId === tenant.id)?.missing ?? [];
    todos.push({
      key: `draft-${tenant.id}`,
      text:
        missing.length === 0
          ? tTodo("draftReady", { name: tenant.name })
          : tTodo("draftMissing", {
              name: tenant.name,
              missing: list.format(missing.map((key) => tTodo(`missing.${key}`))),
            }),
      href: `/admin/clients/${tenant.id}`,
      action: missing.length === 0 ? tTodo("goLive") : tTodo("complete"),
    });
  }
  if (stats.openRequests > 0)
    todos.push({
      key: "requests",
      text: t("dashboard.openRequests", { count: stats.openRequests }),
      href: "/admin/demandes",
      action: tTodo("review"),
    });
  for (const tenant of stats.basicAtLimit)
    todos.push({
      key: `limit-${tenant.id}`,
      text: t("dashboard.basicAtLimit", { name: tenant.name, count: tenant.bookings }),
      href: `/admin/clients/${tenant.id}`,
      action: tTodo("see"),
    });

  const maxPlan = Math.max(1, ...stats.byPlan.map((plan) => plan.count));
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });

  return (
    <main id="contenu" className="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold">{t("title")}</h1>
        {/* Sur ordinateur, le raccourci est dans la barre latérale. */}
        <Link href="/admin/clients/nouveau" className={`${ui.primaryButton} w-auto px-5 lg:hidden`}>
          + {t("nav.newClient")}
        </Link>
      </div>

      <section aria-labelledby="a-faire" className="space-y-3">
        <h2 id="a-faire" className="text-xl font-bold">
          {tTodo("title")}
          {todos.length > 0 && (
            <span className="ml-2 inline-flex min-w-6 items-center justify-center rounded-full bg-coral px-2 align-middle text-sm font-bold leading-6 text-white">
              {todos.length}
            </span>
          )}
        </h2>
        {todos.length === 0 ? (
          <p className={`${ui.card} flex items-center gap-3`}>
            <span
              aria-hidden="true"
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-success-soft text-success-ink"
            >
              ✓
            </span>
            {tTodo("empty")}
          </p>
        ) : (
          <ul className="divide-y divide-hairline overflow-hidden rounded-[1.2rem] border border-hairline bg-white shadow-[0_1px_2px_rgba(15,24,48,.04)]">
            {todos.map((todo) => (
              <li
                key={todo.key}
                className={`flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between ${todo.urgent ? "border-l-4 border-coral" : "border-l-4 border-transparent"}`}
              >
                <p className="flex items-start gap-3 font-semibold text-night">
                  <span
                    aria-hidden="true"
                    className={`mt-1.5 size-2.5 shrink-0 rounded-full ${todo.urgent ? "bg-coral" : "bg-navy/30"}`}
                  />
                  {todo.text}
                </p>
                <Link href={todo.href} className={`${ui.secondaryButton} min-h-11 shrink-0 sm:w-auto`}>
                  {todo.action} →
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Une alerte avec un son sur ce téléphone ou cet ordinateur à chaque demande à traiter. */}
      <PushSettings
        scope="admin"
        publicKey={vapidPublicKey()}
        labels={{
          title: tPush("adminTitle"),
          intro: tPush("adminIntro"),
          enable: tPush("enable"),
          disable: tPush("disable"),
          test: tPush("test"),
          testSent: tPush("testSent"),
          on: tPush("on"),
          off: tPush("off"),
          denied: tPush("denied"),
          iosDenied: tPush("iosDenied"),
          unsupported: tPush("unsupported"),
          iosTitle: tPush("iosTitle"),
          iosStep1: tPush("iosStep1"),
          iosStep2: tPush("iosStep2"),
          iosStep3: tPush("iosStep3", { product: env().PRODUCT_NAME }),
          working: tPush("working"),
          error: tPush("error"),
          sound: tPush("sound"),
          soundHint: tPush("adminSoundHint"),
          soundPhone: tPush("adminSoundPhone", { product: env().PRODUCT_NAME }),
          soundTry: tPush("soundTry"),
        }}
      />

      <section aria-labelledby="chiffres" className="space-y-3">
        <h2 id="chiffres" className="text-xl font-bold">
          {tTodo("figures")}
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <Stat
            icon="clients"
            label={t("dashboard.activeClients")}
            value={stats.activeClients}
            href={{ pathname: "/admin/clients", query: { status: "active" } }}
          />
          <Stat
            icon="revenue"
            label={t("dashboard.monthlyRevenue", { display })}
            value={formatMoney(revenue.monthlyRevenueCents, PLATFORM_CURRENCY, locale)}
            href="/admin/paiements"
          />
          {/* Essai gratuit : rien n'est encore payé, revenu attendu à part. */}
          <Stat
            icon="trial"
            label={t("dashboard.trialing")}
            value={t("dashboard.trialingValue", { count: revenue.trialing })}
            href="/admin/paiements"
            hint={
              revenue.trialing > 0
                ? t("dashboard.trialingHint", {
                    amount: formatMoney(revenue.trialRevenueCents, PLATFORM_CURRENCY, locale),
                    display,
                  })
                : undefined
            }
          />
          <Stat
            icon="new"
            label={t("dashboard.newThisMonth")}
            value={stats.newThisMonth}
            href="/admin/clients"
          />
          <Stat
            icon="cancelled"
            label={t("dashboard.cancelledThisMonth")}
            value={stats.cancelledThisMonth}
            href={{ pathname: "/admin/clients", query: { status: "cancelled" } }}
          />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Derniers clients créés : leur fiche en un geste. */}
        <section aria-labelledby="derniers" className={`${ui.card} space-y-3`}>
          <div className="flex items-center justify-between gap-3">
            <h2 id="derniers" className="text-lg font-bold">
              {t("dashboard.recent")}
            </h2>
            <Link
              href="/admin/clients"
              className="inline-flex min-h-11 items-center text-sm font-semibold text-accent hover:underline"
            >
              {t("dashboard.allClients")} →
            </Link>
          </div>
          {stats.recentTenants.length === 0 ? (
            <p className="text-ink-soft">{t("dashboard.noClient")}</p>
          ) : (
            <ul className="divide-y divide-hairline">
              {stats.recentTenants.map((tenant) => (
                <li key={tenant.id}>
                  <Link
                    href={`/admin/clients/${tenant.id}`}
                    className="flex min-h-14 items-center justify-between gap-3 py-2"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-night">{tenant.name}</span>
                      <span className="block truncate text-sm text-ink-soft">
                        {[
                          tenant.planName ? pickLocalized(tenant.planName, locale) : null,
                          t("dashboard.createdOn", { date: dateFormat.format(tenant.createdAt) }),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </span>
                    <StatusBadge status={tenant.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Clients en ligne par pack : barres proportionnelles ; les anciens packs qui ne sont
            plus en vente n'apparaissent que s'ils ont encore des clients. */}
        <section aria-labelledby="par-pack" className={`${ui.card} space-y-3`}>
          <h2 id="par-pack" className="text-lg font-bold">
            {t("dashboard.byPlan")}
          </h2>
          <ul className="space-y-1">
            {stats.byPlan
              .filter((plan) => plan.isPublic || plan.count > 0)
              .map((plan) => (
                <li key={plan.code}>
                  <Link
                    href={{ pathname: "/admin/clients", query: { plan: plan.code, status: "active" } }}
                    className="block rounded-xl px-2 py-2 transition hover:bg-mist-50"
                  >
                    <span className="flex items-center justify-between gap-3 font-semibold text-night">
                      <span>
                        {/* Deux packs du même nom (ancien et actuel) : l'ancien est signalé. */}
                        {plan.isPublic
                          ? pickLocalized(plan.name, locale)
                          : t("tenant.overview.planNotOnSale", { name: pickLocalized(plan.name, locale) })}
                      </span>
                      <span className="tabular-nums">{plan.count}</span>
                    </span>
                    <span
                      aria-hidden="true"
                      className="mt-1.5 block h-2 overflow-hidden rounded-full bg-navy/10"
                    >
                      <span
                        className="block h-full rounded-full bg-brand"
                        style={{ width: `${(plan.count / maxPlan) * 100}%` }}
                      />
                    </span>
                  </Link>
                </li>
              ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
