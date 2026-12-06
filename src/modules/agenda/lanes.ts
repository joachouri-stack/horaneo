/**
 * Rendez-vous qui se chevauchent dans une colonne : côte à côte. Chaque groupe
 * de rendez-vous liés par un chevauchement est réparti en couloirs ; chacun
 * reçoit son couloir et le nombre de couloirs de son groupe.
 *
 * Un rendez-vous pris pendant le temps de pose d'un autre (entièrement dans sa fenêtre libre)
 * ne prend pas de couloir : il est posé par-dessus la pose (`nested`), dans le couloir de l'autre.
 */
export function layoutLanes<
  T extends { id: string; startsAt: Date; endsAt: Date; gapStartsAt?: Date | null; gapEndsAt?: Date | null },
>(items: T[]) {
  const hostOf = new Map<string, string>();
  for (const item of items) {
    const host = items.find(
      (other) =>
        other.id !== item.id &&
        other.gapStartsAt &&
        other.gapEndsAt &&
        other.gapStartsAt <= item.startsAt &&
        item.endsAt <= other.gapEndsAt,
    );
    if (host) hostOf.set(item.id, host.id);
  }
  const sorted = items
    .filter((item) => !hostOf.has(item.id))
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const result = new Map<string, { lane: number; lanes: number; nested?: boolean }>();
  let group: { id: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = 0;
  const close = () => {
    for (const entry of group) result.set(entry.id, { lane: entry.lane, lanes: laneEnds.length });
    group = [];
    laneEnds = [];
  };
  for (const item of sorted) {
    if (group.length > 0 && item.startsAt.getTime() >= groupEnd) close();
    let lane = laneEnds.findIndex((end) => end <= item.startsAt.getTime());
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = item.endsAt.getTime();
    group.push({ id: item.id, lane });
    groupEnd = Math.max(group.length === 1 ? 0 : groupEnd, item.endsAt.getTime());
  }
  close();
  for (const [id, hostId] of hostOf) {
    const host = result.get(hostId) ?? { lane: 0, lanes: 1 };
    result.set(id, { ...host, nested: true });
  }
  return result;
}
