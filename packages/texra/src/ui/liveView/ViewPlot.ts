/**
 * A live view's plot: curves and points on one pair of axes. The line above
 * it names each series by its color and reads the values under the pointer.
 */

// Third-party imports
import '@awesome.me/webawesome/dist/components/resize-observer/resize-observer.js';
import type { WaResizeEvent } from '@awesome.me/webawesome/dist/events/resize.js';
import { css, html, nothing, svg, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

// Local imports
import { TexraElement } from '@ui/litBase';
import type { PlotArea, PlotSeries } from './viewNode';

const MAX_WIDTH = 640;
const MARGIN = Object.freeze({ top: 8, right: 12, bottom: 22, left: 48 });
/** Pixels one axis label needs, along each axis. */
const TICK_SPACING = Object.freeze({ x: 80, y: 44 });

type Extent = readonly [from: number, to: number];

const formatNumber = (value: number): string =>
  String(Number(value.toPrecision(4)));

/** Round values across `extent`, at most `count` of them. */
function ticks([from, to]: Extent, count: number): number[] {
  const rough = (to - from) / Math.max(1, count);
  const power = 10 ** Math.floor(Math.log10(rough));
  const step =
    power * ([1, 2, 5].find((factor) => factor * power >= rough) ?? 10);
  const first = Math.ceil(from / step);
  const last = Math.floor(to / step);
  return Array.from(
    { length: Math.max(0, last - first + 1) },
    (_, index) => (first + index) * step,
  );
}

/** The range the values cover; a single value stands in the middle of one. */
function extentOf(values: Iterable<number>): Extent {
  let from = Infinity;
  let to = -Infinity;
  for (const value of values) {
    from = Math.min(from, value);
    to = Math.max(to, value);
  }
  if (from > to) return [0, 1];
  return from === to ? [from - 1, to + 1] : [from, to];
}

function* heights(series: readonly PlotSeries[]): Generator<number> {
  for (const { points } of series)
    for (const [, y] of points) if (y !== null) yield y;
}

function* positions(series: readonly PlotSeries[]): Generator<number> {
  for (const { points } of series) for (const [x] of points) yield x;
}

const nearest = (points: PlotSeries['points'], x: number) => {
  let best = points.at(0);
  for (const point of points)
    if (best === undefined || Math.abs(point[0] - x) < Math.abs(best[0] - x))
      best = point;
  return best;
};

@customElement('view-plot')
export class ViewPlot extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
        max-width: ${MAX_WIDTH}px;
        color: var(--color-text-secondary);
        font-size: var(--font-size-caption);
        font-variant-numeric: tabular-nums;
      }

      wa-resize-observer,
      svg {
        display: block;
      }

      .legend {
        display: flex;
        flex-wrap: wrap;
        gap: 0 var(--wa-space-s);
      }

      .key {
        display: inline-block;
        width: 14px;
        margin-inline-end: var(--wa-space-2xs);
        border-top: 2px solid;
        vertical-align: middle;
      }

      .key.is-dots {
        width: 8px;
        height: 8px;
        border: 0;
        border-radius: 50%;
      }

      /* Its width is kept while it is empty, so that pointing at the plot
         does not wrap the legend and move the plot. */
      .value {
        display: inline-block;
        min-width: 7ch;
        color: var(--wa-color-text-normal);
        font-weight: var(--font-weight-semibold);
      }

      .x-label {
        text-align: center;
      }

      text {
        fill: currentColor;
      }

      .grid {
        stroke: var(--color-border);
      }

      .cursor {
        stroke: var(--color-text-secondary);
      }

      .line {
        fill: none;
        stroke-width: 2;
        stroke-linejoin: round;
        stroke-linecap: round;
      }

      .dot {
        stroke: var(--wa-color-surface-default);
        stroke-width: 2;
      }
    `,
  ];

  @property({ attribute: false }) plot!: PlotArea;

  @state() private width = 0;
  /** Where along x the pointer is, while it is over the plot. */
  @state() private pointedX: number | null = null;

  override render(): TemplateResult {
    return html`<wa-resize-observer
      @wa-resize=${(event: WaResizeEvent) => {
        this.width = event.detail.entries[0]?.contentRect.width ?? 0;
      }}
      ><div>
        ${this.width > 0 ? this.renderPlot() : nothing}
      </div></wa-resize-observer
    >`;
  }

  private renderPlot(): TemplateResult {
    const { lines, dots, xLabel, yLabel } = this.plot;
    const series = [...lines, ...dots];
    const xExtent = this.plot.x ?? extentOf(positions(series));
    const yExtent = this.plot.y ?? extentOf(heights(series));
    const { width } = this;
    const height = Math.round(Math.min(280, Math.max(180, width * 0.5)));
    const plotWidth = Math.max(1, width - MARGIN.left - MARGIN.right);
    const plotHeight = height - MARGIN.top - MARGIN.bottom;
    const toX = (x: number): number =>
      MARGIN.left + ((x - xExtent[0]) / (xExtent[1] - xExtent[0])) * plotWidth;
    const toY = (y: number): number =>
      MARGIN.top +
      (1 - (y - yExtent[0]) / (yExtent[1] - yExtent[0])) * plotHeight;
    const path = (points: PlotSeries['points']): string => {
      let pen = 'M';
      let drawn = '';
      for (const [x, y] of points) {
        if (y === null) {
          pen = 'M';
          continue;
        }
        drawn += `${pen}${toX(x).toFixed(1)} ${toY(y).toFixed(1)}`;
        pen = 'L';
      }
      return drawn;
    };
    const { pointedX } = this;
    const color = (index: number): string =>
      `var(--wa-color-chart-${index + 1})`;
    const named = series.map(({ label }) => label).filter(Boolean);

    return html`<div class="legend">
        ${series.map(({ label, points }, index) => {
          const height =
            pointedX === null ? null : nearest(points, pointedX)?.[1];
          const isDots = index >= lines.length;
          // prettier-ignore
          return html`<span><span class="key ${isDots ? 'is-dots' : ''}" style=${isDots ? `background:${color(index)}` : `border-color:${color(index)}`}></span>${label} <span class="value">${height == null ? nothing : formatNumber(height)}</span></span>`;
        })}
      </div>
      ${yLabel ? html`<div>${yLabel}</div>` : nothing}
      <svg
        width=${width}
        height=${height}
        role="img"
        aria-label=${`Plot of ${named.join(', ') || (yLabel ?? 'one series')}${xLabel ? ` against ${xLabel}` : ''}`}
        @pointermove=${(event: PointerEvent) => {
          const fraction = (event.offsetX - MARGIN.left) / plotWidth;
          this.pointedX =
            fraction < 0 || fraction > 1
              ? null
              : xExtent[0] + fraction * (xExtent[1] - xExtent[0]);
        }}
        @pointerleave=${() => {
          this.pointedX = null;
        }}
      >
        <clipPath id="area">
          <rect
            x=${MARGIN.left}
            y=${MARGIN.top - 4}
            width=${plotWidth}
            height=${plotHeight + 8}
          ></rect>
        </clipPath>
        ${ticks(yExtent, plotHeight / TICK_SPACING.y).map(
          (
            y,
          ) => svg`<line class="grid" x1=${MARGIN.left} x2=${width - MARGIN.right} y1=${toY(y)} y2=${toY(y)}></line>
            <text x=${MARGIN.left - 6} y=${toY(y)} text-anchor="end" dominant-baseline="middle">${formatNumber(y)}</text>`,
        )}
        ${ticks(xExtent, plotWidth / TICK_SPACING.x).map(
          (x) =>
            svg`<text x=${toX(x)} y=${height - 6} text-anchor="middle">${formatNumber(x)}</text>`,
        )}
        <g clip-path="url(#area)">
          ${lines.map(
            ({ points }, index) =>
              svg`<path class="line" d=${path(points)} style=${`stroke:${color(index)}`}></path>`,
          )}
          ${dots.map(({ points }, index) =>
            points.map(([x, y]) =>
              y === null
                ? nothing
                : svg`<circle class="dot" cx=${toX(x)} cy=${toY(y)} r="5" style=${`fill:${color(lines.length + index)}`}></circle>`,
            ),
          )}
        </g>
        ${
          pointedX === null
            ? nothing
            : svg`<line class="cursor" x1=${toX(pointedX)} x2=${toX(pointedX)} y1=${MARGIN.top} y2=${MARGIN.top + plotHeight}></line>
                <text x=${toX(pointedX) + 6} y=${MARGIN.top + plotHeight - 6}>${formatNumber(pointedX)}</text>`
        }
      </svg>
      ${xLabel ? html`<div class="x-label">${xLabel}</div>` : nothing}`;
  }
}
