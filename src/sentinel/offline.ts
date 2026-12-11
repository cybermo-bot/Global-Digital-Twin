// The offline explainer: answers the common questions about the season and the person from the
// twin itself, with no network. It recognises a handful of question types in English, French and
// Arabic, reads the numbers from the grounded context and names what each answer rests on.

import type { Lang } from '../state/store';
import type { Intervention } from '../sim/types';
import type { TwinContext, WeekRow } from './context';

export interface Answer {
  text: string;
  basis: string[];
  suggest?: { label: string; interventions: Intervention[] };
}

type Intent = 'why' | 'total' | 'peak' | 'detect' | 'birds' | 'mosquito' | 'horses' | 'person' | 'prevent' | 'fork' | 'observed' | 'help';

const PATTERNS: [Intent, RegExp][] = [
  ['observed', /reported|real|actual|observ|officiel|déclar|declar|réel|reel|حقيقي|الفعلي|المبلغ|المصرح/i],
  ['fork', /fork|compare|difference|bifurc|compar|écart|ecart|فرق|قارن|تفريع/i],
  ['prevent', /prevent|stop|reduce|what if|could we|should|larvic|drain|vaccin|éviter|eviter|réduire|reduire|et si|empêcher|منع|تقليل|ماذا لو|تلقيح/i],
  ['person', /person|patient|brain|eeg|nerve|paraly|spine|spinal|neuro|cerveau|nerf|paralys|moelle|personne|دماغ|عصب|شلل|شخص|نخاع/i],
  ['detect', /detect|surveil|first case|noticed|détect|detect|premier cas|رصد|أول حالة|مراقبة/i],
  ['birds', /bird|migra|stork|swallow|oiseau|cigogne|hirondelle|طائر|طيور|لقلق|سنونو/i],
  ['mosquito', /mosquit|culex|larva|moustique|larve|بعوض|يرقات/i],
  ['horses', /horse|equine|cheval|chevaux|équin|خيل|خيول|حصان/i],
  ['why', /why|rise|increase|grow|pourquoi|hausse|augment|monte|لماذا|ارتفع|زاد/i],
  ['peak', /peak|worst|highest|when|pic|maximum|quand|ذروة|متى/i],
  ['total', /how many|total|number|count|deaths|combien|nombre|décès|deces|كم|عدد|وفيات/i],
];

function intentOf(q: string): Intent {
  for (const [k, re] of PATTERNS) if (re.test(q)) return k;
  return 'help';
}

function weekIn(q: string): number | null {
  const m = q.match(/(?:week|semaine|wk|الأسبوع|أسبوع)\s*(\d{1,2})/i) ?? q.match(/\b(\d{1,2})\b/);
  if (!m) return null;
  const w = Number(m[1]);
  return w >= 1 && w <= 53 ? w : null;
}

const N = (v: number, lang: Lang) => new Intl.NumberFormat(lang === 'ar' ? 'ar-TN' : lang === 'fr' ? 'fr-FR' : 'en-GB', { maximumFractionDigits: 1 }).format(v);

function dateOf(year: number, day: number, lang: Lang) {
  return new Intl.DateTimeFormat(lang === 'ar' ? 'ar-TN' : lang === 'fr' ? 'fr-FR' : 'en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(
    new Date(Date.UTC(year, 0, 1 + day)),
  );
}

