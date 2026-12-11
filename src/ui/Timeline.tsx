// The timeline is the epidemic curve. Three small multiples share one time axis (never a dual axis):
//   a thin temperature-suitability strip, relative host-seeking mosquito abundance, and weekly
//   reported human cases (baseline bars, fork as an outlined bar beside it).
// Drag or use the arrow keys to scrub; the cursor is the only use of the accent colour here.

import { useMemo, useRef, useState } from 'preact/hooks';
import { scaleLinear } from 'd3';
import { fmtDate, fmtNum, t } from '../i18n/i18n';
import { weekly } from '../sim/model';
import { baselineResult, day, forkResult, playing, speed, theme, viewing } from '../state/store';
import { PALETTES } from './palette';
import type { SimEvent, SimResult } from '../sim/types';

const H_SUIT = 6;
const H_MOSQ = 30;
const H_CASE = 56;
const GAP = 6;
const H_AXIS = 18;
const TOTAL = H_SUIT + GAP + H_MOSQ + GAP + H_CASE + H_AXIS;

function series(r: SimResult | null) {
  if (!r) return null;
  const cases = weekly(r.daily.humanReported);
  const mosq = weekly(r.daily.mosqActive).map((v) => v / 7);
  const suit = weekly(r.daily.suitability).map((v) => v / 7);
  return { cases, mosq, suit };
}

const EVENT_KINDS = new Set<SimEvent['kind']>(['firstMigrantInfectious', 'detection', 'firstHumanCase', 'interventionStart', 'hospitalOverCapacity']);

