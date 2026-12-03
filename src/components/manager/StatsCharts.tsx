/**
 * Graphiques des statistiques de la gérante : courbes lissées (SVG), anneaux de
 * progression vers les objectifs, carte de chaleur des heures. Sans
 * bibliothèque ; chaque graphique porte aussi son contenu en texte pour le
 * lecteur d'écran.
 */

import { capitalize } from "@/lib/text";

type Series = { label: string; color: string; values: number[] };

/** Courbe lissée passant par les points (Catmull-Rom converti en courbes de Bézier). */
function smoothPath(points: [number, number][]) {
  if (points.length === 0) return "";
  let path = `M ${points[0][0]} ${points[0][1]}`;
  for (let index = 0; index < points.length - 1; index += 1) {
    const [x0, y0] = points[index - 1] ?? points[index];
    const [x1, y1] = points[index];
    const [x2, y2] = points[index + 1];
    const [x3, y3] = points[index + 2] ?? points[index + 1];
    const c1x = x1 + (x2 - x0) / 6;
    const c1y = y1 + (y2 - y0) / 6;
    const c2x = x2 - (x3 - x1) / 6;
    const c2y = y2 - (y3 - y1) / 6;
    path += ` C ${c1x} ${Math.max(c1y, 0)} ${c2x} ${Math.max(c2y, 0)} ${x2} ${y2}`;
  }
  return path;
}

/**
 * Taille des libellés des axes, en unités du dessin (720 de large) : le dessin rapetisse
 * sur téléphone, les libellés gardent environ 13 px à l'écran.
 */
const AXIS_TEXT = "text-[30px] sm:text-[18px] lg:text-[14px]";

/** Arrondi « joli » du maximum de l'axe : divisible en 4 graduations rondes (4, 8, 12, 20, 40, 100…). */
function niceMax(value: number) {
  const small = [4, 8, 12, 20, 40];
  const found = small.find((candidate) => candidate >= value);
  if (found) return found;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 4, 5, 10].find((candidate) => candidate * power >= value) ?? 10;
  return step * power;
}

