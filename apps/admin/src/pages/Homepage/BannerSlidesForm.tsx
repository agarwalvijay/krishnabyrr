import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { api, imageUrl } from '../../lib/api';
import { PromoFieldsEditor, StatusChip, inputCls, promoStatus, useCoupons, type PromoFieldValues } from './PromoFields';

// A banner is one or more slides that take turns. Each slide has its own
// picture, text, button and link, and can carry an offer and run between dates.

export type BannerHeight = 'strip' | 'sm' | 'md' | 'lg' | 'xl';

export interface BannerSlide extends PromoFieldValues {
  id: string;
  heading: string;
  subheading?: string;
  cta_label?: string;
  cta_href?: string;
  image_desktop?: string | null;
  image_mobile?: string | null;
  bg_color?: string;
}

export interface BannerPayload {
  height?: BannerHeight;
  rotate_seconds?: number;
  slides?: BannerSlide[];
  // A banner saved before slides: its one slide's fields sat here.
  heading?: string;
  subheading?: string;
  cta_label?: string;
  cta_href?: string;
  image_desktop?: string;
  image_mobile?: string;
  bg_color?: string;
}

interface Named { id: string; name: string; slug: string }

export const HEIGHT_OPTIONS: Array<{ value: BannerHeight; label: string; hint: string }> = [
  { value: 'strip', label: 'Strip',  hint: '~96px — a slim promotion line between sections' },
  { value: 'sm',    label: 'Small',  hint: '180px — compact' },
  { value: 'md',    label: 'Medium', hint: '360px — standard' },
  { value: 'lg',    label: 'Large',  hint: '500px — hero' },
  { value: 'xl',    label: 'XL',     hint: '650px — full hero' },
];

const COLOR_PRESETS = [
  { label: 'Peacock Teal', hex: '#1A6B6B' },
  { label: 'Peacock Blue', hex: '#1E3F8B' },
  { label: 'Deep Navy',    hex: '#12192E' },
  { label: 'Ivory Cream',  hex: '#FAF6EF' },
  { label: 'Charcoal',     hex: '#1C1C1C' },
] as const;

type CtaType = 'shop_all' | 'category' | 'collection' | 'sale' | 'custom';
const CTA_OPTIONS: { value: CtaType; label: string }[] = [
  { value: 'shop_all',   label: 'Shop All' },
  { value: 'category',   label: 'Category' },
  { value: 'collection', label: 'Collection' },
  { value: 'sale',       label: 'Sale' },
  { value: 'custom',     label: 'Custom' },
];

function ctaType(href?: string): CtaType {
  if (!href || href === '/shop' || href === '/shop/') return 'shop_all';
  if (href.includes('on_sale')) return 'sale';
  if (href.startsWith('/shop/')) return 'category';
  if (href.startsWith('/shop?collection=') || href.startsWith('/collections/')) return 'collection';
  return 'custom';
}

const newId = () => Math.random().toString(36).slice(2, 10);

export function slidesOf(p: BannerPayload): BannerSlide[] {
  if (Array.isArray(p.slides)) return p.slides.map((s) => ({ ...s, id: s.id || newId() }));
  if (p.heading || p.image_desktop) {
    return [{
      id: newId(), heading: p.heading ?? '', subheading: p.subheading, cta_label: p.cta_label, cta_href: p.cta_href,
      image_desktop: p.image_desktop, image_mobile: p.image_mobile, bg_color: p.bg_color,
    }];
  }
  return [];
}

const blankSlide = (): BannerSlide => ({ id: newId(), heading: '', cta_label: 'Shop Now', cta_href: '/shop', bg_color: COLOR_PRESETS[0].hex });

// ── Form ──────────────────────────────────────────────────────────────────────

