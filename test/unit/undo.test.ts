import { describe, expect, it } from 'vitest';
import { UndoStack } from '../../src/core/undo';

describe('UndoStack', () => {
  it('walks back and forward through pushed states', () => {
    const stack = new UndoStack<number>();
    stack.push(1);
    stack.push(2);

    expect(stack.canUndo).toBe(true);
    expect(stack.canRedo).toBe(false);
    expect(stack.undoDepth).toBe(2);

    expect(stack.undo(3)).toBe(2);
    expect(stack.undo(2)).toBe(1);
    expect(stack.undo(1)).toBeUndefined();
    expect(stack.redoDepth).toBe(2);

    expect(stack.redo(1)).toBe(2);
    expect(stack.redo(2)).toBe(3);
    expect(stack.redo(3)).toBeUndefined();
  });

  it('clears the redo history on a new push', () => {
    const stack = new UndoStack<number>();
    stack.push(1);
    expect(stack.undo(2)).toBe(1);
    expect(stack.canRedo).toBe(true);

    stack.push(3);
    expect(stack.canRedo).toBe(false);
    expect(stack.undoDepth).toBe(1);
  });

  it('enforces the configured depth limit', () => {
    const stack = new UndoStack<number>(3);
    stack.push(1);
    stack.push(2);
    stack.push(3);
    stack.push(4);

    expect(stack.undoDepth).toBe(3);
    expect(stack.undo(5)).toBe(4);
    expect(stack.undo(4)).toBe(3);
    expect(stack.undo(3)).toBe(2);
    expect(stack.undo(2)).toBeUndefined();
  });

  it('defaults to the shared maximum depth', () => {
    const stack = new UndoStack<number>();
    for (let i = 0; i < 105; i += 1) {
      stack.push(i);
    }
    expect(stack.undoDepth).toBe(100);
  });

  it('records only changed states with pushIfChanged', () => {
    const stack = new UndoStack<number[]>();
    const equals = (a: number[], b: number[]) =>
      a.length === b.length && a.every((value, index) => value === b[index]);

    expect(stack.pushIfChanged([1], [1], equals)).toBe(false);
    expect(stack.undoDepth).toBe(0);

    expect(stack.pushIfChanged([1], [1, 2], equals)).toBe(true);
    expect(stack.undoDepth).toBe(1);
  });

  it('clears both stacks', () => {
    const stack = new UndoStack<number>();
    stack.push(1);
    stack.undo(2);
    stack.clear();

    expect(stack.canUndo).toBe(false);
    expect(stack.canRedo).toBe(false);
    expect(stack.undoDepth).toBe(0);
    expect(stack.redoDepth).toBe(0);
  });

  it('returns undefined when empty', () => {
    const stack = new UndoStack<number>();
    expect(stack.undo(1)).toBeUndefined();
    expect(stack.redo(1)).toBeUndefined();
  });

  it('rejects invalid depths', () => {
    expect(() => new UndoStack<number>(0)).toThrow(RangeError);
    expect(() => new UndoStack<number>(-1)).toThrow(RangeError);
    expect(() => new UndoStack<number>(1.5)).toThrow(RangeError);
  });
});