export function LineChart({
  id,
  series,
  labels,
  format = (value: number) => String(value),
  summary,
}: {
  id: string;
  series: Series[];
  /** Libellé de chaque point (jour du mois…). */
  labels: string[];
  format?: (value: number) => string;
  summary: string;
}) {
  const width = 720;
  const height = 300;
  // Marges larges : sur téléphone le dessin est réduit de moitié, les libellés restent lisibles.
  const pad = { top: 20, right: 16, bottom: 48, left: 124 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const max = niceMax(Math.max(1, ...series.flatMap((item) => item.values)));
  const x = (index: number) =>
    pad.left + (labels.length > 1 ? (index / (labels.length - 1)) * innerW : innerW / 2);
  const y = (value: number) => pad.top + innerH - (value / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ratio * max);
  const every = Math.max(1, Math.ceil(labels.length / 6));
  return (
    <figure className="mt-4">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={summary}>
        <defs>
          {series.map((item, index) => (
            <linearGradient key={item.label} id={`${id}-fill-${index}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={item.color} stopOpacity={index === 0 ? 0.22 : 0.12} />
              <stop offset="100%" stopColor={item.color} stopOpacity="0" />
            </linearGradient>
          ))}
        </defs>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="#e6e9f0"
              strokeDasharray={tick === 0 ? undefined : "3 4"}
            />
            <text x={pad.left - 10} y={y(tick) + 6} textAnchor="end" className={AXIS_TEXT} fill="#5b6275">
              {format(tick)}
            </text>
          </g>
        ))}
        {labels.map((label, index) =>
          index % every === 0 || index === labels.length - 1 ? (
            <text
              key={label}
              x={x(index)}
              y={height - 12}
              textAnchor="middle"
              className={AXIS_TEXT}
              fill="#5b6275"
            >
              {label}
            </text>
          ) : null,
        )}
        {series.map((item, index) => {
          const points = item.values.map((value, position) => [x(position), y(value)] as [number, number]);
          const line = smoothPath(points);
          return (
            <g key={item.label}>
              <path
                d={`${line} L ${x(item.values.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`}
                fill={`url(#${id}-fill-${index})`}
              />
              <path d={line} fill="none" stroke={item.color} strokeWidth="2.5" strokeLinecap="round" />
              {item.values.map((value, position) =>
                value > 0 ? (
                  <circle
                    key={position}
                    cx={x(position)}
                    cy={y(value)}
                    r="3"
                    fill="#fff"
                    stroke={item.color}
                    strokeWidth="2"
                  >
                    <title>{`${labels[position]} · ${item.label} : ${format(value)}`}</title>
                  </circle>
                ) : null,
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-soft">
        {series.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-1 w-5 rounded-full"
              style={{ backgroundColor: item.color }}
            />
            {item.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Chemin d'une barre arrondie en haut (4 unités), posée sur la ligne de base. */
function barPath(x: number, top: number, width: number, base: number) {
  const radius = Math.min(4, width / 2, Math.max(base - top, 0));
  if (base - top <= 0) return "";
  return `M ${x} ${base} V ${top + radius} Q ${x} ${top} ${x + radius} ${top} H ${x + width - radius} Q ${x + width} ${top} ${x + width} ${top + radius} V ${base} Z`;
}

/**
 * Histogramme d'une seule série (chiffre d'affaires par jour ou par mois) : barres fines
 * arrondies, grille discrète, info-bulle au survol de chaque barre. Une barre peut être mise
 * en avant (le mois en cours) ; les autres gardent la même couleur, plus claire.
 */
export function BarChart({
  values,
  labels,
  color,
  format = (value: number) => String(value),
  summary,
  highlight,
  valueLabels = false,
  average,
}: {
  values: number[];
  labels: string[];
  color: string;
  format?: (value: number) => string;
  summary: string;
  /** Barre mise en avant (index) ; sans elle, toutes les barres sont pleines. */
  highlight?: number;
  /** Montant écrit au-dessus de chaque barre (peu de barres seulement). */
  valueLabels?: boolean;
  /** Ligne pointillée de repère (moyenne), avec son libellé. */
  average?: { value: number; label: string };
}) {
  const width = 720;
  const height = valueLabels ? 260 : 300;
  const pad = { top: valueLabels ? 52 : 20, right: 16, bottom: 48, left: valueLabels ? 16 : 124 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  // Sans axe gradué (montants écrits sur les barres) : la plus haute barre prend toute la hauteur.
  const max = valueLabels ? Math.max(1, ...values) : niceMax(Math.max(1, ...values));
  const step = innerW / Math.max(values.length, 1);
  const barW = Math.max(step * (valueLabels ? 0.56 : 0.64), 2);
  const base = pad.top + innerH;
  const y = (value: number) => base - (value / max) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ratio * max);
  const every = values.length > 12 ? Math.max(1, Math.ceil(values.length / 6)) : 1;
  return (
    <figure className="mt-4">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={summary}>
        {!valueLabels &&
          ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={y(tick)}
                y2={y(tick)}
                stroke="#e6e9f0"
                strokeDasharray={tick === 0 ? undefined : "3 4"}
              />
              <text x={pad.left - 10} y={y(tick) + 6} textAnchor="end" className={AXIS_TEXT} fill="#5b6275">
                {format(tick)}
              </text>
            </g>
          ))}
        {valueLabels && <line x1={pad.left} x2={width - pad.right} y1={base} y2={base} stroke="#e6e9f0" />}
        {average && average.value > 0 && (
          <line
            aria-hidden="true"
            x1={pad.left}
            x2={width - pad.right}
            y1={y(average.value)}
            y2={y(average.value)}
            stroke="#5b6275"
            strokeDasharray="5 6"
            strokeWidth="1.5"
          />
        )}
        {values.map((value, index) => {
          const x = pad.left + index * step + (step - barW) / 2;
          const muted = highlight !== undefined && index !== highlight;
          return (
            <g key={index} className="group">
              {/* Zone de survol plus large que la barre. */}
              <rect x={pad.left + index * step} y={pad.top} width={step} height={innerH} fill="transparent" />
              {value > 0 && (
                <path
                  d={barPath(x, y(value), barW, base)}
                  fill={color}
                  fillOpacity={muted ? 0.3 : 1}
                  className="transition-opacity group-hover:opacity-80"
                />
              )}
              {valueLabels && (
                <text
                  x={x + barW / 2}
                  y={y(value) - 12}
                  textAnchor="middle"
                  className="text-[25px] font-semibold sm:text-[17px] lg:text-[14px]"
                  fill={muted ? "#5b6275" : "#0b1033"}
                >
                  {format(value)}
                </text>
              )}
              {(index % every === 0 || index === values.length - 1) && (
                <text
                  x={x + barW / 2}
                  y={height - 12}
                  textAnchor="middle"
                  className={`${AXIS_TEXT} ${index === highlight ? "font-semibold" : ""}`}
                  fill={index === highlight ? "#0b1033" : "#5b6275"}
                >
                  {labels[index]}
                </text>
              )}
              <title>{`${labels[index]} : ${format(value)}`}</title>
            </g>
          );
        })}
      </svg>
      {average && average.value > 0 && (
        // Légende sous le graphique : le libellé ne chevauche jamais les barres.
        <figcaption className="mt-2 flex items-center gap-2 text-sm text-ink-soft">
          <span aria-hidden="true" className="w-5 border-t-[1.5px] border-dashed border-ink-soft" />
          {average.label}
        </figcaption>
      )}
    </figure>
  );
}

/**
 * Barres empilées jour par jour (rendez-vous en ligne + ajoutés par la gérante) : une
 * couleur par série, un fin espace blanc entre les deux parties, légende, info-bulle au
 * survol. Plus lisible que des courbes pour des petits nombres qui varient chaque jour.
 */
export function StackedBarChart({
  labels,
  series,
  summary,
}: {
  labels: string[];
  series: Series[];
  summary: string;
}) {
  const width = 720;
  const height = 280;
  const pad = { top: 16, right: 16, bottom: 48, left: 72 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;
  const totals = labels.map((_, index) => series.reduce((sum, item) => sum + (item.values[index] ?? 0), 0));
  const max = niceMax(Math.max(1, ...totals));
  const base = pad.top + innerH;
  const scale = (value: number) => (value / max) * innerH;
  const step = innerW / Math.max(labels.length, 1);
  const barW = Math.max(step * 0.62, 2);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ratio * max);
  const every = Math.max(1, Math.ceil(labels.length / 6));
  return (
    <figure className="mt-4">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img" aria-label={summary}>
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={base - scale(tick)}
              y2={base - scale(tick)}
              stroke="#e6e9f0"
              strokeDasharray={tick === 0 ? undefined : "3 4"}
            />
            <text
              x={pad.left - 10}
              y={base - scale(tick) + 6}
              textAnchor="end"
              className={AXIS_TEXT}
              fill="#5b6275"
            >
              {tick}
            </text>
          </g>
        ))}
        {labels.map((label, index) => {
          const x = pad.left + index * step + (step - barW) / 2;
          let top = base;
          const parts = series
            .map((item) => ({ item, value: item.values[index] ?? 0 }))
            .filter((part) => part.value > 0);
          return (
            <g key={label} className="group">
              <rect x={pad.left + index * step} y={pad.top} width={step} height={innerH} fill="transparent" />
              {parts.map((part, position) => {
                const bottom = top;
                const segment = scale(part.value);
                top = bottom - segment;
                const last = position === parts.length - 1;
                // Espace blanc de 2 unités entre deux parties ; seule la dernière est arrondie en haut.
                const gap = position > 0 ? 2 : 0;
                return last ? (
                  <path
                    key={part.item.label}
                    d={barPath(x, top, barW, bottom - gap)}
                    fill={part.item.color}
                    className="transition-opacity group-hover:opacity-80"
                  />
                ) : (
                  <rect
                    key={part.item.label}
                    x={x}
                    y={top}
                    width={barW}
                    height={Math.max(segment - gap, 0)}
                    fill={part.item.color}
                    className="transition-opacity group-hover:opacity-80"
                  />
                );
              })}
              {(index % every === 0 || index === labels.length - 1) && (
                <text
                  x={x + barW / 2}
                  y={height - 12}
                  textAnchor="middle"
                  className={AXIS_TEXT}
                  fill="#5b6275"
                >
                  {label}
                </text>
              )}
              <title>
                {[label, ...series.map((item) => `${item.label} : ${item.values[index] ?? 0}`)].join(" · ")}
              </title>
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-soft">
        {series.map((item) => (
          <span key={item.label} className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 rounded-sm"
              style={{ backgroundColor: item.color }}
            />
            {item.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/**
 * Où en est un objectif : en avance, en retard, atteint, non atteint (mois terminé), ou trop
 * tôt pour le dire (début du mois en cours, pas encore « en retard »).
 */
export type GoalStatus = "ahead" | "behind" | "reached" | "missed" | "early";

const STATUS_STYLE: Record<GoalStatus, { className: string; icon: string }> = {
  ahead: { className: "bg-success-soft text-success-ink", icon: "M5 12l4 4 10-10" },
  reached: { className: "bg-success-soft text-success-ink", icon: "M5 12l4 4 10-10" },
  behind: { className: "bg-warning-soft text-warning-ink", icon: "M12 8v5m0 3.5v.01" },
  missed: { className: "bg-[#eef0f5] text-ink-soft", icon: "M7 12h10" },
  early: {
    className: "bg-[#eef0f5] text-ink-soft",
    icon: "M12 7.5V12l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0",
  },
};

/**
 * Progression vers un objectif du mois : barre horizontale à l'accent, repère du rythme
 * attendu aujourd'hui (mois en cours), état écrit et pictogramme (jamais la couleur seule).
 */
export function GoalBar({
  label,
  value,
  goal,
  valueText,
  goalText,
  detailText,
  pace,
  paceLabel,
  status,
  statusLabel,
}: {
  label: string;
  value: number;
  goal: number;
  valueText: string;
  goalText: string;
  /** « Encore 679 € pour l'atteindre », « Objectif atteint »… */
  detailText: string;
  /** Part du mois écoulée (0 à 1), seulement pour le mois en cours. */
  pace: number | null;
  paceLabel: string;
  status: GoalStatus;
  statusLabel: string;
}) {
  const ratio = goal > 0 ? value / goal : 0;
  const style = STATUS_STYLE[status];
  return (
    <div className="rounded-2xl border border-hairline bg-white p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.9375rem] font-medium text-night">{label}</p>
          <p className="mt-0.5 text-sm text-ink-soft">
            <span className="font-semibold text-night tabular-nums">{valueText}</span> / {goalText}
          </p>
        </div>
        <p className="font-display text-[1.6rem] font-semibold leading-none text-night tabular-nums">
          {Math.round(ratio * 100)}&nbsp;%
        </p>
      </div>
      <div
        className="relative mt-4 h-2.5 rounded-full bg-[#eef0f6]"
        role="img"
        aria-label={`${label} : ${valueText} / ${goalText} · ${statusLabel}`}
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-700 ease-out motion-reduce:transition-none"
          style={{ width: `${Math.min(ratio, 1) * 100}%` }}
        />
        {pace !== null && pace > 0 && pace < 1 && (
          <span
            aria-hidden="true"
            title={paceLabel}
            className="absolute -top-1.5 -bottom-1.5 w-0.5 rounded-full bg-night/70"
            style={{ left: `calc(${pace * 100}% - 1px)` }}
          />
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-medium ${style.className}`}
        >
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            className="size-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d={style.icon} />
          </svg>
          {statusLabel}
        </span>
        <span className="text-ink-soft">{detailText}</span>
      </div>
      {pace !== null && pace > 0 && pace < 1 && (
        <p className="mt-2 flex items-center gap-1.5 text-[0.8125rem] text-ink-soft">
          <span aria-hidden="true" className="inline-block h-3 w-0.5 rounded-full bg-night/70" />
          {paceLabel}
        </p>
      )}
    </div>
  );
}

/**
 * Objectifs des mois précédents : une ligne par objectif, une case par mois avec le
 * pourcentage atteint et une petite barre (pleine au-delà de 100 %).
 */
export function GoalHistory({
  months,
  rows,
}: {
  months: string[];
  rows: { label: string; cells: { value: string; ratio: number }[] }[];
}) {
  return (
    <div className="mt-4 overflow-hidden rounded-2xl border border-hairline">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="bg-[#f7f8fb] text-ink-soft">
            <th scope="col" className="w-[34%] px-3 py-2 text-left font-medium sm:px-4">
              <span className="sr-only">{rows.map((row) => row.label).join(", ")}</span>
            </th>
            {months.map((month) => (
              <th key={month} scope="col" className="px-2 py-2 text-left font-medium sm:px-3">
                {capitalize(month)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-t border-hairline">
              <th scope="row" className="px-3 py-3 text-left font-medium text-night sm:px-4">
                {row.label}
              </th>
              {row.cells.map((cell, index) => (
                <td key={index} className="px-2 py-3 align-top sm:px-3">
                  <span className="block font-semibold text-night tabular-nums">
                    {Math.round(cell.ratio * 100)}&nbsp;%
                  </span>
                  <span className="mt-0.5 block truncate text-[0.8125rem] text-ink-soft tabular-nums">
                    {cell.value}
                  </span>
                  <span aria-hidden="true" className="mt-1.5 block h-1.5 rounded-full bg-[#eef0f6]">
                    <span
                      className={`block h-full rounded-full ${cell.ratio >= 1 ? "bg-success" : "bg-accent/70"}`}
                      style={{ width: `${Math.min(cell.ratio, 1) * 100}%` }}
                    />
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Heures les plus demandées : une case par heure, plus foncée quand elle est chargée. */
export function HourHeat({
  hours,
  from,
  to,
  label,
}: {
  hours: number[];
  from: number;
  to: number;
  label: (hour: number, count: number) => string;
}) {
  const slice = hours.slice(from, to);
  const max = Math.max(1, ...slice);
  return (
    <ul
      className="mt-4 grid gap-1.5"
      style={{ gridTemplateColumns: `repeat(${slice.length}, minmax(0, 1fr))` }}
    >
      {slice.map((count, index) => {
        const hour = from + index;
        return (
          <li key={hour} className="flex flex-col items-center gap-1.5">
            <span className="sr-only">{label(hour, count)}</span>
            {/* Nombre de rendez-vous au-dessus de la case (lisible quelle que soit sa teinte). */}
            <span aria-hidden="true" className="h-5 text-[0.8125rem] font-semibold text-night tabular-nums">
              {count > 0 ? count : ""}
            </span>
            <span
              aria-hidden="true"
              title={label(hour, count)}
              className="h-12 w-full rounded-lg"
              style={{
                backgroundColor: `color-mix(in srgb, #5046e5 ${Math.round(8 + (count / max) * 82)}%, white)`,
              }}
            />
            <span aria-hidden="true" className="text-[0.8125rem] text-ink-soft tabular-nums">
              {hour}h
            </span>
          </li>
        );
      })}
    </ul>
  );
}
