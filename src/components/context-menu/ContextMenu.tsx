import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import type {
  ContextMenuCheckboxNode,
  ContextMenuItemNode,
  ContextMenuNode,
  ContextMenuRadioGroupNode,
  ContextMenuSubmenuNode,
} from '@core/commands';
import { renderCommandIcon } from './icons';

interface FlattenedActionEntry {
  readonly id: string;
  readonly disabled: boolean;
  readonly isSubmenu: boolean;
  readonly submenuNode?: ContextMenuSubmenuNode;
  readonly execute?: () => void;
}

interface ContextMenuProps {
  readonly items: readonly ContextMenuNode[];
  readonly anchorX: number;
  readonly anchorY: number;
  readonly parentRect?: DOMRect;
  readonly ariaLabel?: string;
  readonly onCloseAll: () => void;
  readonly onCloseSelf?: () => void;
}

const VIEWPORT_PADDING = 8;

function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

export function ContextMenu({
  items,
  anchorX,
  anchorY,
  parentRect,
  ariaLabel = 'Context Menu',
  onCloseAll,
  onCloseSelf,
}: ContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: anchorX, top: anchorY, ready: false });
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [openSubmenu, setOpenSubmenu] = useState<{
    readonly id: string;
    readonly items: readonly ContextMenuNode[];
    readonly rect: DOMRect;
  } | null>(null);

  const flatEntries = useMemo<FlattenedActionEntry[]>(() => {
    const out: FlattenedActionEntry[] = [];
    for (const node of items) {
      if (node.kind === 'separator') continue;
      if (node.kind === 'radio-group') {
        for (const opt of node.options) {
          out.push({
            id: `${node.id}:${opt.value}`,
            disabled: Boolean(opt.disabled),
            isSubmenu: false,
            execute: opt.execute,
          });
        }
      } else if (node.kind === 'submenu') {
        out.push({
          id: node.id,
          disabled: Boolean(node.disabled),
          isSubmenu: true,
          submenuNode: node,
        });
      } else {
        out.push({
          id: node.id,
          disabled: Boolean(node.disabled),
          isSubmenu: false,
          execute: node.execute,
        });
      }
    }
    return out;
  }, [items]);

  // Clamp menu within viewport boundaries dynamically
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = anchorX;
    let top = anchorY;

    if (parentRect) {
      // Submenu placement: prefer right of parent row, flip left if clipping
      left = parentRect.right - 2;
      if (left + rect.width > vw - VIEWPORT_PADDING) {
        left = Math.max(VIEWPORT_PADDING, parentRect.left - rect.width + 2);
      }
      top = parentRect.top - 4;
      if (top + rect.height > vh - VIEWPORT_PADDING) {
        top = Math.max(VIEWPORT_PADDING, vh - rect.height - VIEWPORT_PADDING);
      }
    } else {
      if (left + rect.width > vw - VIEWPORT_PADDING) {
        left = Math.max(VIEWPORT_PADDING, anchorX - rect.width);
      }
      if (top + rect.height > vh - VIEWPORT_PADDING) {
        top = Math.max(VIEWPORT_PADDING, vh - rect.height - VIEWPORT_PADDING);
      }
    }

    setPos({ left: Math.round(left), top: Math.round(top), ready: true });
  }, [anchorX, anchorY, parentRect, items]);

  // Focus menu on mount so keyboard navigation works immediately
  useEffect(() => {
    menuRef.current?.focus();
    const firstEnabled = flatEntries.find((e) => !e.disabled);
    if (firstEnabled) setFocusedId(firstEnabled.id);
  }, [flatEntries]);

  const moveFocus = (delta: 1 | -1) => {
    const enabled = flatEntries.filter((e) => !e.disabled);
    if (enabled.length === 0) return;
    const curIdx = enabled.findIndex((e) => e.id === focusedId);
    const nextIdx =
      curIdx < 0
        ? delta > 0
          ? 0
          : enabled.length - 1
        : (curIdx + delta + enabled.length) % enabled.length;
    const target = enabled[nextIdx]!;
    setFocusedId(target.id);
    if (openSubmenu && openSubmenu.id !== target.id) {
      setOpenSubmenu(null);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // If a child submenu is open, let it handle navigation except Escape
    if (openSubmenu && e.key !== 'Escape') return;

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        e.stopPropagation();
        moveFocus(1);
        break;
      case 'ArrowUp':
        e.preventDefault();
        e.stopPropagation();
        moveFocus(-1);
        break;
      case 'Home': {
        e.preventDefault();
        e.stopPropagation();
        const first = flatEntries.find((x) => !x.disabled);
        if (first) setFocusedId(first.id);
        break;
      }
      case 'End': {
        e.preventDefault();
        e.stopPropagation();
        const last = [...flatEntries].reverse().find((x) => !x.disabled);
        if (last) setFocusedId(last.id);
        break;
      }
      case 'ArrowRight': {
        const entry = flatEntries.find((x) => x.id === focusedId);
        if (entry?.isSubmenu && !entry.disabled && entry.submenuNode) {
          e.preventDefault();
          e.stopPropagation();
          const rowEl = menuRef.current?.querySelector<HTMLElement>(
            `[data-menu-item-id="${escapeAttrValue(entry.id)}"]`
          );
          if (rowEl) {
            setOpenSubmenu({
              id: entry.id,
              items: entry.submenuNode.items,
              rect: rowEl.getBoundingClientRect(),
            });
          }
        }
        break;
      }
      case 'ArrowLeft':
        if (onCloseSelf) {
          e.preventDefault();
          e.stopPropagation();
          onCloseSelf();
        }
        break;
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        onCloseAll();
        break;
      case 'Enter':
      case ' ': {
        const entry = flatEntries.find((x) => x.id === focusedId);
        if (!entry || entry.disabled) return;
        e.preventDefault();
        e.stopPropagation();
        if (entry.isSubmenu && entry.submenuNode) {
          const rowEl = menuRef.current?.querySelector<HTMLElement>(
            `[data-menu-item-id="${escapeAttrValue(entry.id)}"]`
          );
          if (rowEl) {
            setOpenSubmenu({
              id: entry.id,
              items: entry.submenuNode.items,
              rect: rowEl.getBoundingClientRect(),
            });
          }
        } else if (entry.execute) {
          onCloseAll();
          entry.execute();
        }
        break;
      }
    }
  };

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={ariaLabel}
      tabIndex={-1}
      data-testid="frameforge-context-menu"
      onKeyDown={handleKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      onMouseDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left: pos.left,
        top: pos.top,
        zIndex: parentRect ? 70 : 60,
        opacity: pos.ready ? 1 : 0,
      }}
      className="min-w-[230px] max-w-[300px] max-h-[82vh] overflow-y-auto py-1 rounded-[5px] bg-[#131720] border border-[#2b3547] shadow-[0_12px_36px_rgba(0,0,0,0.65)] text-[#dde4ef] select-none outline-none"
    >
      {items.map((node) => {
        if (node.kind === 'separator') {
          return <ContextMenuSeparator key={node.id} />;
        }
        if (node.kind === 'radio-group') {
          return (
            <ContextMenuRadioGroup
              key={node.id}
              node={node}
              focusedId={focusedId}
              onFocus={(id) => {
                setFocusedId(id);
                setOpenSubmenu(null);
              }}
              onExecute={(fn) => {
                onCloseAll();
                fn();
              }}
            />
          );
        }
        if (node.kind === 'checkbox') {
          return (
            <ContextMenuCheckboxItem
              key={node.id}
              node={node}
              focused={focusedId === node.id}
              onFocus={() => {
                setFocusedId(node.id);
                setOpenSubmenu(null);
              }}
              onExecute={() => {
                onCloseAll();
                node.execute();
              }}
            />
          );
        }
        if (node.kind === 'submenu') {
          const isOpen = openSubmenu?.id === node.id;
          return (
            <ContextMenuSubmenuRow
              key={node.id}
              node={node}
              focused={focusedId === node.id || isOpen}
              isOpen={isOpen}
              onOpen={(rect) => {
                setFocusedId(node.id);
                if (!node.disabled) {
                  setOpenSubmenu({ id: node.id, items: node.items, rect });
                }
              }}
            />
          );
        }
        return (
          <ContextMenuItemRow
            key={node.id}
            node={node}
            focused={focusedId === node.id}
            onFocus={() => {
              setFocusedId(node.id);
              setOpenSubmenu(null);
            }}
            onExecute={() => {
              onCloseAll();
              node.execute();
            }}
          />
        );
      })}

      {openSubmenu && (
        <ContextMenu
          items={openSubmenu.items}
          anchorX={openSubmenu.rect.right}
          anchorY={openSubmenu.rect.top}
          parentRect={openSubmenu.rect}
          ariaLabel="Submenu"
          onCloseAll={onCloseAll}
          onCloseSelf={() => {
            setOpenSubmenu(null);
            menuRef.current?.focus();
          }}
        />
      )}
    </div>
  );
}

