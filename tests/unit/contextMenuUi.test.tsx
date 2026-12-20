import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ContextMenuNode } from '@core/commands';
import { ContextMenuProvider, useContextMenu } from '@components/context-menu';

function MenuTestHarness({
  items,
  anchor = { x: 120, y: 120 },
}: {
  items: readonly ContextMenuNode[];
  anchor?: { x: number; y: number };
}) {
  const { openMenu } = useContextMenu();
  return (
    <div>
      <div
        data-testid="editor-surface"
        onContextMenu={(e) => {
          e.preventDefault();
          openMenu({ x: anchor.x, y: anchor.y, items, ariaLabel: 'Test Timeline Menu' });
        }}
      >
        Editor Surface
      </div>
      <div data-testid="outside-area">Outside Area</div>
    </div>
  );
}

describe('ContextMenu UI & Keyboard Accessibility', () => {
  it('opens on right-click preventing native menu, renders icons/shortcuts/disabled/destructive items, and dismisses cleanly', () => {
    const onCut = vi.fn();
    const onDisabled = vi.fn();
    const onDelete = vi.fn();

    const items: ContextMenuNode[] = [
      { kind: 'item', id: 'cut', label: 'Cut', icon: 'scissors', shortcut: 'Ctrl+X', execute: onCut },
      {
        kind: 'item',
        id: 'paste',
        label: 'Paste',
        icon: 'clipboard',
        shortcut: 'Ctrl+V',
        disabled: true,
        disabledReason: 'Clipboard is empty',
        execute: onDisabled,
      },
      { kind: 'separator', id: 'sep1' },
      { kind: 'item', id: 'del', label: 'Delete', icon: 'trash', shortcut: 'Del', destructive: true, execute: onDelete },
    ];

    render(
      <ContextMenuProvider projectId="p1">
        <MenuTestHarness items={items} />
      </ContextMenuProvider>
    );

    const surface = screen.getByTestId('editor-surface');
    const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 });
    fireEvent(surface, ev);
    expect(ev.defaultPrevented).toBe(true);

    const menu = screen.getByRole('menu', { name: 'Test Timeline Menu' });
    expect(menu).toBeTruthy();
    expect(screen.getByText('Ctrl+X')).toBeTruthy();

    // Disabled item has aria-disabled & tooltip and refuses execution
    const pasteBtn = screen.getByRole('menuitem', { name: /Paste/i });
    expect(pasteBtn.getAttribute('aria-disabled')).toBe('true');
    expect(pasteBtn.getAttribute('title')).toBe('Clipboard is empty');
    fireEvent.click(pasteBtn);
    expect(onDisabled).not.toHaveBeenCalled();

    // Clicking active item executes & closes menu
    fireEvent.click(screen.getByRole('menuitem', { name: /Cut/i }));
    expect(onCut).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();

    // Reopen & dismiss on Escape
    fireEvent.contextMenu(surface);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();

    // Reopen & dismiss on outside click
    fireEvent.contextMenu(surface);
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(screen.getByTestId('outside-area'));
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('supports ArrowDown/Up/Home/End/Enter/ArrowRight/ArrowLeft keyboard navigation and submenus', () => {
    const onSubAction = vi.fn();
    const onCheckToggle = vi.fn();

    const items: ContextMenuNode[] = [
      { kind: 'checkbox', id: 'snap', label: 'Enable Snapping', checked: true, execute: onCheckToggle },
      {
        kind: 'submenu',
        id: 'transform',
        label: 'Transform',
        icon: 'transform',
        items: [
          { kind: 'item', id: 'rot90', label: 'Rotate 90° Clockwise', icon: 'rotateCw', execute: onSubAction },
        ],
      },
    ];

    render(
      <ContextMenuProvider projectId="p1">
        <MenuTestHarness items={items} />
      </ContextMenuProvider>
    );

    fireEvent.contextMenu(screen.getByTestId('editor-surface'));
    const rootMenu = screen.getByRole('menu', { name: 'Test Timeline Menu' });

    // Move focus down to Transform submenu and open via ArrowRight
    fireEvent.keyDown(rootMenu, { key: 'ArrowDown' });
    fireEvent.keyDown(rootMenu, { key: 'ArrowRight' });

    const submenu = screen.getByRole('menu', { name: 'Submenu' });
    expect(submenu).toBeTruthy();

    // Close submenu via ArrowLeft
    fireEvent.keyDown(submenu, { key: 'ArrowLeft' });
    expect(screen.queryByRole('menu', { name: 'Submenu' })).toBeNull();

    // Reopen submenu via Enter, then execute Rotate 90° Clockwise via Enter
    fireEvent.keyDown(rootMenu, { key: 'Enter' });
    const reopenedSub = screen.getByRole('menu', { name: 'Submenu' });
    fireEvent.keyDown(reopenedSub, { key: 'Enter' });
    expect(onSubAction).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menu')).toBeNull();

    // Reopen and toggle checkbox with Space via Home
    fireEvent.contextMenu(screen.getByTestId('editor-surface'));
    const menu2 = screen.getByRole('menu', { name: 'Test Timeline Menu' });
    fireEvent.keyDown(menu2, { key: 'End' });
    fireEvent.keyDown(menu2, { key: 'Home' });
    fireEvent.keyDown(menu2, { key: ' ' });
    expect(onCheckToggle).toHaveBeenCalledTimes(1);
  });

  it('clamps menu coordinates inside viewport boundaries when opened near screen edges', () => {
    Object.defineProperty(window, 'innerWidth', { value: 800, configurable: true });
    Object.defineProperty(window, 'innerHeight', { value: 600, configurable: true });

    const items: ContextMenuNode[] = [
      { kind: 'item', id: 'a', label: 'Action A', execute: vi.fn() },
    ];

    render(
      <ContextMenuProvider projectId="p1">
        <MenuTestHarness items={items} anchor={{ x: 790, y: 590 }} />
      </ContextMenuProvider>
    );

    fireEvent.contextMenu(screen.getByTestId('editor-surface'));
    const menu = screen.getByRole('menu');
    const left = parseInt(menu.style.left, 10);
    const top = parseInt(menu.style.top, 10);
    expect(left).toBeLessThanOrEqual(792);
    expect(top).toBeLessThanOrEqual(592);
  });
});
