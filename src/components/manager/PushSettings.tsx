"use client";

import { useEffect, useMemo, useState } from "react";
import {
  disablePushAction,
  enablePushAction,
  testPushAction,
} from "@/app/(platform)/[locale]/espace/[tenantId]/actions";
import {
  disableAdminPushAction,
  enableAdminPushAction,
  testAdminPushAction,
} from "@/app/(platform)/[locale]/admin/reglages/actions";
import { ui } from "@/components/ui/styles";
import { chimeEnabled, playChime, setChimeEnabled, unlockChime } from "@/lib/push/chime";
import { openedFromSite } from "@/lib/push/opened-from-site";

type State = "loading" | "unsupported" | "install" | "siteApp" | "denied" | "iosDenied" | "off" | "on";

type Labels = Record<
  | "title"
  | "intro"
  | "enable"
  | "disable"
  | "test"
  | "testSent"
  | "on"
  | "off"
  | "denied"
  | "iosDenied"
  | "unsupported"
  | "iosTitle"
  | "iosStep1"
  | "iosStep2"
  | "iosStep3"
  | "siteAppTitle"
  | "siteAppStep1"
  | "working"
  | "error"
  | "sound"
  | "soundHint"
  | "soundPhone"
  | "soundTry",
  string
>;

/** Clé publique du serveur (base64url) au format attendu par le navigateur. */
function keyBytes(base64url: string) {
  const base64 = base64url
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function isIos() {
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function isInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Une étape du navigateur qui ne répond pas (réseau coupé…) ne bloque pas le bouton. */
function withTimeout<T>(promise: Promise<T>, ms = 20_000) {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), ms)),
  ]);
}

async function currentSubscription() {
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  return { registration, subscription: await registration.pushManager.getSubscription() };
}

/**
 * Notifications sur l'appareil de la gérante (Web Push) : activer, couper,
 * envoyer un essai. Sur iPhone, l'espace doit d'abord être ajouté à l'écran d'accueil.
 */