export default function BannerSlidesForm({ defaultValues, onSave, isSaving, categories, collections }: {
  defaultValues: BannerPayload;
  onSave: (payload: BannerPayload) => void;
  isSaving: boolean;
  categories: Named[];
  collections: Named[];
}) {
  const [height, setHeight] = useState<BannerHeight>(defaultValues.height ?? 'lg');
  const [rotate, setRotate] = useState<number>(defaultValues.rotate_seconds ?? 6);
  const [slides, setSlides] = useState<BannerSlide[]>(() => {
    const s = slidesOf(defaultValues);
    return s.length ? s : [blankSlide()];
  });
  const [open, setOpen] = useState<string | null>(slides.length === 1 ? slides[0].id : null);
  const { data: coupons } = useCoupons();

  const update = (id: string, next: BannerSlide) => setSlides((all) => all.map((s) => (s.id === id ? next : s)));
  const move = (i: number, d: number) => setSlides((all) => {
    const j = i + d;
    if (j < 0 || j >= all.length) return all;
    const out = [...all];
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  });

  const save = () => {
    const missing = slides.findIndex((s) => !s.heading.trim());
    if (missing >= 0) { setOpen(slides[missing].id); toast.error(`Slide ${missing + 1} needs a heading`); return; }
    onSave({ height, rotate_seconds: rotate, slides });
  };

  return (
    <div className="space-y-5">
      <div>
        <label className="block text-xs text-kb-muted mb-2">Banner height</label>
        <div className="flex gap-1.5">
          {HEIGHT_OPTIONS.map((o) => (
            <button key={o.value} type="button" title={o.hint} onClick={() => setHeight(o.value)}
              className={`flex-1 py-1.5 text-xs rounded-md border transition-colors ${height === o.value ? 'border-kb-teal bg-teal-50 text-kb-teal font-semibold' : 'border-gray-200 text-kb-muted hover:border-gray-300'}`}>
              {o.label}
            </button>
          ))}
        </div>
        <p className="text-[11px] text-kb-muted mt-1">{HEIGHT_OPTIONS.find((o) => o.value === height)?.hint}</p>
      </div>

      <div>
        <div className="flex items-center justify-between mb-2">
          <label className="text-sm font-semibold text-kb-charcoal">Slides</label>
          {slides.length > 1 && (
            <label className="text-xs text-kb-muted flex items-center gap-1.5">
              Change every
              <input type="number" min={3} max={30} value={rotate}
                onChange={(e) => setRotate(Math.min(30, Math.max(3, Number(e.target.value) || 6)))}
                className="w-14 border border-gray-200 rounded px-1.5 py-0.5 text-xs" />
              s
            </label>
          )}
        </div>
        <p className="text-[11px] text-kb-muted mb-2">
          Slides take turns in this order. Most shoppers only see the first, so put the most important one first.
        </p>

        <div className="space-y-2">
          {slides.map((s, i) => (
            <div key={s.id} className="border border-gray-200 rounded-lg">
              <div className="flex items-center gap-2 px-3 py-2">
                <div className="flex flex-col">
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} className="text-[10px] leading-none px-1 text-kb-muted disabled:opacity-30" title="Move up">▲</button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === slides.length - 1} className="text-[10px] leading-none px-1 text-kb-muted disabled:opacity-30" title="Move down">▼</button>
                </div>
                {s.image_desktop ? (
                  <img src={imageUrl(s.image_desktop)} alt="" className="w-12 h-8 object-cover rounded border border-gray-100" />
                ) : (
                  <span className="w-12 h-8 rounded border border-gray-100" style={{ backgroundColor: s.bg_color ?? '#1C1C1C' }} />
                )}
                <button type="button" onClick={() => setOpen(open === s.id ? null : s.id)} className="flex-1 min-w-0 text-left">
                  <span className="block text-sm text-kb-charcoal truncate">{s.heading || <em className="text-kb-muted">Untitled slide</em>}</span>
                  <span className="flex items-center gap-1.5 mt-0.5">
                    <StatusChip status={promoStatus(s, coupons)} />
                    {s.coupon_code && <span className="text-[11px] text-kb-teal font-medium">{s.coupon_code}</span>}
                  </span>
                </button>
                <button type="button" onClick={() => setOpen(open === s.id ? null : s.id)} className="text-xs text-kb-teal hover:underline">
                  {open === s.id ? 'Close' : 'Edit'}
                </button>
                {slides.length > 1 && (
                  <button type="button" onClick={() => { if (confirm('Remove this slide?')) setSlides((all) => all.filter((x) => x.id !== s.id)); }}
                    className="text-xs text-kb-error hover:underline">Remove</button>
                )}
              </div>
              {open === s.id && (
                <div className="border-t border-gray-100 px-3 py-3">
                  <SlideEditor slide={s} onChange={(n) => update(s.id, n)} categories={categories} collections={collections} coupons={coupons} />
                </div>
              )}
            </div>
          ))}
        </div>

        {slides.length < 6 && (
          <button type="button" onClick={() => { const b = blankSlide(); setSlides((all) => [...all, b]); setOpen(b.id); }}
            className="mt-2 w-full py-2 text-sm rounded-lg border border-dashed border-gray-300 text-kb-teal hover:border-kb-teal">
            + Add slide
          </button>
        )}
      </div>

      <button type="button" onClick={save} disabled={isSaving}
        className="w-full px-4 py-2.5 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90 disabled:opacity-50">
        {isSaving ? 'Saving…' : 'Save Block'}
      </button>
    </div>
  );
}

