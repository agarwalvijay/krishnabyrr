import { useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { api, imageUrl } from '../../lib/api';
import { PromoFieldsEditor, StatusChip, inputCls, promoStatus, useCoupons, type CouponOption, type PromoFieldValues } from './PromoFields';
import { DeviceToggle, FieldGroup, ScaledFrame, ShopHeader, ThreePane, WideEditor, displayFont, previewImage, type Device } from './WideEditor';

// A banner is one or more slides that take turns. Each slide has its own
// picture, text, button and link, and can carry an offer and run between dates.
// Edited in a large window: slides on the left, the chosen slide's fields in
// the middle, and on the right a preview drawn the way the shop draws it.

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

export const HEIGHT_OPTIONS: Array<{ value: BannerHeight; label: string; hint: string; px: number }> = [
  { value: 'strip', label: 'Strip',  hint: 'A slim promotion line between sections', px: 96 },
  { value: 'sm',    label: 'Small',  hint: '180px tall', px: 180 },
  { value: 'md',    label: 'Medium', hint: '360px tall', px: 360 },
  { value: 'lg',    label: 'Large',  hint: '500px tall — hero', px: 500 },
  { value: 'xl',    label: 'XL',     hint: '650px tall — full hero', px: 650 },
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

const blankSlide = (): BannerSlide => ({ id: newId(), heading: '', cta_label: 'Shop Now', cta_href: '/shop', bg_color: COLOR_PRESETS[2].hex });

// ── Editor window ─────────────────────────────────────────────────────────────

export default function BannerEditor({ title, defaultValues, onSave, isSaving, onClose, categories, collections, firstOnPage }: {
  title: string;
  /** First section of the homepage: the shop's menu and logo sit just above it. */
  firstOnPage: boolean;
  defaultValues: BannerPayload;
  onSave: (payload: BannerPayload) => void;
  isSaving: boolean;
  onClose: () => void;
  categories: Named[];
  collections: Named[];
}) {
  const [height, setHeight] = useState<BannerHeight>(defaultValues.height ?? 'lg');
  const [rotate, setRotate] = useState<number>(defaultValues.rotate_seconds ?? 6);
  const [slides, setSlides] = useState<BannerSlide[]>(() => {
    const s = slidesOf(defaultValues);
    return s.length ? s : [blankSlide()];
  });
  const [selected, setSelected] = useState<string>(slides[0].id);
  const [device, setDevice] = useState<Device>('desktop');
  const { data: coupons } = useCoupons();
  const initial = useRef(JSON.stringify({ height, rotate, slides }));

  const current = slides.find((s) => s.id === selected) ?? slides[0];
  const index = slides.indexOf(current);
  const update = (next: BannerSlide) => setSlides((all) => all.map((s) => (s.id === next.id ? next : s)));
  const move = (i: number, d: number) => setSlides((all) => {
    const j = i + d;
    if (j < 0 || j >= all.length) return all;
    const out = [...all];
    [out[i], out[j]] = [out[j], out[i]];
    return out;
  });
  const remove = (id: string) => {
    if (!confirm('Remove this slide?')) return;
    const rest = slides.filter((x) => x.id !== id);
    setSlides(rest);
    if (id === selected) setSelected(rest[0].id);
  };
  const add = () => { const b = blankSlide(); setSlides((all) => [...all, b]); setSelected(b.id); };

  const close = () => {
    if (JSON.stringify({ height, rotate, slides }) !== initial.current && !confirm('Discard your changes to this banner?')) return;
    onClose();
  };
  const save = () => {
    const missing = slides.findIndex((s) => !s.heading.trim());
    if (missing >= 0) { setSelected(slides[missing].id); toast.error(`Slide ${missing + 1} needs a heading`); return; }
    onSave({ height, rotate_seconds: rotate, slides });
  };

  const toolbar = (
    <>
      <div className="flex items-center gap-1.5">
        <span className="text-xs text-kb-muted">Height</span>
        {HEIGHT_OPTIONS.map((o) => (
          <button key={o.value} type="button" title={o.hint} onClick={() => setHeight(o.value)}
            className={`px-2.5 py-1 text-xs rounded-md border ${height === o.value ? 'border-kb-teal bg-teal-50 text-kb-teal font-semibold' : 'border-gray-200 text-kb-muted hover:border-gray-300'}`}>
            {o.label}
          </button>
        ))}
      </div>
      {slides.length > 1 && (
        <label className="text-xs text-kb-muted flex items-center gap-1.5 whitespace-nowrap" title="How long each slide shows">
          Each slide
          <input type="number" min={3} max={30} value={rotate}
            onChange={(e) => setRotate(Math.min(30, Math.max(3, Number(e.target.value) || 6)))}
            className="border border-gray-200 rounded px-1.5 py-0.5 text-xs" style={{ width: 48 }} />
          sec
        </label>
      )}
    </>
  );

  const list = (
    <div>
      <p className="text-xs font-semibold text-kb-charcoal mb-1">Slides</p>
      <p className="text-[11px] text-kb-muted mb-3 leading-snug">They take turns in this order. Most shoppers only see the first.</p>
      <div className="space-y-2">
        {slides.map((s, i) => (
          <div key={s.id} onClick={() => setSelected(s.id)}
            className={`group rounded-lg border p-2 cursor-pointer ${s.id === current.id ? 'border-kb-teal bg-white shadow-sm' : 'border-gray-200 bg-white/70 hover:border-gray-300'}`}>
            <div className="flex gap-2">
              <span className="text-[11px] text-kb-muted w-3 pt-0.5">{i + 1}</span>
              {s.image_desktop ? (
                <img src={imageUrl(s.image_desktop)} alt="" className="w-16 h-10 object-cover rounded border border-gray-100 flex-shrink-0" />
              ) : (
                <span className="w-16 h-10 rounded border border-gray-100 flex-shrink-0" style={{ backgroundColor: s.bg_color ?? '#1C1C1C' }} />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs text-kb-charcoal font-medium truncate">{s.heading || <em className="text-kb-muted font-normal">Untitled</em>}</p>
                <div className="mt-1 flex flex-wrap gap-1 items-center">
                  <StatusChip status={promoStatus(s, coupons)} />
                  {s.coupon_code && <span className="text-[10px] text-kb-teal font-semibold">{s.coupon_code}</span>}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 mt-1.5 text-[11px]">
              <button type="button" onClick={(e) => { e.stopPropagation(); move(i, -1); }} disabled={i === 0} className="text-kb-muted hover:text-kb-charcoal disabled:opacity-30" title="Move up">↑</button>
              <button type="button" onClick={(e) => { e.stopPropagation(); move(i, 1); }} disabled={i === slides.length - 1} className="text-kb-muted hover:text-kb-charcoal disabled:opacity-30" title="Move down">↓</button>
              {slides.length > 1 && (
                <button type="button" onClick={(e) => { e.stopPropagation(); remove(s.id); }} className="text-kb-error hover:underline">Remove</button>
              )}
            </div>
          </div>
        ))}
      </div>
      {slides.length < 6 && (
        <button type="button" onClick={add} className="mt-3 w-full py-2 text-xs rounded-lg border border-dashed border-gray-300 text-kb-teal hover:border-kb-teal bg-white">
          + Add slide
        </button>
      )}
    </div>
  );

  const preview = (
    <div>
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-semibold text-kb-charcoal">Preview <span className="font-normal text-kb-muted">· slide {index + 1} of {slides.length}</span></p>
        <DeviceToggle value={device} onChange={setDevice} />
      </div>
      <ScaledFrame device={device}>
        {firstOnPage && <ShopHeader device={device} />}
        <SlidePreview slide={current} height={height} device={device} coupons={coupons} count={slides.length} index={index} />
        <div className="h-16 bg-[#FAF6EF]" />
      </ScaledFrame>
      <p className="text-[11px] text-kb-muted mt-3 leading-snug">
        Drawn as the shop shows it{firstOnPage ? ', with the menu and logo above it' : ''}. Pictures are cropped to fill the space.
      </p>
      <BusyHints slide={current} />
    </div>
  );

  return (
    <WideEditor
      title={title}
      subtitle="Changes show on the shop when you save."
      toolbar={toolbar}
      onClose={close}
      footer={(
        <>
          <button type="button" onClick={close} className="px-4 py-2 text-sm rounded-lg border border-gray-200 text-kb-muted hover:border-gray-300">Cancel</button>
          <button type="button" onClick={save} disabled={isSaving}
            className="px-5 py-2 bg-kb-teal text-white text-sm font-medium rounded-lg hover:opacity-90 disabled:opacity-50">
            {isSaving ? 'Saving…' : 'Save banner'}
          </button>
        </>
      )}
    >
      <ThreePane
        list={list}
        fields={<SlideFields key={current.id} slide={current} onChange={update} categories={categories} collections={collections} coupons={coupons} />}
        preview={preview}
      />
    </WideEditor>
  );
}

// ── Fields of one slide ───────────────────────────────────────────────────────

function SlideFields({ slide, onChange, categories, collections, coupons }: {
  slide: BannerSlide;
  onChange: (next: BannerSlide) => void;
  categories: Named[];
  collections: Named[];
  coupons: CouponOption[] | undefined;
}) {
  const set = (patch: Partial<BannerSlide>) => onChange({ ...slide, ...patch });
  const [type, setType] = useState<CtaType>(ctaType(slide.cta_href));
  const isPreset = COLOR_PRESETS.some((p) => p.hex === slide.bg_color);

  const pickType = (t: CtaType) => {
    setType(t);
    if (t === 'shop_all') set({ cta_href: '/shop' });
    else if (t === 'sale') set({ cta_href: '/shop?on_sale=true' });
    else set({ cta_href: '' });
  };

  return (
    <div>
      <FieldGroup title="Text">
        <div>
          <label className="block text-xs text-kb-muted mb-1">Heading *</label>
          <input value={slide.heading} onChange={(e) => set({ heading: e.target.value })} className={inputCls} placeholder="Happy New Year" />
        </div>
        <div>
          <label className="block text-xs text-kb-muted mb-1">Subheading</label>
          <input value={slide.subheading ?? ''} onChange={(e) => set({ subheading: e.target.value || undefined })} className={inputCls} placeholder="20% off everything until 31 Jan" />
        </div>
      </FieldGroup>

      <FieldGroup title="Button">
        <div>
          <label className="block text-xs text-kb-muted mb-1">Button text</label>
          <input value={slide.cta_label ?? ''} onChange={(e) => set({ cta_label: e.target.value || undefined })} className={inputCls}
            placeholder={slide.coupon_code ? 'Blank for a "Use code" button' : 'Blank for no button'} />
        </div>
        <div>
          <label className="block text-xs text-kb-muted mb-1.5">Goes to</label>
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
      </FieldGroup>

      <FieldGroup title="Pictures">
        <div className="grid grid-cols-2 gap-3">
          <SlidePicture label="Computer" hint="Wide, about 3:1" path={slide.image_desktop} onChange={(p) => set({ image_desktop: p })} />
          <SlidePicture label="Phone (optional)" hint="Square or taller" path={slide.image_mobile} onChange={(p) => set({ image_mobile: p })} />
        </div>
        <p className="text-[11px] text-kb-muted">Without a phone picture, phones show the middle of the computer one. Keep text out of pictures: the heading and button go on top.</p>
        <div>
          <label className="block text-xs text-kb-muted mb-1.5">Background colour <span className="font-normal">(shows when there is no picture)</span></label>
          <div className="flex items-center gap-2 flex-wrap">
            {COLOR_PRESETS.map((p) => (
              <button key={p.hex} type="button" title={p.label} onClick={() => set({ bg_color: p.hex })}
                className={`w-7 h-7 rounded-full border-2 ${slide.bg_color === p.hex ? 'border-kb-gold scale-110' : 'border-gray-200 hover:scale-105'}`}
                style={{ backgroundColor: p.hex }} />
            ))}
            <input value={isPreset ? '' : slide.bg_color ?? ''} onChange={(e) => set({ bg_color: e.target.value || undefined })}
              className="w-24 border border-gray-200 rounded-md px-2 py-1 text-xs" placeholder="#custom" />
          </div>
        </div>
      </FieldGroup>

      <FieldGroup title="Offer & dates">
        <PromoFieldsEditor value={slide} onChange={(v) => onChange({ ...slide, ...v })} coupons={coupons} />
      </FieldGroup>
    </div>
  );
}

function SlidePicture({ label, hint, path, onChange }: { label: string; hint: string; path?: string | null; onChange: (p: string | null) => void }) {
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
      <button type="button" onClick={() => input.current?.click()} disabled={busy}
        className="relative w-full aspect-[16/9] rounded-md border border-dashed border-gray-300 overflow-hidden hover:border-kb-teal disabled:opacity-50 flex items-center justify-center bg-gray-50">
        {path ? <img src={imageUrl(path)} alt="" className="absolute inset-0 w-full h-full object-cover" />
          : <span className="text-xs text-kb-muted">{busy ? 'Uploading…' : '+ Add picture'}</span>}
      </button>
      <div className="flex items-center justify-between mt-1 text-[11px]">
        <span className="text-kb-muted">{hint}</span>
        {path && (
          <span className="flex gap-2">
            <button type="button" onClick={() => input.current?.click()} className="text-kb-teal hover:underline">Change</button>
            <button type="button" onClick={() => onChange(null)} className="text-kb-error hover:underline">Remove</button>
          </span>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ''; }} />
    </div>
  );
}

// ── Preview of one slide, drawn like the shop's HomepageBanner ───────────────

function timeLeft(until: string): string | null {
  const ms = Date.parse(until) - Date.now();
  if (!(ms > 0)) return null;
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
}

function SlidePreview({ slide, height, device, coupons, count, index }: {
  slide: BannerSlide;
  height: BannerHeight;
  device: Device;
  coupons: CouponOption[] | undefined;
  count: number;
  index: number;
}) {
  const phone = device === 'phone';
  const strip = height === 'strip';
  const minHeight = HEIGHT_OPTIONS.find((o) => o.value === height)!.px;
  const src = phone ? previewImage(slide.image_mobile) ?? previewImage(slide.image_desktop) : previewImage(slide.image_desktop);
  const coupon = coupons?.find((c) => c.code.toUpperCase() === (slide.coupon_code ?? '').toUpperCase());
  const code = slide.coupon_code ? (coupon?.code ?? slide.coupon_code) : null;
  const countdownTo = slide.show_countdown
    ? [slide.ends_at, coupon?.valid_until].filter((v): v is string => !!v).sort((a, b) => Date.parse(a) - Date.parse(b))[0]
    : undefined;
  const left = countdownTo ? timeLeft(countdownTo) : null;

  const btn = strip ? 'px-5 py-2 text-xs' : 'mt-2 px-7 py-3.5 text-sm';
  const cta = slide.cta_label ? (
    <span className={`inline-flex items-center gap-2 bg-white text-kb-teal font-semibold rounded-full ${btn}`}>
      {slide.cta_label}
      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
    </span>
  ) : code ? (
    <span className={`inline-flex items-center bg-white text-kb-teal font-semibold rounded-full ${btn}`}>Use code {code}</span>
  ) : null;
  const extras = (code && slide.cta_label) || left ? (
    <p className={`text-white/85 ${strip ? 'text-xs' : 'text-sm'} flex flex-wrap justify-center gap-x-3`}>
      {code && slide.cta_label && <span>Code <strong>{code}</strong> applies at checkout</span>}
      {left && <span>Ends in {left}</span>}
    </p>
  ) : null;

  return (
    <div className="relative flex items-center justify-center text-center px-4" style={{ minHeight, backgroundColor: slide.bg_color ?? '#1C1C1C' }}>
      {src && (
        <div className="absolute inset-0 overflow-hidden">
          <img src={src} alt="" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0" style={{ background: 'rgba(28,28,28,0.45)' }} />
        </div>
      )}
      {strip ? (
        <div className={`relative z-10 max-w-5xl mx-auto py-4 flex items-center justify-center gap-x-6 gap-y-2 ${phone ? 'flex-col' : 'flex-row'}`}>
          <div>
            <p className={`font-semibold text-white ${phone ? 'text-xl' : 'text-2xl'}`} style={displayFont}>{slide.heading || 'Heading'}</p>
            {slide.subheading && <p className="text-sm text-white/80">{slide.subheading}</p>}
          </div>
          {cta}
          {extras}
        </div>
      ) : (
        <div className="relative z-10 space-y-4 max-w-2xl mx-auto py-6">
          <p className="font-semibold text-white tracking-tight" style={{ ...displayFont, fontSize: phone ? 48 : 60, lineHeight: 1 }}>
            {slide.heading || 'Heading'}
          </p>
          {slide.subheading && <p className={`text-white/80 font-light ${phone ? 'text-lg' : 'text-xl'}`}>{slide.subheading}</p>}
          {cta}
          {extras}
        </div>
      )}
      {count > 1 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex gap-2">
          {Array.from({ length: count }, (_, i) => (
            <span key={i} className={`h-2 rounded-full ${i === index ? 'w-6 bg-white' : 'w-2 bg-white/50'}`} />
          ))}
        </div>
      )}
      {count > 1 && !strip && !phone && (
        <>
          <span className="absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 flex items-center justify-center rounded-full bg-black/25 text-white">‹</span>
          <span className="absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 flex items-center justify-center rounded-full bg-black/25 text-white">›</span>
        </>
      )}
    </div>
  );
}

/** Plain warnings for a slide that is getting crowded. */
function BusyHints({ slide }: { slide: BannerSlide }) {
  const hints = useMemo(() => {
    const out: string[] = [];
    if (slide.heading.length > 28) out.push('The heading is long and will wrap onto more lines on phones. Aim for 2 to 4 words.');
    if ((slide.subheading ?? '').length > 60) out.push('The subheading is long. One short line reads best.');
    const code = slide.coupon_code?.toUpperCase();
    if (code && `${slide.heading} ${slide.subheading ?? ''}`.toUpperCase().includes(code)) {
      out.push(`The code ${code} is in the text and also shown under the button. Shoppers don't need it: it applies itself.`);
    }
    return out;
  }, [slide]);
  if (!hints.length) return null;
  return (
    <ul className="mt-3 space-y-1.5">
      {hints.map((h) => <li key={h} className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5">{h}</li>)}
    </ul>
  );
}
