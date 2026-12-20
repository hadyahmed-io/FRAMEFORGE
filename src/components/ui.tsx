import React from 'react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'xs' | 'sm' | 'md';
  active?: boolean;
}

export function Button({
  variant = 'secondary',
  size = 'sm',
  active = false,
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const base =
    'inline-flex items-center justify-center gap-1.5 font-medium transition-colors rounded-[4px] border select-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed';

  const sizes: Record<NonNullable<ButtonProps['size']>, string> = {
    xs: 'h-6 px-2 text-[11px]',
    sm: 'h-7 px-2.5 text-[12px]',
    md: 'h-8 px-3.5 text-[13px]',
  };

  const variants: Record<NonNullable<ButtonProps['variant']>, string> = {
    primary:
      'bg-[#2563eb] hover:bg-[#1d4ed8] text-white border-[#3b82f6]/60',
    secondary: active
      ? 'bg-[#1e3a5f] text-[#dbeafe] border-[#3b82f6]'
      : 'bg-[#171c25] hover:bg-[#1f2633] text-[#d6dde8] border-[#293242]',
    ghost: active
      ? 'bg-[#1e293b] text-[#93c5fd] border-[#334155]'
      : 'bg-transparent hover:bg-[#1a202c] text-[#9aa6b8] hover:text-[#e6ebf2] border-transparent',
    danger:
      'bg-[#7f1d1d]/50 hover:bg-[#991b1b]/70 text-[#fecaca] border-[#dc2626]/50',
  };

  return (
    <button
      type="button"
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

interface ModalProps {
  title: string;
  subtitle?: string;
  onClose: () => void;
  widthClass?: string;
  children: React.ReactNode;
}

export function Modal({
  title,
  subtitle,
  onClose,
  widthClass = 'max-w-2xl',
  children,
}: ModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full ${widthClass} bg-[#11151d] border border-[#2a3342] rounded-[6px] shadow-2xl flex flex-col max-h-[88vh]`}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-[#232a36]">
          <div>
            <h2 className="text-[14px] font-semibold text-[#edf1f7] tracking-tight">{title}</h2>
            {subtitle && <p className="text-[11px] text-[#7c899e] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="h-7 w-7 flex items-center justify-center rounded-[4px] text-[#8d99ad] hover:bg-[#1e2532] hover:text-white cursor-pointer"
          >
            ✕
          </button>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

interface ScrubberFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (val: number) => void;
  keyframed?: boolean;
  onToggleKeyframe?: () => void;
}

export function ScrubberField({
  label,
  value,
  min,
  max,
  step = 0.01,
  unit = '',
  onChange,
  keyframed,
  onToggleKeyframe,
}: ScrubberFieldProps) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-[#97a3b6] truncate">{label}</span>
        <div className="flex items-center gap-1.5">
          <input
            type="number"
            aria-label={label}
            value={Number(value.toFixed(step >= 1 ? 0 : 2))}
            min={min}
            max={max}
            step={step}
            onChange={(e) => {
              const n = parseFloat(e.target.value);
              if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
            }}
            className="w-16 h-6 px-1.5 text-right text-[11px] font-mono-tech bg-[#0b0e14] border border-[#252d3b] rounded-[3px] text-[#e6ebf2]"
          />
          {unit && <span className="text-[10px] text-[#647084] font-mono-tech w-5">{unit}</span>}
          {onToggleKeyframe && (
            <button
              type="button"
              onClick={onToggleKeyframe}
              title={keyframed ? 'Update / toggle keyframe at playhead' : 'Add keyframe at playhead'}
              aria-label={`Keyframe ${label}`}
              className={`h-5 w-5 flex items-center justify-center rounded-[3px] text-[10px] border cursor-pointer ${
                keyframed
                  ? 'bg-[#f59e0b]/20 text-[#fbbf24] border-[#f59e0b]/70'
                  : 'bg-[#141923] text-[#647084] border-[#252d3b] hover:text-[#cbd5e1]'
              }`}
            >
              ◆
            </button>
          )}
        </div>
      </div>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="ff-slider w-full"
      />
    </div>
  );
}

export function ResizeHandle({
  orientation,
  onDragDelta,
}: {
  orientation: 'vertical' | 'horizontal';
  onDragDelta: (deltaPx: number) => void;
}) {
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    let last = orientation === 'vertical' ? e.clientX : e.clientY;

    const onMove = (ev: PointerEvent) => {
      const cur = orientation === 'vertical' ? ev.clientX : ev.clientY;
      const delta = cur - last;
      last = cur;
      if (delta !== 0) onDragDelta(delta);
    };
    const onUp = () => {
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      onPointerDown={handlePointerDown}
      className={
        orientation === 'vertical'
          ? 'w-[5px] shrink-0 cursor-col-resize bg-[#0b0e14] hover:bg-[#3b82f6]/50 transition-colors flex items-center justify-center'
          : 'h-[5px] shrink-0 cursor-row-resize bg-[#0b0e14] hover:bg-[#3b82f6]/50 transition-colors flex items-center justify-center'
      }
    >
      <div
        className={
          orientation === 'vertical'
            ? 'w-[1px] h-8 bg-[#283142]'
            : 'h-[1px] w-8 bg-[#283142]'
        }
      />
    </div>
  );
}
