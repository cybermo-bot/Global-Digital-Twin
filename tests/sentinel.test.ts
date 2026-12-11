// Offline explainer: every question type answers in every language, with numbers filled in
// and nothing left as a placeholder. The context below is TEST-ONLY: it exercises code paths
// and is not a scientific result.

import { describe, expect, it } from 'vitest';
import { answerOffline } from '../src/sentinel/offline';
import type { TwinContext, WeekRow } from '../src/sentinel/context';

function ctx(): TwinContext {
  const weeks: WeekRow[] = Array.from({ length: 52 }, (_, i) => {
    const w = i + 1;
    const bump = Math.exp(-((w - 40) ** 2) / 30);
    return {
      week: w,
      reported: Math.round(30 * bump),
      infections: Math.round(900 * bump),
      neuro: Math.round(25 * bump),
      tempC: 14 + 12 * Math.sin(((w - 14) / 52) * 2 * Math.PI),
      mosqInfPer1000: +(5 * bump).toFixed(2),
      birdInfectious: Math.round(400 * bump),
      migrantsInfectious: w > 30 && w < 44 ? 3 : 0,
      suitability: +(Math.max(0, Math.sin(((w - 14) / 52) * 2 * Math.PI))).toFixed(2),
    };
  });
  const summary = {
    humanInfections: 9000,
    humanFever: 1500,
    humanNeuro: 120,
    humanDeaths: 11,
    humanReported: 110,
    peakWeekReported: 40,
    peakWeekMosquito: 33,
    horseInfections: 300,
    horseClinical: 30,
    horseDeaths: 5,
    birdInfections: 20000,
    birdDeaths: 1200,
    detectionDay: 250,
    hospitalPeak: 20,
    hospitalCapacity: 40,
    costInterventions: 0,
    costCases: 500000,
    costTotal: 500000,
    byGovernorate: {},
  };
  return {
    region: 'test region',
    year: 2018,
    viewing: 'baseline',
    todayDay: 280,
    todayWeek: 41,
    scenario: { id: 'baseline', label: 'x', seed: 1, year: 2018, climate: { dT: 0, rainFactor: 1 }, surveillance: { deadBird: false }, interventions: [] },
    summary: summary as unknown as TwinContext['summary'],
    weeks,
    events: [
      { day: 200, week: 29, kind: 'firstMigrantInfectious' },
      { day: 240, week: 35, kind: 'firstHumanCase' },
      { day: 250, week: 36, kind: 'detection' },
    ],
    fork: null,
    baselineSummary: null,
    observed: { year: 2018, humanCasesReported: 114, neuroinvasive: null, deaths: 2, peakMonth: '2018-10', scope: 'national' },
    person: {
      ageGroup: '60-69',
      outcome: 'neuroinvasive, recovered',
      infectedOnDay: 250,
      illnessDay: 9,
      chosenAutomatically: true,
      bloodRnaLog10PerMl: 3.2,
      cnsInflammation: 0.4,
      cnsVirusPfuPerG: 1200,
      neuronLossPercent: 6,
      flaccidParalysis: 'left arm',
      medianNerveSide: 'left',
    },
    parameters: {
      'mosq.trait.PDR': [{ form: 'briere', c: 7.38e-5, T0: 11.4, Tm: 45.2 }, '1/day', 'CITED', 'x'],
      'human.incubation': [{ mean: 4, min: 2, max: 14 }, 'day', 'CITED', 'x'],
      'surv.reporting.delayDays': [18, 'day', 'ASSUMED', null],
    },
  };
}

const QUESTIONS: Record<string, string[]> = {
  en: ['Why did cases rise in week 38?', 'How many people were infected?', 'When was the outbreak detected?', 'What did the birds do?', 'Tell me about the mosquitoes', 'What about horses?', 'What is happening to the person we follow?', 'How could we prevent this?', 'Compare the fork', 'How does this compare with what was reported?', 'hello'],
  fr: ['Pourquoi les cas ont-ils augmenté ?', 'Combien de décès ?', 'Quand a-t-on détecté le foyer ?', 'Et les oiseaux migrateurs ?', 'Et les moustiques ?', 'Et les chevaux ?', 'Que se passe-t-il pour la personne que nous suivons ?', 'Comment éviter cela ?', 'Comment cela se compare-t-il aux cas déclarés ?'],
  ar: ['لماذا ارتفعت الحالات؟', 'كم عدد الوفيات؟', 'متى تم رصد الوباء؟', 'ماذا عن الطيور؟', 'ماذا عن البعوض؟', 'ماذا عن الخيول؟', 'ماذا يحدث للشخص الذي نتابعه؟', 'كيف نمنع هذا؟', 'كيف يقارن هذا بالحالات المبلغ عنها؟'],
};

describe('offline explainer', () => {
  for (const lang of ['en', 'fr', 'ar'] as const) {
    it(`answers every question type in ${lang} without placeholders`, () => {
      for (const q of QUESTIONS[lang]) {
        const a = answerOffline(q, ctx(), lang);
        expect(a.text.length, q).toBeGreaterThan(20);
        expect(a.text, q).not.toMatch(/NaN|undefined|\{[a-z]+\}|null/);
        expect(a.text, q).not.toMatch(new RegExp("[\\u2014\\u2015]"));
      }
    });
  }

  it('routes the suggested questions to the right answers', () => {
    const c = ctx();
    expect(answerOffline('How does this compare with what was reported?', c, 'en').text).toMatch(/114/);
    expect(answerOffline('Why did cases rise when they did?', c, 'en').basis).toContain('daily.tempMean');
    expect(answerOffline('How could we prevent this?', c, 'en').suggest?.interventions[0].kind).toBe('larviciding');
  });
});
