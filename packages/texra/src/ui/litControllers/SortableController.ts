// Third-party imports
import Sortable from 'sortablejs';
import type { ReactiveController, ReactiveControllerHost } from 'lit';

/** Called when a row is dropped at another position in the list. */
type SortableMoveCallback = (from: number, to: number) => void;

/**
 * Lit reactive controller for managing Sortable.js on a file list element.
 *
 * Usage:
 * ```typescript
 * // In host component
 * private sortableController = new SortableController(
 *   this,
 *   () => this.fileListElement,
 *   (from, to) => this.moveFile(from, to),
 * );
 * ```
 */
export class SortableController implements ReactiveController {
  private sortable: Sortable | null = null;
  /** The element `sortable` is bound to. */
  private bound: HTMLElement | undefined;

  private readonly host: ReactiveControllerHost;
  private readonly getElement: () => HTMLElement | undefined;
  private readonly onMove: SortableMoveCallback;
  /** @param getElement - The element whose child elements are the rows. */
  constructor(
    host: ReactiveControllerHost,
    getElement: () => HTMLElement | undefined,
    onMove: SortableMoveCallback,
  ) {
    this.host = host;
    this.getElement = getElement;
    this.onMove = onMove;
    this.host.addController(this);
  }

  hostUpdated(): void {
    // The list element is rendered only while there are rows, so it is a
    // new element each time the list fills again.
    const element = this.getElement();
    if (element === this.bound) return;
    this.destroy();
    if (!element) return;
    this.bound = element;
    // Where the dragged row was, to put it back: the host renders the rows,
    // and renders the new order once `onMove` has applied the move.
    let nextSibling: Node | null = null;
    this.sortable = new Sortable(element, {
      animation: 150,
      onStart: ({ item }) => {
        nextSibling = item.nextSibling;
      },
      onEnd: ({ item, from, oldIndex, newIndex }) => {
        from.insertBefore(item, nextSibling);
        if (
          oldIndex !== undefined &&
          newIndex !== undefined &&
          oldIndex !== newIndex
        )
          this.onMove(oldIndex, newIndex);
      },
    });
  }

  hostDisconnected(): void {
    this.destroy();
  }

  private destroy(): void {
    this.sortable?.destroy();
    this.sortable = null;
    this.bound = undefined;
  }
}