export function PushSettings({
  tenantId = "",
  publicKey,
  labels,
  scope = "manager",
}: {
  tenantId?: string;
  publicKey: string;
  labels: Labels;
  /** « admin » : appareils de l'administratrice (demandes à traiter). */
  scope?: "manager" | "admin";
}) {
  type Device = Parameters<typeof enablePushAction>[1];
  const api = useMemo(
    () =>
      scope === "admin"
        ? {
            enable: (device: Device) => enableAdminPushAction(device),
            disable: (endpoint: string) => disableAdminPushAction(endpoint),
            test: () => testAdminPushAction(),
          }
        : {
            enable: (device: Device) => enablePushAction(tenantId, device),
            disable: (endpoint: string) => disablePushAction(tenantId, endpoint),
            test: () => testPushAction(tenantId),
          },
    [scope, tenantId],
  );
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [sound, setSound] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    const decide = async (): Promise<State> => {
      // iPhone : les notifications ne marchent que depuis l'icône de l'écran d'accueil, jamais dans
      // un onglet Safari ni dans le navigateur d'une autre app (WhatsApp, Gmail…).
      if (isIos() && !isInstalled()) return "install";
      // Espace ouvert depuis l'application du site de l'établissement : il faut celle de l'espace pro.
      if (isIos() && openedFromSite()) return "siteApp";
      if (!supported) return "unsupported";
      if (Notification.permission === "denied") return isIos() ? "iosDenied" : "denied";
      const { subscription } = await currentSubscription();
      if (!subscription) return "off";
      // Déjà abonné : on le rappelle au serveur (appareil passé à une autre gérante, base restaurée…).
      const json = subscription.toJSON();
      await api.enable({ endpoint: json.endpoint ?? "", keys: json.keys as never });
      return "on";
    };
    decide()
      .catch(() => "off" as const)
      .then((next) => {
        if (cancelled) return;
        setSound(chimeEnabled());
        setState(next);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  const enable = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? (isIos() ? "iosDenied" : "denied") : "off");
        return;
      }
      const { registration, subscription: existing } = await withTimeout(currentSubscription());
      const subscription =
        existing ??
        (await withTimeout(
          registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(publicKey),
          }),
        ));
      const json = subscription.toJSON();
      const result = await api.enable({
        endpoint: json.endpoint ?? "",
        keys: json.keys as never,
      });
      if (!result.ok) throw new Error(result.error);
      setState("on");
    } catch {
      setMessage(labels.error);
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const { subscription } = await currentSubscription();
      if (subscription) {
        await api.disable(subscription.endpoint);
        await subscription.unsubscribe();
      }
      setState("off");
    } catch {
      setMessage(labels.error);
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    const result = await api.test();
    setMessage(result.ok ? labels.testSent : labels.error);
    setBusy(false);
  };

  /** Essai du carillon : le toucher du bouton autorise le son dans le navigateur. */
  const tryChime = () => {
    unlockChime();
    window.setTimeout(playChime, 60);
  };

  const toggleSound = (on: boolean) => {
    setSound(on);
    setChimeEnabled(on);
    if (on) tryChime();
  };

  if (state === "loading") return null;

  return (
    <section
      aria-labelledby="notifications-telephone"
      className="rounded-[var(--radius-card)] border-2 border-hairline bg-white p-4 sm:p-5"
    >
      <h2 id="notifications-telephone" className="font-semibold text-night">
        {labels.title}
      </h2>
      <p className="mt-1 text-sm text-ink/80">{labels.intro}</p>

      {state === "install" && (
        <div className="mt-3 rounded-[var(--radius-card)] bg-accent-soft/60 p-3 text-sm text-ink">
          <p className="font-semibold">{labels.iosTitle}</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>{labels.iosStep1}</li>
            <li>{labels.iosStep2}</li>
            <li>{labels.iosStep3}</li>
          </ol>
        </div>
      )}
      {state === "siteApp" && (
        <div className="mt-3 rounded-[var(--radius-card)] bg-accent-soft/60 p-3 text-sm text-ink">
          <p className="font-semibold">{labels.siteAppTitle}</p>
          <ol className="mt-1 list-decimal space-y-1 pl-5">
            <li>{labels.siteAppStep1}</li>
            <li>{labels.iosStep2}</li>
            <li>{labels.iosStep3}</li>
          </ol>
        </div>
      )}
      {state === "unsupported" && <p className="mt-3 text-sm text-ink">{labels.unsupported}</p>}
      {state === "denied" && <p className="mt-3 text-sm text-ink">{labels.denied}</p>}
      {state === "iosDenied" && <p className="mt-3 text-sm text-ink">{labels.iosDenied}</p>}

      {state === "off" && (
        <div className="mt-3 space-y-2">
          <p className="text-sm text-ink/70">{labels.off}</p>
          <button type="button" onClick={enable} disabled={busy} className={`${ui.primaryButton} sm:w-auto`}>
            {busy ? labels.working : labels.enable}
          </button>
        </div>
      )}

      {state === "on" && (
        <div className="mt-3 space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-success">
            <span aria-hidden="true" className="size-2.5 rounded-full bg-success" />
            {labels.on}
          </p>
          <div className="rounded-[var(--radius-card)] bg-mist-50 p-3">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <span>
                <span className="block font-semibold text-night">{labels.sound}</span>
                <span className="block text-sm text-ink/70">{labels.soundHint}</span>
              </span>
              <input
                type="checkbox"
                checked={sound}
                onChange={(event) => toggleSound(event.target.checked)}
                className="size-6 shrink-0 accent-[var(--color-accent)]"
              />
            </label>
            {sound && (
              <button
                type="button"
                onClick={tryChime}
                className="mt-2 inline-flex min-h-10 items-center text-sm font-semibold text-accent underline"
              >
                {labels.soundTry}
              </button>
            )}
            <p className="mt-2 text-sm text-ink/70">{labels.soundPhone}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={test}
              disabled={busy}
              className={`${ui.secondaryButton} sm:w-auto`}
            >
              {labels.test}
            </button>
            <button
              type="button"
              onClick={disable}
              disabled={busy}
              className="inline-flex min-h-12 items-center px-3 font-semibold text-night underline"
            >
              {labels.disable}
            </button>
          </div>
        </div>
      )}

      {message && (
        <p role="status" className="mt-3 text-sm text-ink">
          {message}
        </p>
      )}
    </section>
  );
}
