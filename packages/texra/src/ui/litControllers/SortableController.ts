// Third-party imports
import Sortable from 'sortablejs';
import type { ReactiveController, ReactiveControllerHost } from 'lit';

interface SortableReorderResult {
  /** Reordered items array */
  items: string[];
}

/**
 * Callback invoked when items are reordered via drag-and-drop.
 * @param result - Contains the reordered items array
 */
type SortableReorderCallback = (result: SortableReorderResult) => void;

/**
 * Lit reactive controller for managing Sortable.js on a file list element.
 *
 * Usage:
 * ```typescript
 * // In host component
 * private sortableController = new SortableController(
 *   this,
 *   () => this.fileListElement,
 *   () => this.files,
 *   (result) => this.dispatchEvent(
 *     SessionUiEvents.surface({
 *       kind: 'launch',
 *       patch: { [this.listId]: result.items },
 *     })
 *   ),
 * );
 * ```
 */
export class SortableController implements ReactiveController {
  private sortable: Sortable | null = null;
  /** The element `sortable` is bound to. */
  private bound: HTMLElement | undefined;

  private readonly host: ReactiveControllerHost;
  private readonly getElement: () => HTMLElement | undefined;
  private readonly getItems: () => readonly string[];
  private readonly onReorder: SortableReorderCallback;
  /** @param getElement - The element whose child elements are the rows. */
  constructor(
    host: ReactiveControllerHost,
    getElement: () => HTMLElement | undefined,
    getItems: () => readonly string[],
    onReorder: SortableReorderCallback,
  ) {
    this.host = host;
    this.getElement = getElement;
    this.getItems = getItems;
    this.onReorder = onReorder;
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
    // and renders the new order from the items `onReorder` is given.
    let nextSibling: Node | null = null;
    this.sortable = new Sortable(element, {
      animation: 150,
      onStart: ({ item }) => {
        nextSibling = item.nextSibling;
      },
      onEnd: ({ item, from, oldIndex, newIndex }) => {
        from.insertBefore(item, nextSibling);
        this.handleSortEnd(oldIndex, newIndex);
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

  private handleSortEnd(
    oldIndex: number | undefined,
    newIndex: number | undefined,
  ): void {
    if (
      oldIndex === undefined ||
      newIndex === undefined ||
      oldIndex === newIndex
    ) {
      return;
    }

    const items = this.getItems();
    this.onReorder({
      items: items
        .toSpliced(oldIndex, 1)
        .toSpliced(newIndex, 0, ...items.slice(oldIndex, oldIndex + 1)),
    });
  }
}
