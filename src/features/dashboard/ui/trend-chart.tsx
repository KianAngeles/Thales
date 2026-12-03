"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { MIN_TREND_POINTS, type TrendPoint } from "@/src/features/dashboard/domain/trends";

const HEIGHT = 150;
const PLOT_TOP = 10;
const PLOT_BOTTOM = 128;
const LEFT = 30;
const TOOLTIP_WIDTH = 140;

/**
 * A rounded top for a count axis with three gridlines (0, half, top): always
 * even, so the middle line lands on a whole number.
 */
function countAxisMax(points: readonly TrendPoint[]) {
  const max = Math.max(0, ...points.map((point) => point.value));

  return Math.max(2, Math.ceil(max / 2) * 2);
}

/** Every x label up to six points; past that four, spread evenly, both ends included. */
function labelIndexes(count: number) {
  if (count <= 6) {
    return Array.from({ length: count }, (_, index) => index);
  }

  return [...new Set([0, Math.round((count - 1) / 3), Math.round(((count - 1) * 2) / 3), count - 1])];
}

export type TrendChartProps = {
  title: string;
  /** The big number beside the title. */
  headline: string;
  caption: string;
  points: TrendPoint[];
  /** "percent" fixes the axis at 0–100%; "count" rounds up from the data. */
  scale: "percent" | "count";
  /** A dashed reference line, in axis units, labelled `${goal}% goal`. */
  goal?: number;
  /** Written description of the line for screen readers. */
  description: string;
  /** The table's two column headings. */
  columns: [string, string];
  /** Shown instead of a line when there are fewer than two points. */
  emptyText: string;
  /**
   * "line" joins the points; "bar" draws one bar per point, the first one in
   * the text colour and the rest in gray (today against the days ahead).
   */
  kind?: "line" | "bar";
  /** Shows the empty note even with enough points, e.g. a week of zeros. */
  empty?: boolean;
  /** Caps the table's height so a long series scrolls inside the panel. */
  tableMaxHeight?: number;
};

/**
 * One series, one line, in the text colour. Grid in the border token, axis
 * labels in faint. The crosshair snaps to the nearest point under the pointer,
 * the arrow keys walk the same points from the keyboard, and Table shows the
 * numbers themselves, so nothing is reachable only by hovering.
 */