/** Sentences in three languages. {x} placeholders are filled by fill(). */
const S: Record<string, Record<Lang, string>> = {
  totals: {
    en: 'In this run of {year}, the model counts {inf} human infections, {neuro} neuroinvasive cases, {deaths} deaths and {rep} reported cases. Reported cases peak in week {peak}.',
    fr: 'Dans cette simulation de {year}, le modèle compte {inf} infections humaines, {neuro} formes neuro-invasives, {deaths} décès et {rep} cas déclarés. Les cas déclarés culminent en semaine {peak}.',
    ar: 'في هذه المحاكاة لسنة {year}، يحسب النموذج {inf} عدوى بشرية و{neuro} حالة عصبية غازية و{deaths} وفاة و{rep} حالة مبلّغ عنها. تبلغ الحالات المبلّغ عنها ذروتها في الأسبوع {peak}.',
  },
  noPeak: {
    en: 'In this run of {year}, no reported cases appear, so there is no epidemic peak.',
    fr: 'Dans cette simulation de {year}, aucun cas n’est déclaré, il n’y a donc pas de pic épidémique.',
    ar: 'في هذه المحاكاة لسنة {year}، لا تظهر حالات مبلّغ عنها، فلا توجد ذروة وبائية.',
  },
  why: {
    en: 'In the weeks before week {w}, the mean temperature was {t} °C and the share of infectious mosquitoes went from {mi0} to {mi1} per 1,000. Infectious resident birds went from {b0} to {b1}. People are infected by mosquitoes that fed on infectious birds, and onset follows infection by about {inc} days, so cases rise a week or two after the mosquitoes do.',
    fr: 'Dans les semaines avant la semaine {w}, la température moyenne était de {t} °C et la part de moustiques infectieux est passée de {mi0} à {mi1} pour 1 000. Les oiseaux résidents infectieux sont passés de {b0} à {b1}. Les personnes sont infectées par des moustiques qui se sont nourris sur des oiseaux infectieux, et les symptômes suivent l’infection d’environ {inc} jours : les cas montent une à deux semaines après les moustiques.',
    ar: 'في الأسابيع التي سبقت الأسبوع {w}، كان متوسط الحرارة {t} درجة، وارتفعت نسبة البعوض المعدي من {mi0} إلى {mi1} لكل 1000. وتغيّر عدد الطيور المقيمة المعدية من {b0} إلى {b1}. يُصاب الناس ببعوض تغذّى على طيور معدية، وتظهر الأعراض بعد العدوى بنحو {inc} أيام، لذا ترتفع الحالات بعد البعوض بأسبوع أو أسبوعين.',
  },
  whyFall: {
    en: 'By week {w} the mean temperature is {t} °C. Below about {tmin} °C Culex pipiens stops completing the virus incubation, and females enter diapause in autumn, so transmission falls.',
    fr: 'En semaine {w}, la température moyenne est de {t} °C. En dessous d’environ {tmin} °C, Culex pipiens ne termine plus l’incubation du virus et les femelles entrent en diapause à l’automne : la transmission chute.',
    ar: 'في الأسبوع {w} يبلغ متوسط الحرارة {t} درجة. تحت نحو {tmin} درجة لا يكمل بعوض الكيولكس حضانة الفيروس، وتدخل الإناث في سبات خريفي، فتنخفض العدوى.',
  },
  detect: {
    en: 'Surveillance detects the outbreak on {date} (week {w}). The first person falls ill on {first}. Reports reach the health system about {delay} days after onset.',
    fr: 'La surveillance détecte l’épidémie le {date} (semaine {w}). La première personne tombe malade le {first}. Les déclarations arrivent environ {delay} jours après le début des symptômes.',
    ar: 'ترصد المراقبة الوباء في {date} (الأسبوع {w}). يمرض أول شخص في {first}. تصل البلاغات إلى المنظومة الصحية بعد نحو {delay} يومًا من ظهور الأعراض.',
  },
  noDetect: {
    en: 'In this run the outbreak is never detected: reported cases stay below the alert threshold.',
    fr: 'Dans cette simulation, l’épidémie n’est jamais détectée : les cas déclarés restent sous le seuil d’alerte.',
    ar: 'في هذه المحاكاة لا يُرصد الوباء أبدًا: تبقى الحالات المبلّغ عنها تحت عتبة الإنذار.',
  },
  birds: {
    en: 'The first infectious migrant bird reaches the wetlands on {mig}, and the first resident bird is infected on {loc}. Over the season {binf} resident birds are infected and {bdead} die. Birds are the amplifying hosts: people and horses are dead ends for the virus.',
    fr: 'Le premier oiseau migrateur infectieux atteint les zones humides le {mig}, et le premier oiseau résident est infecté le {loc}. Sur la saison, {binf} oiseaux résidents sont infectés et {bdead} meurent. Les oiseaux amplifient le virus ; humains et chevaux sont des impasses.',
    ar: 'يصل أول طائر مهاجر معدٍ إلى الأراضي الرطبة في {mig}، ويُصاب أول طائر مقيم في {loc}. خلال الموسم يُصاب {binf} طائرًا مقيمًا ويموت {bdead}. الطيور هي المضخّم للفيروس، أما الإنسان والخيول فطريق مسدود له.',
  },
  mosquito: {
    en: 'Host-seeking Culex females peak in week {pm}. Temperature suitability for transmission peaks in week {ps}, and it is highest between about 23 and 26 °C. In week {wn} the share of infectious mosquitoes is {mi} per 1,000.',
    fr: 'Les femelles de Culex en quête d’hôte culminent en semaine {pm}. L’aptitude thermique à la transmission culmine en semaine {ps} ; elle est maximale entre environ 23 et 26 °C. En semaine {wn}, la part de moustiques infectieux est de {mi} pour 1 000.',
    ar: 'تبلغ إناث الكيولكس الباحثة عن عائل ذروتها في الأسبوع {pm}. تبلغ ملاءمة الحرارة للعدوى ذروتها في الأسبوع {ps}، وتكون في أعلاها بين نحو 23 و26 درجة. في الأسبوع {wn} تبلغ نسبة البعوض المعدي {mi} لكل 1000.',
  },
  horses: {
    en: 'The model counts {hinf} horse infections, {hcl} with signs and {hdead} deaths. Horses fall ill earlier than people in many seasons, which makes them a useful sentinel.',
    fr: 'Le modèle compte {hinf} infections équines, {hcl} avec signes cliniques et {hdead} décès. Les chevaux tombent souvent malades avant les humains, ce qui en fait de bonnes sentinelles.',
    ar: 'يحسب النموذج {hinf} عدوى لدى الخيول، منها {hcl} بأعراض و{hdead} وفاة. كثيرًا ما تمرض الخيول قبل البشر، فهي إنذار مبكر مفيد.',
  },
  personHealthy: {
    en: 'The person the body view follows is in the {age} age group and is not infected on this day, so the nervous system is shown healthy.',
    fr: 'La personne suivie par la vue du corps a {age} ans et n’est pas infectée ce jour-là : le système nerveux est montré sain.',
    ar: 'الشخص الذي يتابعه عرض الجسد من الفئة العمرية {age} وغير مصاب في هذا اليوم، لذا يظهر جهازه العصبي سليمًا.',
  },
  person: {
    en: 'The person the body view follows is in the {age} age group, with an outcome of {outcome}. On illness day {d}, viral RNA in blood is about 10^{rna} copies per ml, CNS inflammation is {infl} and {loss}% of the modelled neuron pool is lost.',
    fr: 'La personne suivie a {age} ans, avec une issue « {outcome} ». Au jour {d} de la maladie, l’ARN viral sanguin est d’environ 10^{rna} copies par ml, l’inflammation du système nerveux central vaut {infl} et {loss} % du pool de neurones modélisé est perdu.',
    ar: 'الشخص المتابَع من الفئة العمرية {age}، ومآل حالته: {outcome}. في اليوم {d} من المرض، يبلغ الحمض النووي الفيروسي في الدم نحو 10^{rna} نسخة لكل مل، والتهاب الجهاز العصبي المركزي {infl}، وفُقد {loss}% من مخزون العصبونات المنمذج.',
  },
  afp: {
    en: 'The virus has destroyed motor neurons in the anterior horn of the spinal cord on the {side}, which is why the {limb} is flaccid. A nerve conduction study shows a low motor amplitude with near normal speed.',
    fr: 'Le virus a détruit des motoneurones de la corne antérieure de la moelle du côté {side}, d’où la paralysie flasque du membre ({limb}). L’étude de conduction montre une amplitude motrice basse avec une vitesse presque normale.',
    ar: 'دمّر الفيروس عصبونات حركية في القرن الأمامي للنخاع الشوكي في الجهة {side}، ولهذا يرتخي الطرف ({limb}). تُظهر دراسة التوصيل العصبي سعة حركية منخفضة مع سرعة شبه طبيعية.',
  },
  prevent: {
    en: 'The levers the twin can test are larval habitat treatment with Bti, draining a marsh, vaccinating horses, messaging on bites and dead bird surveillance. Starting larviciding at detection is the usual first response. The effect sizes are partly assumed, so compare the fork with the baseline rather than reading the number alone.',
    fr: 'Les leviers testables sont le traitement des gîtes larvaires au Bti, le drainage d’un marais, la vaccination des chevaux, les messages de prévention et la surveillance des oiseaux morts. Le larvicide à la détection est la première réponse habituelle. Les tailles d’effet sont en partie supposées : comparez la bifurcation à la référence plutôt que le chiffre seul.',
    ar: 'الأدوات التي يمكن اختبارها هي معالجة موائل اليرقات بالـ Bti، وتجفيف مستنقع، وتلقيح الخيول، والتوعية باللسعات، ومراقبة الطيور النافقة. البدء بمبيد اليرقات عند الرصد هو الاستجابة الأولى المعتادة. أحجام الأثر مفترضة جزئيًا، فقارن التفريع بالمرجع بدل الاكتفاء بالرقم.',
  },
  fork: {
    en: 'The fork ({label}) gives {rep1} reported cases against {rep0} in the baseline, and {d1} deaths against {d0}. Both runs use the same random seed, so the difference comes from the change.',
    fr: 'La bifurcation ({label}) donne {rep1} cas déclarés contre {rep0} dans la référence, et {d1} décès contre {d0}. Les deux simulations ont la même graine aléatoire : l’écart vient du changement.',
    ar: 'يعطي التفريع ({label}) {rep1} حالة مبلّغ عنها مقابل {rep0} في المرجع، و{d1} وفاة مقابل {d0}. تستعمل المحاكاتان البذرة العشوائية نفسها، فالفرق ناتج عن التغيير.',
  },
  noFork: {
    en: 'There is no fork yet. Open What if, change one thing and run it to compare two futures.',
    fr: 'Il n’y a pas encore de bifurcation. Ouvrez Et si, changez un élément et lancez-la pour comparer deux futurs.',
    ar: 'لا يوجد تفريع بعد. افتح «ماذا لو» وغيّر شيئًا واحدًا وشغّله لمقارنة مستقبلين.',
  },
  observed: {
    en: 'Tunisia reported {obs} West Nile cases in {year}, counted nationally. This run gives {rep} reported cases for the Tunis region alone, {verdict}',
    fr: 'La Tunisie a déclaré {obs} cas de virus du Nil occidental en {year}, à l’échelle nationale. Cette simulation donne {rep} cas déclarés pour la seule région de Tunis, {verdict}',
    ar: 'أبلغت تونس عن {obs} حالة من فيروس غرب النيل سنة {year} على المستوى الوطني. تعطي هذه المحاكاة {rep} حالة مبلّغ عنها لمنطقة تونس وحدها، {verdict}',
  },
  verdictBelow: {
    en: 'which fits: this region has never been the centre of a Tunisian epidemic, and it gave 6 of the 49 confirmed cases in 2018. The model was calibrated to those regional counts.',
    fr: 'ce qui est cohérent : cette région n’a jamais été le foyer d’une épidémie tunisienne, et elle a donné 6 des 49 cas confirmés en 2018. Le modèle a été calibré sur ces chiffres régionaux.',
    ar: 'وهذا منسجم: لم تكن هذه المنطقة يوما بؤرة وباء في تونس، وقد سجلت 6 من 49 حالة مؤكدة سنة 2018. تمت معايرة النموذج على هذه الأرقام الجهوية.',
  },
  verdictFar: {
    en: 'more than the whole country reported, so read the absolute numbers as relative and use them to compare scenarios.',
    fr: 'plus que le pays entier, donc lisez les chiffres absolus en relatif, pour comparer des scénarios.',
    ar: 'أي أكثر مما سجلته البلاد كلها، فالأفضل قراءة الأرقام نسبيا لمقارنة السيناريوهات.',
  },
  observedNone: {
    en: 'There is no official count for {year} in the calibration file.',
    fr: 'Le fichier de calibration ne contient pas de chiffre officiel pour {year}.',
    ar: 'لا يحتوي ملف المعايرة على رقم رسمي لسنة {year}.',
  },
  help: {
    en: 'Offline, I can explain why cases rise in a given week, the totals and the peak, when the outbreak is detected, the birds, mosquitoes and horses, the person the body follows, how a fork compares, and how this run compares with the cases Tunisia reported.',
    fr: 'Hors ligne, je peux expliquer pourquoi les cas montent une semaine donnée, les totaux et le pic, la détection, les oiseaux, les moustiques et les chevaux, la personne suivie, la comparaison avec une bifurcation, et l’écart avec les cas déclarés en Tunisie.',
    ar: 'دون اتصال، أستطيع شرح سبب ارتفاع الحالات في أسبوع معيّن، والمجاميع والذروة، وموعد الرصد، والطيور والبعوض والخيول، والشخص المتابَع، ومقارنة التفريع، والفرق مع الحالات المبلّغ عنها في تونس.',
  },
  larvLabel: { en: 'Bti larviciding at detection, 60% of habitat', fr: 'Larvicide Bti à la détection, 60 % des gîtes', ar: 'مبيد يرقات Bti عند الرصد، 60% من الموائل' },
};

