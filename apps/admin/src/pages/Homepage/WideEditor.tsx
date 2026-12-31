import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { imageUrl } from '../../lib/api';

// A large centred window for editors with a list, fields and a preview, and
// the pieces that draw a preview the way the shop draws its homepage.

export function WideEditor({ title, subtitle, toolbar, onClose, footer, children }: {
  title: string;
  subtitle?: ReactNode;
  toolbar?: ReactNode;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-[1320px] h-full max-h-[920px] bg-white rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center gap-4 px-5 py-3 border-b border-gray-100">
          <div className="min-w-0">
            <h2 className="font-semibold text-kb-charcoal text-base">{title}</h2>
            {subtitle && <p className="text-xs text-kb-muted truncate">{subtitle}</p>}
          </div>
          <div className="flex-1 flex items-center justify-end gap-4 flex-wrap">{toolbar}</div>
          <button onClick={onClose} className="p-2 rounded-md hover:bg-gray-50 text-kb-muted" aria-label="Close">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <div className="flex-1 min-h-0">{children}</div>
        <div className="flex items-center justify-end gap-3 px-5 py-3 border-t border-gray-100 bg-gray-50/60">{footer}</div>
      </div>
    </div>
  );
}

/** The three columns: list, fields, preview. Stacks on a narrow screen. */
export function ThreePane({ list, fields, preview }: { list: ReactNode; fields: ReactNode; preview: ReactNode }) {
  return (
    <div className="h-full grid grid-cols-1 lg:grid-cols-[250px_minmax(0,1fr)_minmax(0,1.15fr)] overflow-y-auto lg:overflow-hidden">
      <div className="border-b lg:border-b-0 lg:border-r border-gray-100 p-4 lg:overflow-y-auto bg-gray-50/40">{list}</div>
      <div className="border-b lg:border-b-0 lg:border-r border-gray-100 p-5 lg:overflow-y-auto">{fields}</div>
      <div className="p-5 lg:overflow-y-auto bg-[#F5F2EC]">{preview}</div>
    </div>
  );
}

export function FieldGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 pb-5 mb-5 border-b border-gray-100 last:border-b-0 last:mb-0 last:pb-0">
      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-kb-muted">{title}</h3>
      {children}
    </section>
  );
}

// ── Preview ───────────────────────────────────────────────────────────────────

export type Device = 'desktop' | 'phone';
/** The page width the preview draws at, then scales down to fit. */
export const DEVICE_WIDTH: Record<Device, number> = { desktop: 1440, phone: 390 };

export function DeviceToggle({ value, onChange }: { value: Device; onChange: (d: Device) => void }) {
  return (
    <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5 text-xs">
      {(['desktop', 'phone'] as Device[]).map((d) => (
        <button key={d} type="button" onClick={() => onChange(d)}
          className={`px-3 py-1 rounded-md ${value === d ? 'bg-kb-teal text-white' : 'text-kb-muted hover:text-kb-charcoal'}`}>
          {d === 'desktop' ? 'Computer' : 'Phone'}
        </button>
      ))}
    </div>
  );
}