// ── One slide ─────────────────────────────────────────────────────────────────

function SlideEditor({ slide, onChange, categories, collections, coupons }: {
  slide: BannerSlide;
  onChange: (next: BannerSlide) => void;
  categories: Named[];
  collections: Named[];
  coupons: ReturnType<typeof useCoupons>['data'];
}) {
  const set = (patch: Partial<BannerSlide>) => onChange({ ...slide, ...patch });
  const [type, setType] = useState<CtaType>(ctaType(slide.cta_href));
  const [showMobile, setShowMobile] = useState(!!slide.image_mobile);
  const isPreset = COLOR_PRESETS.some((p) => p.hex === slide.bg_color);

  const pickType = (t: CtaType) => {
    setType(t);
    if (t === 'shop_all') set({ cta_href: '/shop' });
    if (t === 'sale') set({ cta_href: '/shop?on_sale=true' });
    if (t === 'category' || t === 'collection' || t === 'custom') set({ cta_href: '' });
  };

  return (
    <div className="space-y-3">
      <div>
        <label className="block text-xs text-kb-muted mb-1">Heading *</label>
        <input value={slide.heading} onChange={(e) => set({ heading: e.target.value })} className={inputCls} placeholder="Diwali Edit — 15% off" />
      </div>
      <div>
        <label className="block text-xs text-kb-muted mb-1">Subheading</label>
        <input value={slide.subheading ?? ''} onChange={(e) => set({ subheading: e.target.value || undefined })} className={inputCls} placeholder="Supporting text" />
      </div>
      <div>
        <label className="block text-xs text-kb-muted mb-1">Button text</label>
        <input value={slide.cta_label ?? ''} onChange={(e) => set({ cta_label: e.target.value || undefined })} className={inputCls}
          placeholder={slide.coupon_code ? 'Leave blank for a "Use code" button' : 'Shop Now (blank for no button)'} />
      </div>

      <div>
        <label className="block text-xs text-kb-muted mb-1.5">Button goes to</label>
        <div className="flex flex-wrap gap-1.5 mb-2">
          {CTA_OPTIONS.map((o) => (
            <button key={o.value} type="button" onClick={() => pickType(o.value)}
              className={`px-2.5 py-1 text-xs rounded-md border ${type === o.value ? 'border-kb-teal bg-teal-50 text-kb-teal font-medium' : 'border-gray-200 text-kb-muted hover:border-gray-300'}`}>
              {o.label}
            </button>
          ))}
        </div>
        {type === 'category' && (
          <select value={(slide.cta_href ?? '').replace('/shop/', '')} onChange={(e) => set({ cta_href: e.target.value ? `/shop/${e.target.value}` : '' })} className={inputCls}>
            <option value="">Select category…</option>
            {categories.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
          </select>
        )}
        {type === 'collection' && (
          <select value={(slide.cta_href ?? '').replace('/shop?collection=', '').replace('/collections/', '')}
            onChange={(e) => set({ cta_href: e.target.value ? `/shop?collection=${e.target.value}` : '' })} className={inputCls}>
            <option value="">Select collection…</option>
            {collections.map((c) => <option key={c.id} value={c.slug}>{c.name}</option>)}
          </select>
        )}
        {type === 'custom' && (
          <input value={slide.cta_href ?? ''} onChange={(e) => set({ cta_href: e.target.value })} className={inputCls} placeholder="/shop?occasion=Festive or https://…" />
        )}
        {(type === 'shop_all' || type === 'sale') && <p className="text-xs text-kb-muted bg-gray-50 px-2 py-1.5 rounded-md">{slide.cta_href}</p>}
      </div>

      <SlidePicture label="Picture (desktop)" path={slide.image_desktop} onChange={(p) => set({ image_desktop: p })} />
      <div>
        <button type="button" onClick={() => setShowMobile((v) => !v)} className="text-xs text-kb-teal hover:underline">
          {showMobile ? '− Hide phone picture' : '+ Separate picture for phones (optional)'}
        </button>
        {showMobile && <div className="mt-2"><SlidePicture label="Picture (phone)" path={slide.image_mobile} onChange={(p) => set({ image_mobile: p })} /></div>}
      </div>

      <div>
        <label className="block text-xs text-kb-muted mb-1.5">Background colour <span className="font-normal">(shows when there is no picture)</span></label>
        <div className="flex items-center gap-2 flex-wrap">
          {COLOR_PRESETS.map((p) => (
            <button key={p.hex} type="button" title={p.label} onClick={() => set({ bg_color: p.hex })}
              className={`w-7 h-7 rounded-full border-2 ${slide.bg_color === p.hex ? 'border-kb-gold scale-110' : 'border-transparent hover:scale-105'}`}
              style={{ backgroundColor: p.hex }} />
          ))}
          <input value={isPreset ? '' : slide.bg_color ?? ''} onChange={(e) => set({ bg_color: e.target.value || undefined })}
            className="w-24 border border-gray-200 rounded-md px-2 py-1 text-xs" placeholder="#custom" />
        </div>
      </div>

      <PromoFieldsEditor value={slide} onChange={(v) => onChange({ ...slide, ...v })} coupons={coupons} />
    </div>
  );
}

function SlidePicture({ label, path, onChange }: { label: string; path?: string | null; onChange: (p: string | null) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const upload = async (file: File) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      const res = await api.post<{ data: { path: string } }>('/admin/homepage/banner-image', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      onChange(res.data.data.path);
    } catch {
      toast.error('Upload failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <label className="block text-xs text-kb-muted mb-1">{label}</label>
      <div className="flex items-center gap-3">
        <button type="button" onClick={() => input.current?.click()} disabled={busy}
          className="relative w-40 h-20 rounded-md border border-dashed border-gray-300 overflow-hidden hover:border-kb-teal disabled:opacity-50 flex items-center justify-center">
          {path ? <img src={imageUrl(path)} alt="" className="absolute inset-0 w-full h-full object-cover" />
            : <span className="text-xs text-kb-muted">{busy ? 'Uploading…' : '+ Add picture'}</span>}
        </button>
        <div className="flex flex-col gap-1 text-xs">
          {path && <button type="button" onClick={() => input.current?.click()} className="text-kb-teal hover:underline text-left">Change</button>}
          {path && <button type="button" onClick={() => onChange(null)} className="text-kb-error hover:underline text-left">Remove</button>}
          <span className="text-[11px] text-kb-muted">Wide picture, 1920px or more.</span>
        </div>
      </div>
      <input ref={input} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
    </div>
  );
}
