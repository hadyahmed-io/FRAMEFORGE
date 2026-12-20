import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ContextMenuNode } from '@core/commands';
import { ContextMenu } from './ContextMenu';

interface OpenMenuState {
  readonly x: number;
  readonly y: number;
  readonly items: readonly ContextMenuNode[];
  readonly ariaLabel?: string;
}

interface ContextMenuContextValue {
  readonly isOpen: boolean;
  openMenu: (params: OpenMenuState) => void;
  closeMenu: () => void;
}

const ContextMenuContext = createContext<ContextMenuContextValue | null>(null);

export function ContextMenuProvider({
  projectId,
  children,
}: {
  readonly projectId?: string | null;
  readonly children: React.ReactNode;
}) {
  const [menu, setMenu] = useState<OpenMenuState | null>(null);

  const openMenu = useCallback((params: OpenMenuState) => {
    setMenu(params);
  }, []);

  const closeMenu = useCallback(() => {
    setMenu(null);
  }, []);

  // Automatically close menu when switching projects
  useEffect(() => {
    setMenu(null);
  }, [projectId]);

  // Dismiss on outside click, blur, scroll, or window resize
  useEffect(() => {
    if (!menu) return;
    const onPointerDown = () => setMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null);
    };
    const onResize = () => setMenu(null);

    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', onResize);
    window.addEventListener('blur', onResize);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('blur', onResize);
    };
  }, [menu]);

  return (
    <ContextMenuContext.Provider value={{ isOpen: menu !== null, openMenu, closeMenu }}>
      {children}
      {menu &&
        typeof document !== 'undefined' &&
        createPortal(
          <ContextMenu
            items={menu.items}
            anchorX={menu.x}
            anchorY={menu.y}
            ariaLabel={menu.ariaLabel}
            onCloseAll={closeMenu}
          />,
          document.body
        )}
    </ContextMenuContext.Provider>
  );
}

export function useContextMenu(): ContextMenuContextValue {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    throw new Error('useContextMenu must be used inside ContextMenuProvider.');
  }
  return ctx;
}
