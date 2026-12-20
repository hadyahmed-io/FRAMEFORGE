import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { EditorWorkspace } from '@features/editor/EditorWorkspace';
import { ProjectHub } from '@features/project-hub/ProjectHub';
import { useEditorStore } from '@stores/useEditorStore';

function ToastStack() {
  const toasts = useEditorStore((s) => s.toasts);
  const dismissToast = useEditorStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-9 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => {
        const tone =
          t.level === 'error'
            ? 'bg-[#3b1518] border-[#dc2626] text-[#fecaca]'
            : t.level === 'warning'
              ? 'bg-[#38270a] border-[#d97706] text-[#fde68a]'
              : t.level === 'success'
                ? 'bg-[#0f291c] border-[#16a34a] text-[#bbf7d0]'
                : 'bg-[#151c29] border-[#334155] text-[#e2e8f0]';
        return (
          <div
            key={t.id}
            onClick={() => dismissToast(t.id)}
            className={`pointer-events-auto px-3 py-2 rounded-[4px] border text-[12px] shadow-xl cursor-pointer ${tone}`}
          >
            {t.message}
          </div>
        );
      })}
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<ProjectHub />} />
        <Route path="/editor/:projectId" element={<EditorWorkspace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <ToastStack />
    </BrowserRouter>
  );
}

export default App;
