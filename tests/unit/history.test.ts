import { describe, expect, it } from 'vitest';
import { createPatchCommand, HistoryEngine } from '@core/history';

describe('History Engine (Command Pattern & Grouped Transactions)', () => {
  it('executes, undoes, and redoes commands consistently', () => {
    const history = new HistoryEngine();
    let value = 0;

    history.execute(
      createPatchCommand({
        label: 'Set to 10',
        affectedIds: ['c1'],
        before: 0,
        after: 10,
        apply: (v) => {
          value = v;
        },
      })
    );
    expect(value).toBe(10);
    expect(history.getSnapshot().canUndo).toBe(true);
    expect(history.getSnapshot().undoLabel).toBe('Set to 10');

    history.undo();
    expect(value).toBe(0);
    expect(history.getSnapshot().canRedo).toBe(true);

    history.redo();
    expect(value).toBe(10);
  });

  it('groups nested transactions into a single atomic undo/redo entry', () => {
    const history = new HistoryEngine();
    const state = { x: 0, y: 0 };

    history.runTransaction('Move 2D', () => {
      history.execute(
        createPatchCommand({
          label: 'Move X',
          affectedIds: ['c1'],
          before: 0,
          after: 100,
          apply: (v) => {
            state.x = v;
          },
        })
      );
      history.execute(
        createPatchCommand({
          label: 'Move Y',
          affectedIds: ['c1'],
          before: 0,
          after: 250,
          apply: (v) => {
            state.y = v;
          },
        })
      );
    });

    expect(state).toEqual({ x: 100, y: 250 });
    expect(history.getSnapshot().undoCount).toBe(1);
    expect(history.getSnapshot().undoLabel).toBe('Move 2D');

    history.undo();
    expect(state).toEqual({ x: 0, y: 0 });
    history.redo();
    expect(state).toEqual({ x: 100, y: 250 });
  });

  it('rolls back changes if a transaction aborts', () => {
    const history = new HistoryEngine();
    let x = 1;
    expect(() => {
      history.runTransaction('Failing Op', () => {
        history.execute(
          createPatchCommand({
            label: 'Step 1',
            affectedIds: ['c1'],
            before: 1,
            after: 99,
            apply: (v) => {
              x = v;
            },
          })
        );
        throw new Error('Boom');
      });
    }).toThrow('Boom');

    expect(x).toBe(1);
    expect(history.getSnapshot().undoCount).toBe(0);
  });

  it('coalesces rapid slider adjustments sharing a coalesceKey', () => {
    const history = new HistoryEngine({ coalesceWindowMs: 1000 });
    let opacity = 1.0;

    for (const next of [0.9, 0.8, 0.7, 0.5]) {
      const prev = opacity;
      history.execute(
        createPatchCommand({
          label: 'Adjust Opacity',
          affectedIds: ['c1'],
          coalesceKey: 'opacity_c1',
          before: prev,
          after: next,
          apply: (v) => {
            opacity = v;
          },
        })
      );
    }

    expect(opacity).toBe(0.5);
    expect(history.getSnapshot().undoCount).toBe(1);
    history.undo();
    expect(opacity).toBe(1.0);
  });
});