const SIDES: Record<Lang, Record<string, string>> = {
  en: { left: 'left', right: 'right', arm: 'arm', leg: 'leg' },
  fr: { left: 'gauche', right: 'droit', arm: 'bras', leg: 'jambe' },
  ar: { left: 'اليسرى', right: 'اليمنى', arm: 'الذراع', leg: 'الساق' },
};

function fill(key: string, lang: Lang, vars: Record<string, string | number>) {
  let s = S[key][lang] ?? S[key].en;
  for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(typeof v === 'number' ? N(v, lang) : v);
  return s;
}

const num = (ctx: TwinContext, key: string, dflt: number, field?: string) => {
  const v = ctx.parameters[key]?.[0];
  if (typeof v === 'number') return v;
  if (field && v && typeof v === 'object' && typeof (v as Record<string, unknown>)[field] === 'number') return (v as Record<string, number>)[field];
  return dflt;
};

function mean(rows: WeekRow[], f: (r: WeekRow) => number) {
  return rows.length ? rows.reduce((a, r) => a + f(r), 0) / rows.length : 0;
}

/** Week whose reported cases rose most over the three weeks before it. */
function steepestRise(weeks: WeekRow[]): number {
  let best = 1;
  let gain = -Infinity;
  for (let i = 3; i < weeks.length; i++) {
    const g = weeks[i].reported - weeks[i - 3].reported;
    if (g > gain) {
      gain = g;
      best = weeks[i].week;
    }
  }
  return best;
}

