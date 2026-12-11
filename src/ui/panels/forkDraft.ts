// A what-if suggested elsewhere (Ask Sentinel, the audience vote) that the What if panel picks up.

import { signal } from '@preact/signals';
import type { Intervention } from '../../sim/types';

export const forkDraft = signal<{ label: string; interventions: Intervention[] } | null>(null);
