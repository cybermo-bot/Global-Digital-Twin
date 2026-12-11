// Runtime registry: long-lived objects shared by boot, the render loop and the interface.

import type { SimClient } from './sim/client';
import type { GridJson } from './sim/world';
import type { BuiltParams, ParametersJson } from './sim/params';
import type { AgentSet } from './sim/agents';
import type { SimResult, World } from './sim/types';
import type { Engine, View } from './render/engine';
import type { BundleCheck } from './data/bundle';

export const runtime = {
  sim: null as SimClient | null,
  grid: null as GridJson | null,
  world: null as World | null,
  params: null as BuiltParams | null,
  paramsJson: null as ParametersJson | null,
  agents: null as AgentSet | null,
  /** Infection day of every display agent, per result. */
  infDays: new WeakMap<SimResult, Int16Array>(),
  engine: null as Engine | null,
  local: null as (View & Record<string, unknown>) | null,
  planet: null as (View & Record<string, unknown>) | null,
  body: null as (View & Record<string, unknown>) | null,
  missingViews: [] as string[],
  zones: [] as { id: string; label: string; cells: number }[],
  village: null as { name: string; center: [number, number] } | null,
  weatherMeta: {} as Record<number, { start: string; end: string }>,
  integrity: null as BundleCheck | null,
  dayFrac: 0,
  bootMs: 0,
};