export function ContextMenuSeparator() {
  return <div role="separator" className="my-1 h-[1px] bg-[#232b3a] mx-1.5" />;
}

function ContextMenuItemRow({
  node,
  focused,
  onFocus,
  onExecute,
}: {
  node: ContextMenuItemNode;
  focused: boolean;
  onFocus: () => void;
  onExecute: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-menu-item-id={node.id}
      aria-disabled={node.disabled || undefined}
      disabled={node.disabled}
      title={node.disabled ? node.disabledReason : undefined}
      onMouseEnter={onFocus}
      onClick={() => {
        if (!node.disabled) onExecute();
      }}
      className={`w-full px-2.5 h-[26px] flex items-center justify-between gap-3 text-left text-[12px] transition-colors ${
        node.disabled
          ? 'text-[#556175] cursor-not-allowed'
          : node.destructive
            ? focused
              ? 'bg-[#7f1d1d]/75 text-[#fecaca] cursor-pointer'
              : 'text-[#f87171] hover:bg-[#7f1d1d]/60 cursor-pointer'
            : focused
              ? 'bg-[#1f3250] text-white cursor-pointer'
              : 'text-[#d6dde8] hover:bg-[#1c2638] cursor-pointer'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="w-4 flex items-center justify-center shrink-0 text-[#8997ad]">
          {node.colorDot ? (
            <span
              className="w-2.5 h-2.5 rounded-full border border-white/25"
              style={{ backgroundColor: node.colorDot }}
            />
          ) : (
            renderCommandIcon(node.icon)
          )}
        </span>
        <span className="truncate">{node.label}</span>
      </span>
      {node.shortcut && (
        <span className="text-[10.5px] font-mono-tech text-[#7b899f] shrink-0">
          {node.shortcut}
        </span>
      )}
    </button>
  );
}

function ContextMenuCheckboxItem({
  node,
  focused,
  onFocus,
  onExecute,
}: {
  node: ContextMenuCheckboxNode;
  focused: boolean;
  onFocus: () => void;
  onExecute: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={node.checked}
      aria-disabled={node.disabled || undefined}
      disabled={node.disabled}
      title={node.disabled ? node.disabledReason : undefined}
      data-menu-item-id={node.id}
      onMouseEnter={onFocus}
      onClick={() => {
        if (!node.disabled) onExecute();
      }}
      className={`w-full px-2.5 h-[26px] flex items-center justify-between gap-3 text-left text-[12px] transition-colors ${
        node.disabled
          ? 'text-[#556175] cursor-not-allowed'
          : focused
            ? 'bg-[#1f3250] text-white cursor-pointer'
            : 'text-[#d6dde8] hover:bg-[#1c2638] cursor-pointer'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="w-4 flex items-center justify-center shrink-0 text-[#60a5fa]">
          {node.checked && <Check className="h-3.5 w-3.5" />}
        </span>
        <span className="truncate">{node.label}</span>
      </span>
      {node.shortcut && (
        <span className="text-[10.5px] font-mono-tech text-[#7b899f] shrink-0">
          {node.shortcut}
        </span>
      )}
    </button>
  );
}

function ContextMenuRadioGroup({
  node,
  focusedId,
  onFocus,
  onExecute,
}: {
  node: ContextMenuRadioGroupNode;
  focusedId: string | null;
  onFocus: (id: string) => void;
  onExecute: (fn: () => void) => void;
}) {
  return (
    <div role="group" aria-label={node.label}>
      {node.label && (
        <div className="px-2.5 py-1 text-[10px] font-mono-tech uppercase tracking-wider text-[#6d7b91]">
          {node.label}
        </div>
      )}
      {node.options.map((opt) => {
        const id = `${node.id}:${opt.value}`;
        const focused = focusedId === id;
        return (
          <button
            key={id}
            type="button"
            role="menuitemradio"
            aria-checked={opt.checked}
            disabled={opt.disabled}
            data-menu-item-id={id}
            onMouseEnter={() => onFocus(id)}
            onClick={() => {
              if (!opt.disabled) onExecute(opt.execute);
            }}
            className={`w-full px-2.5 h-[25px] flex items-center gap-2 text-left text-[12px] transition-colors ${
              opt.disabled
                ? 'text-[#556175] cursor-not-allowed'
                : focused
                  ? 'bg-[#1f3250] text-white cursor-pointer'
                  : 'text-[#d6dde8] hover:bg-[#1c2638] cursor-pointer'
            }`}
          >
            <span className="w-4 flex items-center justify-center shrink-0">
              {opt.checked && <span className="w-2 h-2 rounded-full bg-[#60a5fa]" />}
            </span>
            <span className="truncate">{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function ContextMenuSubmenuRow({
  node,
  focused,
  isOpen,
  onOpen,
}: {
  node: ContextMenuSubmenuNode;
  focused: boolean;
  isOpen: boolean;
  onOpen: (rect: DOMRect) => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={isOpen}
      aria-disabled={node.disabled || undefined}
      disabled={node.disabled}
      title={node.disabled ? node.disabledReason : undefined}
      data-menu-item-id={node.id}
      onMouseEnter={(e) => onOpen(e.currentTarget.getBoundingClientRect())}
      onClick={(e) => {
        if (!node.disabled) onOpen(e.currentTarget.getBoundingClientRect());
      }}
      className={`w-full px-2.5 h-[26px] flex items-center justify-between gap-2 text-left text-[12px] transition-colors ${
        node.disabled
          ? 'text-[#556175] cursor-not-allowed'
          : focused
            ? 'bg-[#1f3250] text-white cursor-pointer'
            : 'text-[#d6dde8] hover:bg-[#1c2638] cursor-pointer'
      }`}
    >
      <span className="flex items-center gap-2 min-w-0">
        <span className="w-4 flex items-center justify-center shrink-0 text-[#8997ad]">
          {renderCommandIcon(node.icon)}
        </span>
        <span className="truncate">{node.label}</span>
      </span>
      <ChevronRight className="h-3.5 w-3.5 text-[#7b899f] shrink-0" />
    </button>
  );
}
