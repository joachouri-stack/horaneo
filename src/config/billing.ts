/**
 * Devise des abonnements de la plateforme (packs, options, recharges de SMS) : sert aux
 * totaux de l'espace admin qui additionnent les abonnements de tous les clients.
 */
export const PLATFORM_CURRENCY = "EUR";

/**
 * Option « Rappels par SMS » : aucun pack n'inclut de SMS, la gérante active cette option
 * depuis son espace (ligne de son abonnement mensuel). Nom, tarif et nombre de SMS par
 * mois se règlent dans l'admin (Options).
 */
export const SMS_OPTION_CODE = "sms-reminders";

/** SMS offerts par l'administratrice à un client (geste commercial) : bornes du champ. */
export const SMS_GIFT = { default: 100, max: 5000 } as const;