/** Draws `children` at the device's real width and scales it to the space available. */
export function ScaledFrame({ device, children }: { device: Device; children: ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  const [h, setH] = useState(0);
  const width = DEVICE_WIDTH[device];
  const maxWidth = device === 'phone' ? 320 : Infinity;

  useLayoutEffect(() => {
    const measure = () => {
      const avail = Math.min(outer.current?.clientWidth ?? width, maxWidth);
      setScale(Math.min(1, avail / width));
      setH(inner.current?.offsetHeight ?? 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (outer.current) ro.observe(outer.current);
    if (inner.current) ro.observe(inner.current);
    return () => ro.disconnect();
  }, [width, maxWidth]);

  return (
    <div ref={outer} className="w-full flex justify-center">
      <div className={`overflow-hidden bg-white shadow-md ${device === 'phone' ? 'rounded-[22px] border-[6px] border-kb-charcoal' : 'rounded-md border border-gray-200'}`}
        style={{ width: width * scale + (device === 'phone' ? 12 : 2), height: h * scale + (device === 'phone' ? 12 : 2) }}>
        <div ref={inner} style={{ width, transform: `scale(${scale})`, transformOrigin: 'top left' }}>{children}</div>
      </div>
    </div>
  );
}

/** The shop's menu bar with its logo badge, which overlaps the top of the first section. */
export function ShopHeader({ device }: { device: Device }) {
  const phone = device === 'phone';
  const height = phone ? 64 : 80;
  const size = phone ? 100 : 131;
  const left = phone ? 16 : 104;
  const top = (height - size) / 2 + (phone ? 24 : 32);
  return (
    <div className="relative bg-white border-b border-gray-100 z-20" style={{ height }}>
      <span className="absolute rounded-full flex items-center justify-center"
        style={{ width: size, height: size, left, top, background: 'linear-gradient(145deg, #01327a 0%, #012169 55%, #010d3d 100%)', border: '1px solid #BF9B30', boxShadow: '0 8px 24px rgba(1,33,105,0.5)' }}>
        <img src="/logo-krishnas-bliss.png" alt="" className="w-[96%] h-[96%] rounded-full object-contain" />
      </span>
      {phone ? (
        <span className="absolute right-4 top-1/2 -translate-y-1/2 flex gap-5 text-gray-400 text-lg">◫ ◯ ☰</span>
      ) : (
        <span className="absolute top-1/2 -translate-y-1/2 flex gap-6 text-[15px] text-gray-500" style={{ left: left + size + 24 }}>
          <span>Shop</span><span>Collections</span><span>Fabrics</span><span>Occasion</span><span>New Arrivals</span><span>Sale</span>
        </span>
      )}
    </div>
  );
}

export const displayFont = { fontFamily: "'KB Display', Georgia, serif" };

export function previewImage(path?: string | null): string | null {
  return path ? imageUrl(path) : null;
}

/** Fields on the left (one or two columns of them), preview on the right. */
export function FieldsAndPreview({ fields, more, preview }: { fields: ReactNode; more?: ReactNode; preview: ReactNode }) {
  const cols = more
    ? 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)]'
    : 'lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]';
  return (
    <div className={`h-full grid grid-cols-1 ${cols} overflow-y-auto lg:overflow-hidden`}>
      <div className="border-b lg:border-b-0 lg:border-r border-gray-100 p-5 lg:overflow-y-auto">{fields}</div>
      {more && <div className="border-b lg:border-b-0 lg:border-r border-gray-100 p-5 lg:overflow-y-auto">{more}</div>}
      <div className="p-5 lg:overflow-y-auto bg-[#F5F2EC]">{preview}</div>
    </div>
  );
}

/** Preview header: a title, the device toggle, and a note under the frame. */
export function PreviewPane({ device, onDevice, note, children }: { device: Device; onDevice: (d: Device) => void; note?: ReactNode; children: ReactNode }) {
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-semibold text-kb-charcoal">Preview</p>
        <DeviceToggle value={device} onChange={onDevice} />
      </div>
      <ScaledFrame device={device}>{children}</ScaledFrame>
      {note && <p className="text-[11px] text-kb-muted mt-3 leading-snug">{note}</p>}
    </div>
  );
}

/** A homepage section's heading, as the shop shows it above tiles and products. */
export function SectionHeading({ heading, subheading, align = 'center' }: { heading: string; subheading?: string; align?: 'center' | 'left' }) {
  return (
    <div className={`${align === 'center' ? 'text-center' : ''} mb-10`}>
      <p className="text-3xl font-semibold text-kb-charcoal" style={displayFont}>{heading}</p>
      {subheading && <p className={`mt-2 text-sm text-kb-muted max-w-xl ${align === 'center' ? 'mx-auto' : ''}`}>{subheading}</p>}
    </div>
  );
}

/** Save / Cancel for the editor window's footer. */
export function EditorButtons({ onCancel, saving, label = 'Save', form, onSave, disabled }: {
  onCancel: () => void; saving: boolean; label?: string; form?: string; onSave?: () => void; disabled?: boolean;
}) {
  return (
    <>
      <button type="button" onClick={onCancel} className="px-4 py-2 text-sm rounded-lg border border-gray-200 text-kb-muted hover:border-gray-300">Cancel</button>
      <button type={form ? 'submit' : 'button'} form={form} onClick={onSave} disabled={saving || disabled}
        className="px-5 py-2 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90 disabled:opacity-50">
        {saving ? 'Saving…' : label}
      </button>
    </>
  );
}