export function answerOffline(question: string, ctx: TwinContext, lang: Lang): Answer {
  const intent = intentOf(question);
  const s = ctx.summary;
  const y = ctx.year;
  const evDay = (k: string) => ctx.events.find((e) => e.kind === k)?.day ?? null;
  switch (intent) {
    case 'total':
    case 'peak': {
      if (!s.peakWeekReported) return { text: fill('noPeak', lang, { year: String(y) }), basis: ['summary'] };
      return {
        text: fill('totals', lang, { year: String(y), inf: Math.round(s.humanInfections), neuro: Math.round(s.humanNeuro), deaths: Math.round(s.humanDeaths), rep: Math.round(s.humanReported), peak: s.peakWeekReported }),
        basis: ['summary', 'surv.reporting.neuro', 'surv.reporting.fever'],
      };
    }
    case 'why': {
      const w = weekIn(question) ?? steepestRise(ctx.weeks);
      const prev = ctx.weeks.filter((r) => r.week >= w - 3 && r.week < w);
      const at = ctx.weeks[w - 1];
      if (!at || prev.length === 0) return { text: fill('help', lang, {}), basis: [] };
      const tmin = Math.round(num(ctx, 'mosq.trait.PDR', 11.4, 'T0'));
      const falling = prev.length >= 2 && at.reported < prev[prev.length - 1].reported && at.tempC < 22;
      if (falling) return { text: fill('whyFall', lang, { w, t: at.tempC, tmin }), basis: ['daily.tempMean', 'mosq.trait.PDR', 'mosq.diapause.photoperiodIn'] };
      return {
        text: fill('why', lang, {
          w,
          t: +mean(prev, (r) => r.tempC).toFixed(1),
          mi0: prev[0].mosqInfPer1000,
          mi1: prev[prev.length - 1].mosqInfPer1000,
          b0: prev[0].birdInfectious,
          b1: prev[prev.length - 1].birdInfectious,
          inc: num(ctx, 'human.incubation', 4, 'mean'),
        }),
        basis: ['daily.tempMean', 'daily.mosqInfRate', 'daily.birdI', 'human.incubation'],
      };
    }
    case 'detect': {
      const dd = s.detectionDay;
      const first = evDay('firstHumanCase');
      if (dd === null) return { text: fill('noDetect', lang, {}), basis: ['summary.detectionDay'] };
      return {
        text: fill('detect', lang, { date: dateOf(y, dd, lang), w: Math.floor(dd / 7) + 1, first: first !== null ? dateOf(y, first, lang) : '?', delay: num(ctx, 'surv.reporting.delayDays', 18) }),
        basis: ['events.detection', 'surv.reporting.delayDays'],
      };
    }
    case 'birds': {
      const mig = evDay('firstMigrantInfectious');
      const loc = evDay('firstLocalBird');
      return {
        text: fill('birds', lang, {
          mig: mig !== null ? dateOf(y, mig, lang) : '?',
          loc: loc !== null ? dateOf(y, loc, lang) : '?',
          binf: Math.round(s.birdInfections),
          bdead: Math.round(s.birdDeaths),
        }),
        basis: ['events.firstMigrantInfectious', 'events.firstLocalBird', 'bird.migration.prevalence'],
      };
    }
    case 'mosquito': {
      const ps = ctx.weeks.reduce((b, r) => (r.suitability > b.suitability ? r : b), ctx.weeks[0]);
      const wn = ctx.weeks[Math.max(0, ctx.todayWeek - 1)];
      return { text: fill('mosquito', lang, { pm: s.peakWeekMosquito, ps: ps.week, wn: wn.week, mi: wn.mosqInfPer1000 }), basis: ['summary.peakWeekMosquito', 'daily.suitability', 'mosq.trait.PDR'] };
    }
    case 'horses':
      return { text: fill('horses', lang, { hinf: Math.round(s.horseInfections), hcl: Math.round(s.horseClinical), hdead: Math.round(s.horseDeaths) }), basis: ['summary.horse*'] };
    case 'person': {
      const p = ctx.person;
      if (!p || p.illnessDay === null) return { text: fill('personHealthy', lang, { age: p?.ageGroup ?? '?' }), basis: ['neuro subject'] };
      let text = fill('person', lang, {
        age: p.ageGroup,
        outcome: p.outcome,
        d: Math.round(p.illnessDay),
        rna: p.bloodRnaLog10PerMl ?? 0,
        infl: p.cnsInflammation ?? 0,
        loss: p.neuronLossPercent ?? 0,
      });
      if (p.flaccidParalysis) {
        const [side, limb] = p.flaccidParalysis.split(' ');
        text += ' ' + fill('afp', lang, { side: SIDES[lang][side] ?? side, limb: SIDES[lang][limb] ?? limb });
      }
      return { text, basis: ['within-host model', 'neuro.link'] };
    }
    case 'prevent':
      return {
        text: fill('prevent', lang, {}),
        basis: ['interventions', 'model card'],
        suggest: {
          label: S.larvLabel[lang],
          interventions: [{ kind: 'larviciding', zone: { type: 'all' }, coverage: 0.6, start: { type: 'detection', delayDays: 7 }, durationWeeks: 8 }],
        },
      };
    case 'fork': {
      if (!ctx.fork || !ctx.baselineSummary) return { text: fill('noFork', lang, {}), basis: [] };
      return {
        text: fill('fork', lang, {
          label: ctx.fork.scenario.label,
          rep1: Math.round(ctx.fork.summary.humanReported),
          rep0: Math.round(ctx.baselineSummary.humanReported),
          d1: Math.round(ctx.fork.summary.humanDeaths),
          d0: Math.round(ctx.baselineSummary.humanDeaths),
        }),
        basis: ['baseline', 'fork', `seed ${ctx.scenario.seed}`],
      };
    }
    case 'observed': {
      const o = ctx.observed;
      if (!o || o.humanCasesReported === null) return { text: fill('observedNone', lang, { year: String(y) }), basis: ['data/calibration/tunisia_wnv_cases.json'] };
      const ratio = s.humanReported / Math.max(1, o.humanCasesReported);
      const verdict = fill(ratio <= 1 ? 'verdictBelow' : 'verdictFar', lang, {});
      return { text: fill('observed', lang, { obs: o.humanCasesReported, year: String(y), rep: Math.round(s.humanReported), verdict }), basis: ['data/calibration/tunisia_wnv_cases.json'] };
    }
    default:
      return { text: fill('help', lang, {}), basis: [] };
  }
}
