import type { ReactiveController, ReactiveElement } from 'lit';

/**
 * Reading `now` while rendering schedules the next tick. A host that
 * stops rendering its clocks stops ticking too.
 *
 * ```typescript
 * private readonly ticker = new TickerController(this, 1000);
 *
 * render() {
 *   const elapsed = formatCompactDuration(this.ticker.now - this.startTime);
 *   ...
 * }
 * ```
 */
export class TickerController implements ReactiveController {
  private _now = Date.now();
  private _timer: ReturnType<typeof setTimeout> | undefined;

  private readonly host: ReactiveElement;
  private readonly intervalMs: number;
  constructor(host: ReactiveElement, intervalMs: number) {
    this.host = host;
    this.intervalMs = intervalMs;
    host.addController(this);
  }

  /** Timestamp (ms) as of the last tick or `refresh()` call. */
  get now(): number {
    if (this._timer === undefined && this.host.isConnected) {
      this._now = Date.now();
      this._timer = setTimeout(() => {
        this._timer = undefined;
        this.host.requestUpdate();
      }, this.intervalMs);
    }
    return this._now;
  }

  hostConnected(): void {
    this.refresh();
  }

  hostDisconnected(): void {
    if (this._timer !== undefined) clearTimeout(this._timer);
    this._timer = undefined;
  }

  /** Re-sync `now` immediately, outside the regular interval. */
  refresh(): void {
    this._now = Date.now();
    this.host.requestUpdate();
  }
}
