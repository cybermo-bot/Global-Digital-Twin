// Intervention zones and calendar helpers.

import type { World, ZoneRef } from './types';

export function resolveZone(world: World, zone: ZoneRef): Int32Array {
  if (zone.type === 'all') {
    const all = new Int32Array(world.nLand);
    for (let i = 0; i < world.nLand; i++) all[i] = i;
    return all;
  }
  if (zone.type === 'named') {
    const z = world.zones[zone.id];
    if (!z) throw new Error(`Unknown zone ${zone.id}`);
    return z.cells;
  }
  const out: number[] = [];
  for (const g of zone.cells) {
    const l = world.gridToLand[g];
    if (l >= 0) out.push(l);
  }
  return Int32Array.from(out);
}

/** Week index (0 based) of a day of the season. Week 1 is 1 to 7 January. */
export function weekOfDay(day: number): number {
  return Math.floor(day / 7);
}

/** Calendar date for a day index in a given year. */
export function dateOfDay(year: number, day: number): Date {
  return new Date(Date.UTC(year, 0, 1 + day));
}

export function daysInYear(year: number): number {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 366 : 365;
}

/**
 * Build named zones around landmarks: cells within radiusKm of the landmark that hold
 * permanent habitat (for wetlands) or any land (for towns).
 */
export function buildZones(
  world: Omit<World, 'zones'>,
  defs: { id: string; label: string; lon: number; lat: number; radiusKm: number; habitatOnly: boolean }[],
): World['zones'] {
  const zones: World['zones'] = {};
  const coslat = Math.cos((((world.bbox[1] + world.bbox[3]) / 2) * Math.PI) / 180);
  for (const z of defs) {
    const cells: number[] = [];
    for (let c = 0; c < world.nLand; c++) {
      const dx = (world.lon[c] - z.lon) * 111.32 * coslat;
      const dy = (world.lat[c] - z.lat) * 110.57;
      if (dx * dx + dy * dy > z.radiusKm * z.radiusKm) continue;
      if (z.habitatOnly && world.habitatPerm[c] <= 0.01) continue;
      cells.push(c);
    }
    zones[z.id] = { label: z.label, cells: Int32Array.from(cells), lon: z.lon, lat: z.lat };
  }
  return zones;
}
