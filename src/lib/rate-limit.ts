/**
 * Limitation simple du nombre de tentatives, en mémoire du serveur
 * (suffisant tant que l'application tourne sur un seul serveur).
 */
const MAX_KEYS = 10_000;

export function createRateLimiter({ max, windowMs }: { max: number; windowMs: number }) {
  const hits = new Map<string, number[]>();
  /**
   * Trop de clés : d'abord celles dont toutes les tentatives sont périmées. Les clés encore
   * bloquées ne sont retirées qu'en dernier recours (sinon, inonder la table de clés
   * nouvelles suffirait à remettre à zéro le compteur d'une adresse ou d'un contact).
   */
  const prune = (now: number) => {
    for (const [key, times] of hits) if (now - times[times.length - 1] >= windowMs) hits.delete(key);
    for (const [key, times] of hits) {
      if (hits.size <= MAX_KEYS) break;
      if (times.length < max) hits.delete(key);
    }
    for (const key of hits.keys()) {
      if (hits.size <= MAX_KEYS) break;
      hits.delete(key);
    }
  };
  return {
    /** Enregistre une tentative ; renvoie false si la limite est dépassée. */
    attempt(key: string, now: number = Date.now()): boolean {
      const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
      if (recent.length >= max) {
        hits.set(key, recent);
        return false;
      }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > MAX_KEYS) prune(now);
      return true;
    },
    reset(key: string) {
      hits.delete(key);
    },
  };
}
