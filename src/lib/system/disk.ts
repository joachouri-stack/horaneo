import "server-only";
import { statfs } from "node:fs/promises";

export type DiskUsage = { percent: number; freeBytes: number; totalBytes: number };

/**
 * Place occupée sur le disque du serveur. Dans le conteneur, le système de fichiers racine est
 * celui de la machine : c'est donc le disque du VPS. `null` si la mesure est impossible.
 */
export async function diskUsage(path = "/"): Promise<DiskUsage | null> {
  try {
    const stats = await statfs(path);
    const totalBytes = stats.blocks * stats.bsize;
    // Place utilisable (sans la réserve du système), comme « df ».
    const freeBytes = stats.bavail * stats.bsize;
    const usedBytes = totalBytes - stats.bfree * stats.bsize;
    if (totalBytes <= 0) return null;
    return { percent: Math.round((usedBytes / (usedBytes + freeBytes)) * 100), freeBytes, totalBytes };
  } catch {
    return null;
  }
}
