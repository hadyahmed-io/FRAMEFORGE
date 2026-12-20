import { createId } from '@shared/utils';

export interface HistoryCommand {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly affectedIds: readonly string[];
  /** Optional coalesce key so continuous slider/drag edits merge into one undo entry */
  readonly coalesceKey?: string;
  execute(): void;
  undo(): void;
  redo(): void;
}

class CompoundTransactionCommand implements HistoryCommand {
  readonly id: string;
  readonly label: string;
  readonly timestamp: number;
  readonly affectedIds: readonly string[];
  private readonly commands: HistoryCommand[];

  constructor(label: string, commands: HistoryCommand[]) {
    this.id = createId('txn');
    this.label = label;
    this.timestamp = Date.now();
    this.commands = commands;
    const ids = new Set<string>();
    for (const cmd of commands) {
      for (const id of cmd.affectedIds) ids.add(id);
    }
    this.affectedIds = Array.from(ids);
  }

  execute(): void {
    for (const cmd of this.commands) {
      cmd.execute();
    }
  }

  undo(): void {
    for (let i = this.commands.length - 1; i >= 0; i--) {
      this.commands[i]!.undo();
    }
  }

  redo(): void {
    for (const cmd of this.commands) {
      cmd.redo();
    }
  }
}

export interface HistorySnapshot {
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly undoLabel: string | null;
  readonly redoLabel: string | null;
  readonly undoCount: number;
  readonly redoCount: number;
}

export type HistoryListener = (snapshot: HistorySnapshot) => void;

/**
 * Command-based Undo/Redo History Engine supporting:
 * - Atomic execute / undo / redo
 * - Nested/grouped transactions (beginTransaction / commitTransaction / abortTransaction)
 * - Bounded memory stack (default max 150 operations)
 * - Continuous-edit coalescing within a short time window
 */
export class HistoryEngine {
  private undoStack: HistoryCommand[] = [];
  private redoStack: HistoryCommand[] = [];
  private transactionDepth = 0;
  private activeTransactionLabel = '';
  private activeTransactionCommands: HistoryCommand[] = [];
  private readonly maxDepth: number;
  private readonly coalesceWindowMs: number;
  private readonly listeners = new Set<HistoryListener>();

  constructor(options?: { maxDepth?: number; coalesceWindowMs?: number }) {
    this.maxDepth = options?.maxDepth ?? 150;
    this.coalesceWindowMs = options?.coalesceWindowMs ?? 600;
  }

  execute(command: HistoryCommand): void {
    command.execute();
    this.recordExecuted(command);
  }

  /**
   * Records a command whose execute() has already been applied.
   */
  recordExecuted(command: HistoryCommand): void {
    if (this.transactionDepth > 0) {
      this.activeTransactionCommands.push(command);
      return;
    }

    // Coalesce rapid updates with identical coalesceKey (e.g., slider drags)
    const prev = this.undoStack[this.undoStack.length - 1];
    if (
      prev &&
      command.coalesceKey &&
      prev.coalesceKey === command.coalesceKey &&
      command.timestamp - prev.timestamp <= this.coalesceWindowMs
    ) {
      const merged: HistoryCommand = {
        id: prev.id,
        label: command.label,
        timestamp: command.timestamp,
        affectedIds: Array.from(new Set([...prev.affectedIds, ...command.affectedIds])),
        coalesceKey: command.coalesceKey,
        execute: () => command.execute(),
        undo: () => prev.undo(),
        redo: () => command.redo(),
      };
      this.undoStack[this.undoStack.length - 1] = merged;
      this.redoStack = [];
      this.emit();
      return;
    }

    this.undoStack.push(command);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.emit();
  }

  beginTransaction(label: string): void {
    if (this.transactionDepth === 0) {
      this.activeTransactionLabel = label;
      this.activeTransactionCommands = [];
    }
    this.transactionDepth += 1;
  }

  commitTransaction(): void {
    if (this.transactionDepth === 0) return;
    this.transactionDepth -= 1;
    if (this.transactionDepth > 0) return;

    const cmds = this.activeTransactionCommands;
    const label = this.activeTransactionLabel;
    this.activeTransactionCommands = [];
    this.activeTransactionLabel = '';

    if (cmds.length === 0) return;
    if (cmds.length === 1) {
      this.recordExecuted(cmds[0]!);
      return;
    }
    this.recordExecuted(new CompoundTransactionCommand(label, cmds));
  }

  abortTransaction(): void {
    if (this.transactionDepth === 0) return;
    for (let i = this.activeTransactionCommands.length - 1; i >= 0; i--) {
      this.activeTransactionCommands[i]!.undo();
    }
    this.activeTransactionCommands = [];
    this.activeTransactionLabel = '';
    this.transactionDepth = 0;
    this.emit();
  }

  runTransaction(label: string, fn: () => void): void {
    this.beginTransaction(label);
    try {
      fn();
      this.commitTransaction();
    } catch (err) {
      this.abortTransaction();
      throw err;
    }
  }

  undo(): boolean {
    if (this.transactionDepth > 0) {
      this.abortTransaction();
    }
    const cmd = this.undoStack.pop();
    if (!cmd) return false;
    cmd.undo();
    this.redoStack.push(cmd);
    this.emit();
    return true;
  }

  redo(): boolean {
    if (this.transactionDepth > 0) return false;
    const cmd = this.redoStack.pop();
    if (!cmd) return false;
    cmd.redo();
    this.undoStack.push(cmd);
    this.emit();
    return true;
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.transactionDepth = 0;
    this.activeTransactionCommands = [];
    this.activeTransactionLabel = '';
    this.emit();
  }

  getSnapshot(): HistorySnapshot {
    const topUndo = this.undoStack[this.undoStack.length - 1];
    const topRedo = this.redoStack[this.redoStack.length - 1];
    return {
      canUndo: this.undoStack.length > 0,
      canRedo: this.redoStack.length > 0,
      undoLabel: topUndo?.label ?? null,
      redoLabel: topRedo?.label ?? null,
      undoCount: this.undoStack.length,
      redoCount: this.redoStack.length,
    };
  }

  subscribe(listener: HistoryListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

export function createPatchCommand<T>(params: {
  label: string;
  affectedIds: readonly string[];
  coalesceKey?: string;
  before: T;
  after: T;
  apply: (value: T) => void;
}): HistoryCommand {
  return {
    id: createId('cmd'),
    label: params.label,
    timestamp: Date.now(),
    affectedIds: params.affectedIds,
    coalesceKey: params.coalesceKey,
    execute: () => params.apply(params.after),
    undo: () => params.apply(params.before),
    redo: () => params.apply(params.after),
  };
}
