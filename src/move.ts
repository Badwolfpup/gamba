// Moving a guard in the system editor: when one match becomes a spike and another gets its second sign, the new guard
// takes the old one's place (its group, or M) and nothing else changes, so the figures show what the move alone does.
export interface Places {
  signs: Record<number, string[]>;
  group: Record<number, string>;
  math: number[];
  autoGroups: number[];
  left?: number[];              // matches that were made spikes and still hold a place, the latest last
  waiting?: number | null;      // the latest guard that found no place to take
}

/** After a click on a sign of match `idx`: the places as they are now, and from which match to which one moved. */
export function movePlace<P extends Places>(p: P, idx: number): { state: P; moved: [from: number, to: number] | null } {
  const guarded = (i: number) => (p.signs[i]?.length ?? 0) >= 2, placed = (i: number) => i in p.group || p.math.includes(i);
  const left = [...(p.left ?? []).filter((i) => i !== idx && placed(i) && !guarded(i)), ...(placed(idx) && !guarded(idx) ? [idx] : [])];
  const waiting = p.waiting != null && guarded(p.waiting) && !placed(p.waiting) ? p.waiting : null;
  const from = left.at(-1), to = guarded(idx) ? (placed(idx) ? null : idx) : waiting;
  if (from == null || to == null) return { state: { ...p, left, waiting: to ?? waiting }, moved: null };
  const group = { ...p.group }, swap = (list: number[]) => list.map((i) => (i === from ? to : i));
  if (from in group) { group[to] = group[from]; delete group[from]; }
  return { state: { ...p, group, math: swap(p.math), autoGroups: swap(p.autoGroups), left: left.slice(0, -1), waiting: null }, moved: [from, to] };
}
