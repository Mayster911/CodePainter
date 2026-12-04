import { MAX_UNDO_DEPTH } from '../shared/constants';

/**
 * Generic bounded undo/redo stack. Callers push the state that existed before
 * a mutation; `undo`/`redo` receive the current state so the opposite stack
 * can be populated.
 */
export class UndoStack<T> {
  private readonly undoStates: T[] = [];
  private readonly redoStates: T[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth: number = MAX_UNDO_DEPTH) {
    if (!Number.isInteger(maxDepth) || maxDepth < 1) {
      throw new RangeError('Undo depth must be a positive integer.');
    }
    this.maxDepth = maxDepth;
  }

  get canUndo(): boolean {
    return this.undoStates.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStates.length > 0;
  }

  get undoDepth(): number {
    return this.undoStates.length;
  }

  get redoDepth(): number {
    return this.redoStates.length;
  }

  /** Record the state before a change and clear the redo history. */
  push(previous: T): void {
    this.undoStates.push(previous);
    trimToDepth(this.undoStates, this.maxDepth);
    this.redoStates.length = 0;
  }

  /**
   * Record `previous` only when it differs from `current`. Returns whether a
   * history entry was created, implementing the no-op rule at the call site.
   */
  pushIfChanged(
    previous: T,
    current: T,
    equals: (a: T, b: T) => boolean,
  ): boolean {
    if (equals(previous, current)) {
      return false;
    }
    this.push(previous);
    return true;
  }

  /** Restore the previous state, pushing `current` onto the redo stack. */
  undo(current: T): T | undefined {
    if (this.undoStates.length === 0) {
      return undefined;
    }
    const previous = this.undoStates.pop() as T;
    this.redoStates.push(current);
    trimToDepth(this.redoStates, this.maxDepth);
    return previous;
  }

  /** Reapply the next state, pushing `current` onto the undo stack. */
  redo(current: T): T | undefined {
    if (this.redoStates.length === 0) {
      return undefined;
    }
    const next = this.redoStates.pop() as T;
    this.undoStates.push(current);
    trimToDepth(this.undoStates, this.maxDepth);
    return next;
  }

  clear(): void {
    this.undoStates.length = 0;
    this.redoStates.length = 0;
  }
}

function trimToDepth<T>(states: T[], maxDepth: number): void {
  if (states.length > maxDepth) {
    states.splice(0, states.length - maxDepth);
  }
}