export function TrendChart({
  title,
  headline,
  caption,
  points,
  scale,
  goal,
  description,
  columns,
  emptyText,
  kind = "line",
  empty = false,
  tableMaxHeight,
}: TrendChartProps) {
  const [showTable, setShowTable] = useState(false);
  const [active, setActive] = useState<number | null>(null);
  const [width, setWidth] = useState(470);
  const frameRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const enough = points.length >= MIN_TREND_POINTS && !empty;
  const bars = kind === "bar";

  useEffect(() => {
    const frame = frameRef.current;

    if (!frame) {
      return;
    }

    const observer = new ResizeObserver(([entry]) => {
      setWidth(Math.max(200, Math.round(entry.contentRect.width)));
    });

    observer.observe(frame);

    return () => observer.disconnect();
  }, [showTable, enough]);

  const right = width - (goal === undefined ? 40 : 56);
  const max = scale === "percent" ? 100 : countAxisMax(points);
  const step = points.length > 1 ? (right - LEFT) / (points.length - 1) : 0;
  const band = points.length > 0 ? (right - LEFT) / points.length : 0;
  const barWidth = Math.min(28, band * 0.6);
  const x = (index: number) => (bars ? LEFT + band * index + band / 2 : LEFT + index * step);
  const y = (value: number) => PLOT_BOTTOM - (value / max) * (PLOT_BOTTOM - PLOT_TOP);
  const format = (value: number) => (scale === "percent" ? `${value}%` : String(value));
  const grid = [0, max / 2, max];
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"}${x(index).toFixed(1)} ${y(point.value).toFixed(1)}`)
    .join(" ");
  const last = points.length - 1;
  const hovered = active === null ? null : points[active];

  function nearestIndex(event: PointerEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const pointerX = ((event.clientX - box.left) / box.width) * width;

    const raw = bars ? Math.floor((pointerX - LEFT) / (band || 1)) : Math.round((pointerX - LEFT) / (step || 1));

    return Math.min(last, Math.max(0, raw));
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const current = active ?? last;
    const next =
      event.key === "ArrowLeft"
        ? Math.max(0, current - 1)
        : event.key === "ArrowRight"
          ? Math.min(last, current + 1)
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;

    if (event.key === "Escape") {
      setActive(null);
      return;
    }

    if (next !== null) {
      event.preventDefault();
      setActive(next);
    }
  }

  const tipLeft =
    active === null ? 0 : x(active) + 12 + TOOLTIP_WIDTH > width ? x(active) - 12 - TOOLTIP_WIDTH : x(active) + 12;
  const tipTop = hovered ? Math.max(0, y(hovered.value) - 46) : 0;

  return (
    <section
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-2.5 rounded-panel border border-border px-[18px] py-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id={titleId} className="text-meta font-medium text-faint">
            {title}
          </h2>
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-mono text-figure font-medium text-foreground">{headline}</span>
            <span className="text-muted">{caption}</span>
          </p>
        </div>
        {enough ? (
          <button
            type="button"
            onClick={() => setShowTable((value) => !value)}
            aria-label={showTable ? `Show ${title.toLowerCase()} as a chart` : `Show ${title.toLowerCase()} as a table`}
            className="touch-target h-[26px] shrink-0 rounded-row border border-border-strong px-2 text-meta text-muted transition-colors hover:border-border-stronger hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            {showTable ? "Chart" : "Table"}
          </button>
        ) : null}
      </div>

      {!enough ? (
        <p className="flex h-[150px] items-center justify-center text-center text-meta text-faint">
          {emptyText}
        </p>
      ) : showTable ? (
        <div className="overflow-y-auto" style={tableMaxHeight ? { maxHeight: tableMaxHeight } : undefined}>
        <table className="w-full border-collapse text-meta">
          <caption className="sr-only">{title}</caption>
          <thead>
            <tr>
              <th scope="col" className="border-b border-border py-1 text-left font-medium text-faint">
                {columns[0]}
              </th>
              <th scope="col" className="border-b border-border py-1 text-right font-medium text-faint">
                {columns[1]}
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.detail}>
                <td className="border-b border-border py-[3px] text-muted">{point.detail}</td>
                <td className="border-b border-border py-[3px] text-right font-mono text-foreground">
                  {point.valueText}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        <div
          ref={frameRef}
          tabIndex={0}
          role="group"
          aria-label={`${title}. ${description} Use the left and right arrow keys to read each value.`}
          onKeyDown={onKeyDown}
          onBlur={() => setActive(null)}
          className="relative w-full rounded-row focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ height: HEIGHT }}
        >
          <svg
            width={width}
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
            aria-hidden="true"
            className="block max-w-full overflow-visible"
            onPointerMove={(event) => setActive(nearestIndex(event))}
            onPointerLeave={() => setActive(null)}
          >
            {grid.map((value) => (
              <g key={value}>
                <line x1={LEFT} x2={right} y1={y(value)} y2={y(value)} className="stroke-border" strokeWidth={1} />
                <text
                  x={LEFT - 8}
                  y={y(value) + 3}
                  textAnchor="end"
                  className="fill-faint font-mono text-[10px]"
                >
                  {format(value)}
                </text>
              </g>
            ))}

            {goal !== undefined ? (
              <g>
                <line
                  x1={LEFT}
                  x2={right}
                  y1={y(goal)}
                  y2={y(goal)}
                  className="stroke-disabled"
                  strokeWidth={1}
                  strokeDasharray="3 4"
                />
                <text x={right + 4} y={y(goal) + 3} className="fill-faint text-[10px]">
                  {goal}% goal
                </text>
              </g>
            ) : null}

            {(bars ? points.map((_, index) => index) : labelIndexes(points.length)).map((index) => (
              <text
                key={index}
                x={x(index)}
                y={146}
                textAnchor="middle"
                className="fill-faint font-mono text-[10px]"
              >
                {points[index].label}
              </text>
            ))}

            {bars
              ? points.map((point, index) => {
                  const top = y(point.value);
                  const height = PLOT_BOTTOM - top;
                  const radius = Math.min(4, height);
                  const left = x(index) - barWidth / 2;

                  return point.value > 0 ? (
                    <path
                      key={point.detail}
                      // Rounded at the data end, square at the baseline.
                      d={`M${left} ${PLOT_BOTTOM} L${left} ${top + radius} Q${left} ${top} ${left + radius} ${top} L${left + barWidth - radius} ${top} Q${left + barWidth} ${top} ${left + barWidth} ${top + radius} L${left + barWidth} ${PLOT_BOTTOM} Z`}
                      className={
                        index === 0 ? "fill-foreground" : active === index ? "fill-muted" : "fill-disabled"
                      }
                    />
                  ) : null;
                })
              : null}

            {bars && points[0] ? (
              <text
                x={x(0)}
                y={y(points[0].value) - 6}
                textAnchor="middle"
                className="fill-foreground font-mono text-[11px]"
              >
                {points[0].valueText}
              </text>
            ) : null}

            {!bars && active !== null ? (
              <line
                x1={x(active)}
                x2={x(active)}
                y1={PLOT_TOP}
                y2={PLOT_BOTTOM}
                className="stroke-border-stronger"
                strokeWidth={1}
              />
            ) : null}

            {!bars ? (
              <>
                <path
                  d={path}
                  fill="none"
                  className="stroke-foreground"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />

                <circle
                  cx={x(last)}
                  cy={y(points[last].value)}
                  r={4}
                  className="fill-foreground stroke-background"
                  strokeWidth={2}
                />
                <text
                  x={x(last) + 9}
                  y={y(points[last].value) + 4}
                  className="fill-foreground font-mono text-[11px]"
                >
                  {points[last].valueText}
                </text>
              </>
            ) : null}

            {!bars && hovered && active !== null && active !== last ? (
              <circle
                cx={x(active)}
                cy={y(hovered.value)}
                r={4}
                className="fill-foreground stroke-background"
                strokeWidth={2}
              />
            ) : null}

            {/* The whole plot is the hit target, so the pointer finds the
                nearest week or attempt without having to land on the line. */}
            <rect x={0} y={0} width={width} height={PLOT_BOTTOM + 4} fill="transparent" />
          </svg>

          {hovered ? (
            <div
              className="pointer-events-none absolute flex flex-col gap-px rounded-row border border-border-strong bg-surface px-2 py-1.5 text-meta"
              style={{ left: tipLeft, top: tipTop, width: TOOLTIP_WIDTH }}
            >
              <span className="font-mono text-foreground">{hovered.valueWords}</span>
              <span className="truncate text-faint">{hovered.detail}</span>
            </div>
          ) : null}

          <p className="sr-only" aria-live="polite">
            {hovered ? `${hovered.detail}: ${hovered.valueWords}` : ""}
          </p>
        </div>
      )}
    </section>
  );
}