export function Timeline() {
  const base = baselineResult.value;
  const fork = forkResult.value;
  const pal = PALETTES[theme.value];
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(1200);
  const [hover, setHover] = useState<number | null>(null);
  const b = useMemo(() => series(base), [base]);
  const f = useMemo(() => series(fork), [fork]);

  if (!base || !b) return null;
  const nDays = base.nDays;
  const nWeeks = b.cases.length;
  const x = scaleLinear().domain([0, nDays]).range([0, width]);
  const maxCases = Math.max(1, ...b.cases, ...(f?.cases ?? []));
  const maxMosq = Math.max(1, ...b.mosq, ...(f?.mosq ?? []));
  const yCase = scaleLinear().domain([0, maxCases]).range([H_CASE, 0]).nice();
  const yMosq = scaleLinear().domain([0, maxMosq]).range([H_MOSQ, 2]);
  const top = { suit: 0, mosq: H_SUIT + GAP, cases: H_SUIT + GAP + H_MOSQ + GAP };
  const bw = Math.max(1, x(7) - x(0) - 2);
  const year = base.year;

  const setFromClient = (clientX: number) => {
    const svg = ref.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const px = clientX - rect.left;
    day.value = Math.max(0, Math.min(nDays - 1, x.invert(px)));
  };

  const mosqPath = (s: number[]) =>
    s.map((v, w) => `${w === 0 ? 'M' : 'L'}${x(w * 7 + 3.5).toFixed(1)},${(top.mosq + yMosq(v)).toFixed(1)}`).join('');

  const hw = hover ?? Math.floor(day.value / 7);
  const monthStarts = Array.from({ length: 12 }, (_, m) => Math.round((Date.UTC(year, m, 1) - Date.UTC(year, 0, 1)) / 86400000));
  const events = (viewing.value === 'fork' && fork ? fork : base).events.filter((e) => EVENT_KINDS.has(e.kind));

  return (
    <section class="timeline" aria-label={t('timeline.label')}>
      <div class="timeline-controls">
        <button
          type="button"
          class="play"
          aria-label={playing.value ? t('time.pause') : t('time.play')}
          onClick={() => {
            if (day.value >= nDays - 1) day.value = 0;
            playing.value = !playing.value;
          }}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            {playing.value ? <path d="M4 3h3v10H4zM9 3h3v10H9z" fill="currentColor" /> : <path d="M4 2.5l9 5.5l-9 5.5z" fill="currentColor" />}
          </svg>
        </button>
        <div class="readout">
          <span class="readout-week">{t('time.week', { w: Math.floor(day.value / 7) + 1 })}</span>
          <span class="readout-date">{fmtDate(year, Math.floor(day.value), { day: 'numeric', month: 'long', year: 'numeric' })}</span>
        </div>
        <label class="speed">
          <span>{t('time.speed')}</span>
          <select value={String(speed.value)} onChange={(e) => (speed.value = Number((e.target as HTMLSelectElement).value))}>
            <option value="3.5">{t('time.halfWeek')}</option>
            <option value="7">{t('time.weekPerSec')}</option>
            <option value="21">{t('time.threeWeeks')}</option>
          </select>
        </label>
        <div class="timeline-legend" aria-hidden="true">
          <span><i class="sw sw-bar" style={{ background: pal.I }} />{t('whatif.baseline')}</span>
          {fork && (
            <span>
              <i class="sw sw-outline" style={{ borderColor: pal.fork }} />
              {t('whatif.fork')}
            </span>
          )}
        </div>
      </div>
      <div
        dir="ltr"
        class="timeline-plot"
        ref={(el) => {
          if (el) {
            const w = Math.round(el.clientWidth);
            if (w && w !== width) setWidth(w);
          }
        }}
      >
        <svg
          ref={ref}
          width={width}
          height={TOTAL}
          role="slider"
          tabIndex={0}
          aria-valuemin={1}
          aria-valuemax={nWeeks}
          aria-valuenow={Math.floor(day.value / 7) + 1}
          aria-valuetext={`${t('time.week', { w: Math.floor(day.value / 7) + 1 })}, ${fmtNum(b.cases[Math.floor(day.value / 7)] ?? 0)} ${t('metric.humanCases')}`}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') day.value = Math.min(nDays - 1, Math.floor(day.value) + (e.shiftKey ? 7 : 1));
            else if (e.key === 'ArrowLeft') day.value = Math.max(0, Math.floor(day.value) - (e.shiftKey ? 7 : 1));
            else if (e.key === 'Home') day.value = 0;
            else if (e.key === 'End') day.value = nDays - 1;
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
          onPointerDown={(e) => {
            (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
            playing.value = false;
            setFromClient(e.clientX);
          }}
          onPointerMove={(e) => {
            const svg = ref.current!;
            const rect = svg.getBoundingClientRect();
            const px = e.clientX - rect.left;
            setHover(Math.max(0, Math.min(nWeeks - 1, Math.floor(x.invert(px) / 7))));
            if (e.buttons & 1) setFromClient(e.clientX);
          }}
          onPointerLeave={() => setHover(null)}
        >
          <g class="flip">
            {/* Temperature suitability strip: opacity encodes relative suitability (one hue). */}
            {b.suit.map((v, w) => (
              <rect key={`s${w}`} x={x(w * 7)} y={top.suit} width={Math.max(1, x(7) - x(0))} height={H_SUIT} fill={pal.E} opacity={0.08 + 0.8 * v} />
            ))}
            {/* Mosquito band. */}
            <line x1={0} x2={width} y1={top.mosq + H_MOSQ} y2={top.mosq + H_MOSQ} class="base-rule" />
            <path d={mosqPath(b.mosq)} fill="none" stroke={pal.muted} stroke-width={2} stroke-linejoin="round" />
            {f && <path d={mosqPath(f.mosq)} fill="none" stroke={pal.fork} stroke-width={2} stroke-dasharray="4 3" />}
            {/* Cases band. */}
            <line x1={0} x2={width} y1={top.cases + H_CASE} y2={top.cases + H_CASE} class="base-rule" />
            {b.cases.map((v, w) =>
              v > 0 ? (
                <rect
                  key={`c${w}`}
                  x={x(w * 7) + 1}
                  y={top.cases + yCase(v)}
                  width={f ? bw / 2 : bw}
                  height={H_CASE - yCase(v)}
                  rx={Math.min(2, bw / 4)}
                  fill={pal.I}
                  opacity={w === hw ? 1 : 0.82}
                />
              ) : null,
            )}
            {f?.cases.map((v, w) =>
              v > 0 ? (
                <rect
                  key={`f${w}`}
                  x={x(w * 7) + 1 + bw / 2}
                  y={top.cases + yCase(v) + 0.75}
                  width={Math.max(0.5, bw / 2 - 1.5)}
                  height={Math.max(0, H_CASE - yCase(v) - 0.75)}
                  rx={1.5}
                  fill="none"
                  stroke={pal.fork}
                  stroke-width={1.5}
                />
              ) : null,
            )}
            {/* Events. */}
            {events.map((e, i) => (
              <g key={`e${i}`} transform={`translate(${x(e.day)},${top.cases - 1})`} class="event">
                <path d="M-3.5,-6 L3.5,-6 L0,0 Z" fill={pal.text} opacity={0.75} />
                <title>{`${t(`event.${e.kind}`)}, ${fmtDate(year, e.day)}`}</title>
              </g>
            ))}
            {/* Month axis. */}
            {monthStarts.map((d, m) => (
              <g key={`m${m}`} transform={`translate(${x(d)},${TOTAL - H_AXIS})`}>
                <line y1={-4} y2={0} class="tick" />
                <text y={13} x={3} class="axis-label">
                  {fmtDate(year, d, { month: 'short' })}
                </text>
              </g>
            ))}
            {/* Hover crosshair. */}
            {hover !== null && <line x1={x(hover * 7 + 3.5)} x2={x(hover * 7 + 3.5)} y1={0} y2={TOTAL - H_AXIS} class="crosshair" />}
            {/* Current day cursor. */}
            <line x1={x(day.value)} x2={x(day.value)} y1={-4} y2={TOTAL - H_AXIS + 2} stroke={pal.accent} stroke-width={2} />
            <circle cx={x(day.value)} cy={-4} r={4} fill={pal.accent} />
          </g>
          <text x={0} y={top.cases + 11} class="band-label">
            {t('metric.humanCases')}, {fmtNum(yCase.domain()[1])} {t('timeline.max')}
          </text>
          <text x={0} y={top.mosq + 11} class="band-label">
            {t('layer.mosquito')}, {t('timeline.relative')}
          </text>
        </svg>
        {hover !== null && (
          <div
            class="tip"
            style={{
              left: `${Math.min(width - 230, Math.max(0, x(hover * 7 + 3.5) + 12))}px`,
            }}
            role="status"
          >
            <strong>
              {t('time.week', { w: hover + 1 })}, {fmtDate(year, hover * 7)}
            </strong>
            <span>
              <i class="sw sw-bar" style={{ background: pal.I }} />
              {fmtNum(b.cases[hover] ?? 0)} {t('metric.humanCases')}
            </span>
            {f && (
              <span>
                <i class="sw sw-outline" style={{ borderColor: pal.fork }} />
                {fmtNum(f.cases[hover] ?? 0)} {t('whatif.fork')}
              </span>
            )}
            <span>
              {fmtNum(Math.round((100 * (b.mosq[hover] ?? 0)) / maxMosq))}% {t('timeline.ofPeak')} ({t('layer.mosquito')})
            </span>
            <span>
              {fmtNum((b.suit[hover] ?? 0) * 100)}% {t('layer.suitability')}
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
