import type { PlacedItem, Vec3 } from '../types/packing';

export interface DragHistoryState {
  current: PlacedItem[];
  history: PlacedItem[][];
  historyIndex: number;
  dragStartSnapshot: PlacedItem[] | null;
}

/**
 * Applies a live drag move synchronously against the authoritative placement snapshot
 * so React state batching can never leave the ref stale at drag end.
 */
export function applyDragMove(
  state: DragHistoryState,
  instanceId: string,
  newPos: Vec3,
  newPocketId: string
): DragHistoryState {
  const dragStartSnapshot = state.dragStartSnapshot ?? state.current;
  const next = state.current.map((p) =>
    p.instanceId === instanceId ? { ...p, position: newPos, pocketId: newPocketId } : p
  );
  return {
    ...state,
    current: next,
    dragStartSnapshot,
  };
}

/**
 * Commits a placement snapshot into the bounded undo/redo stack synchronously.
 */
export function commitHistorySnapshot(
  state: DragHistoryState,
  next: PlacedItem[],
  maxHistory = 30
): DragHistoryState {
  const sliced = state.history.slice(0, state.historyIndex + 1);
  const updated = [...sliced, next];
  if (updated.length > maxHistory) updated.shift();
  return {
    current: next,
    history: updated,
    historyIndex: updated.length - 1,
    dragStartSnapshot: null,
  };
}

/**
 * Finalizes an active drag transaction using the latest synchronous placements snapshot,
 * ensuring the final pointer position always survives batched UI renders.
 */
export function finishDragTransaction(
  state: DragHistoryState,
  maxHistory = 30
): { state: DragHistoryState; committed: boolean } {
  if (!state.dragStartSnapshot) {
    return { state, committed: false };
  }
  if (state.current === state.dragStartSnapshot) {
    return { state: { ...state, dragStartSnapshot: null }, committed: false };
  }
  return {
    state: commitHistorySnapshot(state, state.current, maxHistory),
    committed: true,
  };
}
