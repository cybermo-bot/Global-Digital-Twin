// Inspect: the agent or place under the pointer, with where its state comes from.

import { fmtDate, t } from '../../i18n/i18n';
import { runtime } from '../../runtime';
import { activeResult, day, focusAgent, panel, selection, zoomTarget } from '../../state/store';
import { agentState, AState, HumanOutcome, Species } from '../../sim/agents';
import { Row, Section } from './common';

const AGE_BINS = ['0-19', '20-39', '40-59', '60-69', '70+'];
const SPECIES_KEY = ['species.human', 'species.horse', 'species.bird', 'species.mosquito'];
const STATE_KEY: Record<number, string> = {
  [AState.S]: 'state.S',
  [AState.E]: 'state.E',
  [AState.I]: 'state.I',
  [AState.R]: 'state.R',
  [AState.Dead]: 'state.Dead',
  [AState.V]: 'state.V',
  [AState.Fever]: 'state.Fever',
  [AState.Neuro]: 'state.Neuro',
  [AState.Hidden]: 'inspect.hidden',
};
const OUTCOME_KEY: Record<number, string> = {
  [HumanOutcome.Asymptomatic]: 'neuro.outcome.asymptomatic',
  [HumanOutcome.Fever]: 'neuro.outcome.fever',
  [HumanOutcome.NeuroRecovered]: 'neuro.outcome.neuroRecovered',
  [HumanOutcome.NeuroDied]: 'neuro.outcome.neuroDied',
};

export function InspectPanel() {
  const sel = selection.value;
  const set = runtime.agents;
  const res = activeResult.value;
  if (!sel || sel.kind !== 'agent' || !set || sel.index < 0 || sel.index >= set.count) {
    return <p class="lede">{t('inspect.empty')}</p>;
  }
  const i = sel.index;
  const sp = set.species[i];
  const infDay = res ? runtime.infDays.get(res) ?? null : null;
  const d = res ? Math.max(0, Math.min(res.nDays - 1, Math.floor(day.value))) : 0;
  const viraemia = runtime.params?.human.viraemiaDays ?? 6;
  const state = res && infDay ? agentState(set, infDay, res, d, i, viraemia) : AState.S;
  const cell = set.cell[i];
  const gov = runtime.world?.governorate?.[cell] ?? -1;
  const govName = gov >= 0 ? runtime.world?.governorates?.[gov] ?? '' : '';
  const inf = infDay && infDay[i] >= 0 ? infDay[i] : -1;
  const year = res?.year ?? 2018;
  const known = sp === Species.Human && inf >= 0 && d >= inf;

  return (
    <div class="inspect">
      <p class="lede">{t('inspect.synthetic')}</p>
      <Section title={t(SPECIES_KEY[sp] ?? 'species.human')}>
        <Row label={t('inspect.state')}>{t(STATE_KEY[state] ?? 'state.S')}</Row>
        {sp === Species.Human && <Row label={t('inspect.age')}>{AGE_BINS[set.ageBin[i]] ?? ''}</Row>}
        {govName && <Row label={t('inspect.place')}>{govName}</Row>}
        {set.baseClass[i] === 1 && <Row label={t('inspect.immunity')}>{t('inspect.immuneAtStart')}</Row>}
        {inf >= 0 && d >= inf && <Row label={t('inspect.infected')}>{fmtDate(year, inf, { day: 'numeric', month: 'long' })}</Row>}
        {known && <Row label={t('inspect.outcome')}>{t(OUTCOME_KEY[set.outcome[i]] ?? 'neuro.outcome.asymptomatic')}</Row>}
      </Section>
      <p class="hint">{t('inspect.consistency')}</p>
      {sp === Species.Human && (
        <div class="actions">
          <button
            type="button"
            class="primary"
            onClick={() => {
              focusAgent.value = i;
              zoomTarget.value = 4;
              panel.value = 'neurolab';
            }}
          >
            {t('inspect.follow')}
          </button>
        </div>
      )}
    </div>
  );
}
