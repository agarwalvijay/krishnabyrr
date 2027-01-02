import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useDropzone, type FileRejection } from 'react-dropzone';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/Layout/AdminLayout';
import { HsnDatalist, hsnLabel } from '../../lib/hsn';
import { api, imageUrl } from '../../lib/api';
import { formatINR, discountPct } from '../../lib/format';
import { toSlug, slugFollowsName } from '../../lib/slug';

// Upload ceiling. Must not exceed the server's multer limit in
// api/src/routes/admin/products.ts, or files pass the browser check and then
// fail at the API. 12MP phone photos land around 5-6MB.
const MAX_UPLOAD_MB = 12;
const BRAND_STAMP_LS_KEY = 'kb_brand_stamp';

// ── Zod schema ────────────────────────────────────────────────────────────────
const schema = z.object({
  name:              z.string().min(1, 'Product name is required'),
  sku:               z.string().optional(),
  short_desc:        z.string().max(150).optional(),
  description:       z.string().optional(),
  care_instr:        z.string().optional(),
  // Optional while a draft (so photos can go up first); needed to go live (below).
  mrp:               z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number().positive('MRP must be positive').nullable().optional()
  ),
  sale_price:        z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number().positive('Sale price must be positive').nullable().optional()
  ),
  cost_price:        z.preprocess(
    (v) => (v === '' || v == null ? null : Number(v)),
    z.number().positive('Cost price must be positive').nullable().optional()
  ),
  gst_rate:          z.coerce.number().default(5),
  hsn_code:          z.string().optional(),
  stock_qty:         z.coerce.number().int().min(0).default(0),
  low_stock_threshold: z.coerce.number().int().min(0).default(0),
  oos_behavior:      z.enum(['show_sold_out', 'hide']).default('show_sold_out'),
  meta_title:        z.string().max(60).optional(),
  meta_desc:         z.string().max(160).optional(),
  slug:              z.string().optional(),
  video_url:         z.string().optional().nullable(),
  status:            z.enum(['draft', 'active', 'archived']).default('draft'),
}).superRefine((d, ctx) => {
  if (d.status === 'active' && d.mrp == null) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['mrp'], message: 'Add the MRP before making the product active' });
  }
});

type FormData = z.infer<typeof schema>;

/**
 * The form is a set of steps: Next and Back walk through them, the step bar
 * jumps straight to any of them, and Save works from every step, so nothing
 * has to be filled in to move on except the name.
 */
const STEPS = ['Details', 'Photos', 'Price', 'Stock', 'Organise', 'SEO & link'];

/** Step that holds each field, to jump to the first one with an error. */
const FIELD_STEP: Record<string, number> = {
  name: 0, sku: 0, short_desc: 0, description: 0, care_instr: 0,
  video_url: 1,
  mrp: 2, sale_price: 2, cost_price: 2, gst_rate: 2, hsn_code: 2,
  stock_qty: 3, low_stock_threshold: 3, oos_behavior: 3,
  meta_title: 5, meta_desc: 5, slug: 5,
};

const apiError = (err: unknown, fallback: string) =>
  (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error?.message ?? fallback;

// ── Char counter ──────────────────────────────────────────────────────────────
function CharCount({ value, max }: { value: string | undefined; max: number }) {
  const len = value?.length ?? 0;
  return (
    <span className={`text-xs ${len > max ? 'text-kb-error' : 'text-kb-muted'}`}>
      {len}/{max}
    </span>
  );
}

// ── Multi-checkbox list ───────────────────────────────────────────────────────
function MultiCheckList({
  items,
  selected,
  onChange,
  labelKey = 'name',
  valueKey = 'id',
  indent = false,
}: {
  items: Array<Record<string, unknown>>;
  selected: string[];
  onChange: (ids: string[]) => void;
  labelKey?: string;
  valueKey?: string;
  indent?: boolean;
}) {
  const toggle = (id: string) => {
    onChange(
      selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]
    );
  };
  return (
    <div className="space-y-1 max-h-48 overflow-y-auto border border-gray-200 rounded-md p-2">
      {items.map((item) => {
        const id = item[valueKey] as string;
        const label = (
          (item[labelKey] as string | undefined) ??
          (item.value as string | undefined) ??
          (item.slug as string | undefined) ??
          id
        );
        const isChild = indent && item.parent_id;
        return (
          <label key={id} className={`flex items-center gap-2 px-2 py-1 rounded hover:bg-gray-50 cursor-pointer ${isChild ? 'ml-4' : ''}`}>
            <input
              type="checkbox"
              checked={selected.includes(id)}
              onChange={() => toggle(id)}
              className="rounded text-kb-teal"
            />
            <span className="text-sm text-kb-charcoal">{label}</span>
            {(item.hex_color as string) && (
              <span
                className="w-3 h-3 rounded-full inline-block ml-auto"
                style={{ background: item.hex_color as string }}
              />
            )}
          </label>
        );
      })}
      {items.length === 0 && (
        <p className="text-xs text-kb-muted px-2 py-2">No items available</p>
      )}
    </div>
  );
}

// ── Image grid with drag-to-reorder ──────────────────────────────────────────
interface Calibration {
  id:             string;
  gain_r:         number;
  gain_g:         number;
  gain_b:         number;
  exposure_stops: number;
  created_at:     string;
}

interface ImageRecord {
  id: string;
  gcs_path: string;
  alt_text?: string;
  display_order: number;
  is_primary: boolean;
}

interface PendingUpload {
  id: string;
  file: File;
  previewUrl: string;
  progress: number;         // 0-100 (network upload); server processing shown as 100
  status: 'uploading' | 'processing' | 'failed';
  error?: string;
}

const PROCESS_GEMINI_LS_KEY = 'kb-admin:product-image-process-gemini';

/** A photo's description for screen readers and search engines; saved when
 *  the field is left. */
function AltTextInput({ productId, image }: { productId: string; image: { id: string; alt_text?: string | null } }) {
  const [value, setValue] = useState(image.alt_text ?? '');
  const [saved, setSaved] = useState(image.alt_text ?? '');
  const save = async () => {
    const v = value.trim();
    if (v === saved) return;
    try {
      await api.patch(`/admin/products/${productId}/images/${image.id}`, { alt_text: v });
      setSaved(v);
      toast.success('Photo description saved');
    } catch {
      toast.error('Could not save the photo description');
    }
  };
  return (
    <input
      type="text"
      value={value}
      maxLength={255}
      onChange={(e) => setValue(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLInputElement).blur(); } }}
      placeholder="Describe the photo…"
      title="Read out by screen readers and used by search engines, e.g. 'Navy silk suit with gold buti, folded'"
      className="w-full !px-1.5 !py-1 !text-[11px] border border-gray-200 rounded"
    />
  );
}

function ImageGrid({
  productId,
  ensureProductId,
  images,
  onRefresh,
}: {
  productId: string | null;
  ensureProductId: () => Promise<string>;
  images: ImageRecord[];
  onRefresh: () => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [failedImageIds, setFailedImageIds] = useState<Set<string>>(new Set());
  const [pending, setPending] = useState<PendingUpload[]>([]);
  const pendingRef = useRef<PendingUpload[]>([]);
  useEffect(() => { pendingRef.current = pending; }, [pending]);
  // Default OFF now that product photography is real rather than generated.
  // The sparkle detection hunts small bright regions, which on fabric means
  // zari and gold thread — running it over a photograph risks flood-filling
  // part of the product.
  const [processGemini, setProcessGemini] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(PROCESS_GEMINI_LS_KEY) === '1';
  });
  // Default ON — the brand mark is wanted on every product image regardless of
  // whether it came from a camera or a model.
  const [brandStamp, setBrandStamp] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    return window.localStorage.getItem(BRAND_STAMP_LS_KEY) !== '0';
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(BRAND_STAMP_LS_KEY, brandStamp ? '1' : '0');
  }, [brandStamp]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(PROCESS_GEMINI_LS_KEY, processGemini ? '1' : '0');
  }, [processGemini]);

  // ── Photo calibration ─────────────────────────────────────────────────────
  // The active calibration carries forward from the last grey-card frame, so a
  // session under unchanged lighting needs no new card. Re-shoot only when the
  // setup moves.
  const calQueryClient = useQueryClient();
  const calFileRef = useRef<HTMLInputElement>(null);
  const { data: calData } = useQuery<{ data: { active: Calibration | null } }>({
    queryKey: ['photo-calibration'],
    queryFn: () => api.get('/admin/photo-calibration').then((r) => r.data),
  });
  const calibration = calData?.data?.active ?? null;

  const clearCalibrationMutation = useMutation({
    mutationFn: () => api.delete('/admin/photo-calibration'),
    onSuccess: () => {
      toast.success('Calibration turned off — images will upload uncorrected');
      calQueryClient.invalidateQueries({ queryKey: ['photo-calibration'] });
    },
    onError: () => toast.error('Could not turn calibration off'),
  });

  const calibrateMutation = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData();
      fd.append('image', file);
      return api.post('/admin/photo-calibration', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
    },
    onSuccess: (resp) => {
      const warning = (resp?.data as { data?: { warning?: string } })?.data?.warning;
      if (warning) {
        // Deliberately long-lived: a bad calibration silently ruins every
        // subsequent upload, and the damage is not recoverable.
        toast.error(warning, { duration: 20000 });
      } else {
        toast.success('Calibration updated from grey card');
      }
      calQueryClient.invalidateQueries({ queryKey: ['photo-calibration'] });
    },
    onError: (err) => {
      const msg = (err as { response?: { data?: { error?: { message?: string } } } })
        ?.response?.data?.error?.message ?? 'Could not read that grey card';
      toast.error(msg, { duration: 8000 });
    },
  });

  // Revoke object URLs on unmount to avoid leaks
  useEffect(() => {
    return () => {
      pendingRef.current.forEach((p) => URL.revokeObjectURL(p.previewUrl));
    };
  }, []);

  const deleteMutation = useMutation({
    mutationFn: (imgId: string) =>
      api.delete(`/admin/products/${productId}/images/${imgId}`),
    onSuccess: () => { onRefresh(); toast.success('Image removed'); },
  });

  const reorderMutation = useMutation({
    mutationFn: (imgs: Array<{ id: string; display_order: number }>) =>
      api.put(`/admin/products/${productId}/images/reorder`, { images: imgs }),
    onSuccess: onRefresh,
  });

  const onDrop = useCallback(async (acceptedFiles: File[], fileRejections: FileRejection[] = []) => {
    // react-dropzone diverts anything failing maxSize/accept into fileRejections.
    // Reading only acceptedFiles made oversized files vanish with no request and
    // no message — the upload simply appeared to do nothing.
    if (fileRejections.length > 0) {
      for (const rej of fileRejections) {
        const tooBig = rej.errors.some((e) => e.code === 'file-too-large');
        toast.error(
          tooBig
            ? `${rej.file.name} is ${(rej.file.size / 1024 / 1024).toFixed(1)}MB — the limit is ${MAX_UPLOAD_MB}MB`
            : `${rej.file.name}: ${rej.errors[0]?.message ?? 'not accepted'}`,
          { duration: 7000 },
        );
      }
    }
    if (acceptedFiles.length === 0) return;
    if (acceptedFiles.length === 0) return;

    // Resolve the product ID (auto-saves draft if this is a brand-new product).
    let pid: string;
    try {
      pid = await ensureProductId();
    } catch {
      return; // ensureProductId surfaces its own user-facing error
    }

    // Seed pending tiles immediately so the user sees feedback before any
    // network activity begins.
    const newPending: PendingUpload[] = acceptedFiles.map((file) => ({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      previewUrl: URL.createObjectURL(file),
      progress: 0,
      status: 'uploading',
    }));
    setPending((prev) => [...prev, ...newPending]);

    // Upload sequentially — keeps server CPU/RAM predictable on free tier
    // and matches the existing behaviour.
    let successCount = 0;
    let failCount    = 0;
    for (const item of newPending) {
      const fd = new FormData();
      fd.append('image', item.file);
      if (processGemini) fd.append('process_gemini', 'true');
      if (!brandStamp)   fd.append('brand_stamp', 'false');
      try {
        await api.post(`/admin/products/${pid}/images`, fd, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: (e) => {
            const total = e.total ?? item.file.size;
            const pct = total ? Math.min(99, Math.round((e.loaded / total) * 100)) : 0;
            setPending((prev) => prev.map((p) =>
              p.id === item.id
                ? { ...p, progress: pct, status: pct >= 99 ? 'processing' : 'uploading' }
                : p,
            ));
          },
        });
        // Success — drop this entry from pending and free its preview URL.
        URL.revokeObjectURL(item.previewUrl);
        setPending((prev) => prev.filter((p) => p.id !== item.id));
        successCount++;
      } catch (err) {
        const msg = (err as { response?: { data?: { error?: { message?: string } } } })
          ?.response?.data?.error?.message ?? 'Upload failed';
        setPending((prev) => prev.map((p) =>
          p.id === item.id ? { ...p, status: 'failed', error: msg } : p,
        ));
        failCount++;
      }
    }

    onRefresh();
    if (successCount > 0) {
      toast.success(`${successCount} image${successCount === 1 ? '' : 's'} uploaded`);
    }
    if (failCount > 0) {
      toast.error(`${failCount} upload${failCount === 1 ? '' : 's'} failed`);
    }
  }, [ensureProductId, onRefresh, processGemini, brandStamp]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'image/*': ['.jpg', '.jpeg', '.png', '.webp'] },
    maxSize: MAX_UPLOAD_MB * 1024 * 1024,
    multiple: true,
  });

  const dismissFailed = (uploadId: string) => {
    setPending((prev) => {
      const item = prev.find((p) => p.id === uploadId);
      if (item) URL.revokeObjectURL(item.previewUrl);
      return prev.filter((p) => p.id !== uploadId);
    });
  };

  const handleDragStart = (id: string) => setDragId(id);
  // The main photo is the first one: moving a photo to the front makes it the main one.
  const makeMain = (imgId: string) => {
    const sorted = [...images].sort((a, b) => a.display_order - b.display_order);
    const rest = sorted.filter((i) => i.id !== imgId);
    reorderMutation.mutate([imgId, ...rest.map((i) => i.id)].map((id, idx) => ({ id, display_order: idx })));
  };
  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const sorted = [...images].sort((a, b) => a.display_order - b.display_order);
    const fromIdx = sorted.findIndex((i) => i.id === dragId);
    const toIdx   = sorted.findIndex((i) => i.id === targetId);
    const reordered = [...sorted];
    const [moved] = reordered.splice(fromIdx, 1);
    reordered.splice(toIdx, 0, moved);
    const updates = reordered.map((img, idx) => ({ id: img.id, display_order: idx }));
    reorderMutation.mutate(updates);
    setDragId(null);
  };

  return (
    <div className="space-y-4">
      {/* Photo calibration — white balance + exposure from a grey-card frame */}
      <div className="flex flex-wrap items-center gap-3 px-3 py-2.5 rounded-lg border border-gray-200 bg-gray-50/70">
        <div className="flex-1 min-w-[220px] text-sm">
          {calibration ? (
            <>
              <span className="font-medium text-kb-charcoal">Photo calibration active</span>
              <span className="text-kb-muted">
                {' · '}{new Date(calibration.created_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                {' · '}{calibration.exposure_stops >= 0 ? '+' : ''}{calibration.exposure_stops.toFixed(2)} EV
                {' · '}gains {calibration.gain_r.toFixed(3)}/{calibration.gain_g.toFixed(3)}/{calibration.gain_b.toFixed(3)}
              </span>
            </>
          ) : (
            <span className="text-kb-muted">
              No photo calibration yet — images upload uncorrected. Shoot a grey card and upload it here.
            </span>
          )}
          {calibration && Math.abs(calibration.exposure_stops) > 0.75 && (
            <div className="text-xs mt-1 font-medium" style={{ color: '#b45309' }}>
              ⚠ {calibration.exposure_stops >= 0 ? '+' : ''}{calibration.exposure_stops.toFixed(2)} EV is a large correction.
              If your products were already correctly exposed this will blow out their highlights.
              Usually it means exposure was not locked between the card frame and the product frames.
            </div>
          )}
          {processGemini && calibration && (
            <div className="text-xs text-kb-muted mt-0.5">
              Not applied to Gemini-generated images — there was no camera to calibrate.
            </div>
          )}
        </div>
        <input
          ref={calFileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) calibrateMutation.mutate(f);
            e.target.value = '';
          }}
        />
        <button
          type="button"
          onClick={() => calFileRef.current?.click()}
          disabled={calibrateMutation.isPending}
          className="px-3 py-1.5 rounded-md border border-kb-teal/40 bg-white text-sm text-kb-teal font-medium hover:bg-kb-teal/5 disabled:opacity-50"
        >
          {calibrateMutation.isPending ? 'Measuring…' : calibration ? 'Re-calibrate' : 'Upload grey card'}
        </button>
        {calibration && (
          <button
            type="button"
            onClick={() => clearCalibrationMutation.mutate()}
            disabled={clearCalibrationMutation.isPending}
            className="px-3 py-1.5 rounded-md border border-gray-200 bg-white text-sm text-kb-muted hover:bg-gray-50 disabled:opacity-50"
          >
            {clearCalibrationMutation.isPending ? 'Turning off…' : 'Turn off'}
          </button>
        )}
      </div>

      {/* Two independent options. The stamp applies to any image; the Gemini
          cleanup only makes sense for generated source material. */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-sm text-kb-charcoal cursor-pointer select-none">
          <input
            type="checkbox"
            checked={brandStamp}
            onChange={(e) => setBrandStamp(e.target.checked)}
          />
          <span>Add Krishna's Bliss stamp</span>
        </label>
        <label className="flex items-center gap-2 text-sm text-kb-charcoal cursor-pointer select-none">
          <input
            type="checkbox"
            checked={processGemini}
            onChange={(e) => setProcessGemini(e.target.checked)}
          />
          <span>Gemini-generated image</span>
          <span className="text-xs text-kb-muted">(removes the AI sparkle — leave off for photographs)</span>
        </label>
      </div>

      {/* Dropzone */}
      <div
        {...getRootProps()}
        className={`border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-colors
          ${isDragActive ? 'border-kb-teal bg-teal-50' : 'border-gray-200 hover:border-kb-teal'}`}
      >
        <input {...getInputProps()} />
        <svg className="w-8 h-8 mx-auto text-kb-muted mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5"
            d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
        </svg>
        <p className="text-sm text-kb-charcoal font-medium">
          {isDragActive ? 'Drop images here…' : 'Drag & drop images here'}
        </p>
        <p className="text-xs text-kb-muted mt-1">JPG, PNG, WebP · Max {MAX_UPLOAD_MB}MB per file · Up to 10 images</p>
      </div>

      {/* Image grid (pending uploads first, then saved images) */}
      {(pending.length > 0 || images.length > 0) && (
        <div className="grid grid-cols-5 gap-3">
          {pending.map((p) => (
            <div
              key={p.id}
              className={`relative rounded-lg overflow-hidden border-2 aspect-square bg-gray-100
                ${p.status === 'failed' ? 'border-kb-error' : 'border-gray-200'}`}
            >
              <img
                src={p.previewUrl}
                alt={p.file.name}
                className="absolute inset-0 w-full h-full object-cover opacity-60"
              />
              {/* Progress / status overlay */}
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/30">
                {p.status === 'failed' ? (
                  <>
                    <span className="text-xs font-semibold text-white px-2 text-center leading-tight">
                      Failed
                    </span>
                    <button
                      type="button"
                      onClick={() => dismissFailed(p.id)}
                      className="mt-1 text-[10px] text-white underline"
                    >
                      Dismiss
                    </button>
                  </>
                ) : (
                  <>
                    {/* Circular progress */}
                    <svg className="w-10 h-10" viewBox="0 0 36 36">
                      <circle cx="18" cy="18" r="15" fill="none" stroke="rgba(255,255,255,0.3)" strokeWidth="3" />
                      <circle
                        cx="18" cy="18" r="15" fill="none" stroke="white" strokeWidth="3"
                        strokeDasharray={`${(p.progress / 100) * 94.25} 94.25`}
                        strokeLinecap="round"
                        transform="rotate(-90 18 18)"
                        style={{ transition: 'stroke-dasharray 0.2s linear' }}
                      />
                    </svg>
                    <span className="text-[10px] mt-1 text-white font-medium">
                      {p.status === 'processing' ? 'Processing…' : `${p.progress}%`}
                    </span>
                  </>
                )}
              </div>
            </div>
          ))}
          {[...images].sort((a, b) => a.display_order - b.display_order).map((img) => (
            <div key={img.id} className="space-y-1">
            <div
              draggable
              onDragStart={() => handleDragStart(img.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => handleDrop(img.id)}
              className={`relative group rounded-lg overflow-hidden border-2 cursor-grab aspect-square bg-gray-100
                ${img.is_primary ? 'border-kb-teal' : 'border-gray-200 hover:border-gray-300'}`}
            >
              {!failedImageIds.has(img.id) ? (
                <img
                  src={imageUrl(img.gcs_path)}
                  alt={img.alt_text ?? 'Product image'}
                  className="absolute inset-0 w-full h-full object-cover"
                  onError={() => {
                    setFailedImageIds((prev) => {
                      const next = new Set(prev);
                      next.add(img.id);
                      return next;
                    });
                  }}
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center bg-gray-100">
                  <svg className="w-6 h-6 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth="1.5"
                      d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                    />
                  </svg>
                </div>
              )}
              {img.is_primary ? (
                <span className="absolute top-1 left-1 text-xs px-1.5 py-0.5 rounded font-medium text-white"
                  style={{ background: 'var(--kb-teal)' }}>
                  Main photo
                </span>
              ) : (
                <button type="button" onClick={() => makeMain(img.id)} disabled={reorderMutation.isPending}
                  className="absolute bottom-1 left-1 right-1 text-xs px-1.5 py-1 rounded font-medium bg-white/95 text-kb-teal
                    opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity hover:bg-white">
                  Make main photo
                </button>
              )}
              <button
                onClick={() => {
                  if (confirm('Remove this image?')) deleteMutation.mutate(img.id);
                }}
                className="absolute top-1 right-1 w-5 h-5 rounded-full bg-white/90 text-kb-error
                  flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity text-xs"
              >
                ✕
              </button>
            </div>
            {productId && <AltTextInput productId={productId} image={img} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Main form component ───────────────────────────────────────────────────────
export default function ProductForm() {
  const { id }      = useParams<{ id: string }>();
  const navigate    = useNavigate();
  const queryClient = useQueryClient();
  // localProductId holds the ID assigned when an unsaved product is implicitly
  // saved as part of dropping the first image. Lets us continue rendering the
  // current form (and its pending-upload state) without a route remount.
  const [localProductId, setLocalProductId] = useState<string | null>(null);
  const effectiveProductId = id ?? localProductId;
  const isNew       = !effectiveProductId;

  const [activeTab, setActiveTab] = useState(0);
  // While on, the slug is made from the name (shown live, generated by the API
  // on save). On for new products and for drafts whose slug still matches their
  // name; editing the slug turns it off. Live products keep their URL.
  const [slugAuto, setSlugAuto] = useState(true);

  // Organisation state (separate from main form)
  const [selCategories,  setSelCategories]  = useState<string[]>([]);
  const [selTags,        setSelTags]        = useState<string[]>([]);
  const [selCollections, setSelCollections] = useState<string[]>([]);
  const [selBadges,      setSelBadges]      = useState<string[]>([]);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    getValues,
    trigger,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<FormData>({
    resolver: zodResolver(schema),
    shouldUnregister: false,
    defaultValues: {
      status: 'draft', gst_rate: 5, stock_qty: 0,
      low_stock_threshold: 0, oos_behavior: 'show_sold_out',
    },
  });

  // ── Load existing product ─────────────────────────────────────────────────
  const { data: productData, refetch: refetchProduct } = useQuery({
    queryKey: ['admin-product', effectiveProductId],
    queryFn: () => api.get(`/admin/products/${effectiveProductId}`).then((r) => r.data.data),
    enabled: !!effectiveProductId,
  });

  useEffect(() => {
    if (!productData) return;
    reset({
      name:               productData.name,
      sku:                productData.sku,
      short_desc:         productData.short_desc ?? '',
      description:        productData.description ?? '',
      care_instr:         productData.care_instr ?? '',
      mrp:                productData.mrp ?? null,
      sale_price:         productData.sale_price ?? null,
      cost_price:         productData.cost_price ?? null,
      gst_rate:           productData.gst_rate,
      hsn_code:           productData.hsn_code ?? '',
      stock_qty:          productData.stock_qty,
      low_stock_threshold: productData.low_stock_threshold,
      oos_behavior:       productData.oos_behavior,
      meta_title:         productData.meta_title ?? '',
      meta_desc:          productData.meta_desc ?? '',
      slug:               productData.slug,
      video_url:          productData.video_url ?? '',
      status:             productData.status,
    });
    setSelCategories(productData.categories?.map((c: {id: string}) => c.id) ?? []);
    setSelTags(productData.tags?.map((t: {id: string}) => t.id) ?? []);
    setSelCollections(productData.collections?.map((c: {id: string}) => c.id) ?? []);
    setSelBadges(productData.badges?.map((b: {id: string}) => b.id) ?? []);
    setSlugAuto(productData.status === 'draft' && slugFollowsName(productData.slug, productData.name));
  }, [productData, reset]);

  const watchedName = watch('name') ?? '';
  const shownSlug   = slugAuto ? (toSlug(watchedName) || 'product') : (watch('slug') ?? '');

  // Live discount calculation
  const mrp       = parseFloat(String(watch('mrp') ?? 0));
  const salePrice = parseFloat(String(watch('sale_price') ?? 0));
  const discount  = discountPct(mrp, salePrice);

  // ── Reference data ────────────────────────────────────────────────────────
  const { data: categoriesData } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get('/categories').then((r) => r.data.data),
  });
  const { data: tagsData } = useQuery({
    queryKey: ['tags'],
    queryFn: () => api.get('/tags').then((r) => r.data.data),
  });
  const { data: collectionsData } = useQuery({
    queryKey: ['collections'],
    queryFn: () => api.get('/collections').then((r) => r.data.data),
  });
  // Flat, with HSN codes: a product without its own code takes its category's.
  const { data: adminCategories = [] } = useQuery<Array<{ id: string; name: string; parent_id: string | null; hsn_code: string | null }>>({
    queryKey: ['admin-categories'],
    queryFn: () => api.get('/admin/categories').then((r) => r.data.data),
    staleTime: 5 * 60 * 1000,
  });
  /** The HSN code the chosen categories give, as the server picks it: a category's own before its parent's, a subcategory first. */
  const categoryHsn = (ids: string[]): { code: string; from: string } | null => {
    const byId = new Map(adminCategories.map((c) => [c.id, c]));
    const found = ids.map((id) => byId.get(id)).filter(Boolean).flatMap((c) => {
      const own = c!.hsn_code?.trim();
      const parent = c!.parent_id ? byId.get(c!.parent_id)?.hsn_code?.trim() : '';
      const code = own || parent;
      return code ? [{ code, from: c!.name, rank: (own ? 0 : 2) + (c!.parent_id ? 0 : 1) }] : [];
    });
    found.sort((a, b) => a.rank - b.rank || a.from.localeCompare(b.from));
    return found[0] ?? null;
  };
  const toggleCategory = (id: string) => {
    const next = selCategories.includes(id) ? selCategories.filter((x) => x !== id) : [...selCategories, id];
    setSelCategories(next);
    const got = categoryHsn(next);
    if (got && !String(getValues('hsn_code') ?? '').trim()) {
      setValue('hsn_code', got.code, { shouldDirty: true });
      toast.success(`HSN code ${got.code} filled in from ${got.from}`);
    }
  };

  const { data: badgesData = [] } = useQuery<Array<{ id: string; name: string; hex_color: string; text_color: string }>>({
    queryKey: ['admin-badges'],
    queryFn: () => api.get('/admin/badges').then((r) => r.data.data ?? []),
  });

  // Flatten category tree for checkbox list
  const flatCategories: Array<{ id: string; name: string; parent_id: string | null }> = [];
  if (Array.isArray(categoriesData)) {
    for (const parent of categoriesData) {
      flatCategories.push({ id: parent.id, name: parent.name, parent_id: null });
      if (Array.isArray(parent.children)) {
        for (const child of parent.children) {
          flatCategories.push({ id: child.id, name: child.name, parent_id: parent.id });
        }
      }
    }
  }

  // Build dynamic tag groups from API response { groupName: { label, is_filter, tags: [] } }
  const tagGroupEntries: Array<{ key: string; label: string; tags: Array<{ id: string; value: string }> }> =
    tagsData && typeof tagsData === 'object'
      ? Object.entries(tagsData as Record<string, { label: string; tags: Array<{ id: string; value: string }> }>)
          .map(([key, g]) => ({ key, label: g.label, tags: g.tags ?? [] }))
          .filter((g) => g.tags.length > 0)
      : [];
  const allTagItems = tagGroupEntries.flatMap((g) => g.tags);

  // ── Save ─────────────────────────────────────────────────────────────────
  // Core save logic — reused by manual submit and by the auto-save that fires
  // when the admin drops images onto an unsaved product.
  const saveProductCore = useCallback(async (data: FormData): Promise<string> => {
    let productId = effectiveProductId;
    // '' asks the API to make the slug from the name (and keep it unique).
    data = { ...data, slug: slugAuto ? '' : toSlug(data.slug ?? '') };
    if (!productId) {
      const res = await api.post('/admin/products', data);
      productId = res.data.data.id as string;
    } else {
      await api.put(`/admin/products/${productId}`, data);
    }
    await Promise.all([
      api.put(`/admin/products/${productId}/categories`,  { category_ids: selCategories }),
      api.put(`/admin/products/${productId}/tags`,        { tag_ids: selTags }),
      api.put(`/admin/products/${productId}/collections`, { collection_ids: selCollections }),
      api.put(`/admin/products/${productId}/badges`,      { badge_ids: selBadges }),
    ]);
    return productId!;
  }, [effectiveProductId, selCategories, selTags, selCollections, selBadges, slugAuto]);

  // "Save & add another": after saving, open an empty form for the next one.
  const addAnotherRef = useRef(false);

  const saveMutation = useMutation({
    mutationFn: saveProductCore,
    onSuccess: (productId) => {
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
      queryClient.invalidateQueries({ queryKey: ['admin-product', productId] });
      if (addAnotherRef.current) {
        addAnotherRef.current = false;
        toast.success('Saved. Now the next product.');
        // A full reload of the empty form: it starts clean, with no state
        // from the product just saved.
        window.location.assign('/products/new');
        return;
      }
      toast.success('Product saved!');
      // If we got here via the very first manual save of a brand-new product
      // (no URL id, no local id yet), promote the URL so refresh works.
      if (!id && !localProductId) navigate(`/products/${productId}/edit`);
    },
    onError: (err: unknown) => {
      const msg = apiError(err, 'Failed to save product');
      if (/MRP/.test(msg)) setActiveTab(FIELD_STEP.mrp);
      toast.error(msg);
    },
  });

  // ── Implicit save when dropping images onto an unsaved product ──────────
  const ensureProductId = useCallback(async (): Promise<string> => {
    if (effectiveProductId) return effectiveProductId;
    // Only the name is needed to save a draft (it makes the slug); price and
    // the rest can come later.
    const ok = await trigger(['name']);
    const parsed = schema.safeParse({ ...getValues(), status: 'draft' });
    if (!ok || !parsed.success) {
      const first = parsed.success ? null : parsed.error.issues[0];
      if (!ok) setActiveTab(0);
      else if (first) setActiveTab(FIELD_STEP[String(first.path[0])] ?? 0);
      toast.error(!ok ? 'Add the product name before uploading photos' : first?.message ?? 'Check the form');
      throw new Error('VALIDATION_FAILED');
    }
    try {
      const newId = await saveProductCore(parsed.data);
      setValue('status', 'draft');
      setLocalProductId(newId);
      // Update URL silently so a refresh lands on the edit route. We avoid
      // navigate() here because it would remount this component and lose the
      // in-flight upload state.
      window.history.replaceState(null, '', `/products/${newId}/edit`);
      queryClient.invalidateQueries({ queryKey: ['admin-products'] });
      toast.success('Draft saved — starting upload…');
      return newId;
    } catch (err) {
      toast.error(apiError(err, 'Failed to save product'));
      throw err;
    }
  }, [effectiveProductId, trigger, getValues, setValue, saveProductCore, queryClient]);

  // Leaving with unsaved changes asks first: closing or reloading the tab,
  // and links such as the sidebar's. (The browser's own Back button is not
  // covered.)
  const unsaved = isDirty && !saveMutation.isPending;
  useEffect(() => {
    if (!unsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
      if (a.origin !== window.location.origin || a.pathname === window.location.pathname) return;
      if (!window.confirm('Leave without saving your changes?')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [unsaved]);

  const currentStatus = watch('status');
  const shortDesc     = watch('short_desc') ?? '';
  const metaTitle     = watch('meta_title') ?? '';
  const metaDesc      = watch('meta_desc')  ?? '';
  const lastStep      = STEPS.length - 1;

  // A tick on the steps that have something in them.
  const imageCount = productData?.images?.length ?? 0;
  const stepDone = [
    !!watchedName.trim(),
    imageCount > 0,
    mrp > 0,
    Number(watch('stock_qty')) > 0,
    selCategories.length + selTags.length + selCollections.length + selBadges.length > 0,
    !!(metaTitle || metaDesc),
  ];

  const goNext = async () => {
    if (activeTab === 0 && !(await trigger(['name']))) {
      toast.error('Add the product name first');
      return;
    }
    setActiveTab((s) => Math.min(lastStep, s + 1));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const title = isNew ? 'New Product' : (productData?.name ?? 'Edit Product');

  return (
    <AdminLayout title={title}>
      <div className="max-w-3xl">

        {/* Steps: click any to jump there */}
        <ol className="flex items-center gap-1 mb-6 overflow-x-auto pb-1">
          {STEPS.map((step, i) => (
            <li key={step} className="flex items-center gap-1 flex-shrink-0">
              {i > 0 && <span className="w-4 h-px bg-gray-300" aria-hidden />}
              <button
                type="button"
                onClick={() => setActiveTab(i)}
                aria-current={activeTab === i ? 'step' : undefined}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-full text-sm font-medium whitespace-nowrap transition-colors ${
                  activeTab === i ? 'bg-kb-teal text-white' : 'text-kb-muted hover:text-kb-charcoal hover:bg-gray-100'
                }`}
              >
                <span className={`w-5 h-5 rounded-full flex items-center justify-center text-xs ${
                  activeTab === i ? 'bg-white/25' : stepDone[i] ? 'bg-kb-teal/15 text-kb-teal' : 'bg-gray-200 text-kb-muted'
                }`}>
                  {stepDone[i] && activeTab !== i ? '✓' : i + 1}
                </span>
                {step}
              </button>
            </li>
          ))}
        </ol>

        <form onSubmit={handleSubmit(
          (data) => {
            // Going live needs an HSN code: the product's own or its category's.
            if (data.status === 'active' && !String(data.hsn_code ?? '').trim()) {
              const fromCat = categoryHsn(selCategories);
              if (!fromCat) {
                setActiveTab(STEPS.indexOf('Price'));
                toast.error('Add the HSN code before making the product live');
                return;
              }
              data = { ...data, hsn_code: fromCat.code };
            }
            saveMutation.mutate(data);
          },
          (errs) => {
            // Jump to the step with the first error so it can be seen
            const firstErrorField = Object.keys(errs)[0];
            setActiveTab(FIELD_STEP[firstErrorField] ?? 0);
            const messages = Object.values(errs).map((e) => (e as { message?: string }).message).filter(Boolean);
            toast.error(messages[0] ?? 'Please fill in all required fields');
          }
        )}>
          {/* ── Tab 1: Basic Info ─────────────────────────────────────── */}
          <div className={activeTab === 0 ? '' : 'hidden'}>
            <div className="card p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-kb-charcoal mb-1">
                  Product Name <span className="text-kb-error">*</span>
                </label>
                <input type="text" {...register('name')} placeholder="e.g. Maheshwari Silk Unstitched Suit Set" />
                {errors.name && <p className="mt-1 text-xs text-kb-error">{errors.name.message}</p>}
              </div>

              <div>
                <label className="block text-sm font-medium text-kb-charcoal mb-1">
                  SKU
                  <span className="text-xs font-normal text-kb-muted ml-2">Leave blank to auto-generate</span>
                </label>
                <input type="text" {...register('sku')} placeholder="KB-MS-001" />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-kb-charcoal">
                    Short Description
                  </label>
                  <CharCount value={shortDesc} max={150} />
                </div>
                <textarea
                  {...register('short_desc')}
                  rows={2}
                  maxLength={150}
                  placeholder="A short note shown on the product page under the details, e.g. Bottom is 3 m, enough for a farshi salwar, sharara or gharara"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-kb-charcoal mb-1">
                  Full Description
                </label>
                <textarea
                  {...register('description')}
                  rows={6}
                  placeholder="Detailed product description — fabric origin, weave technique, what's included…"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-kb-charcoal mb-1">
                  Care Instructions
                </label>
                <textarea
                  {...register('care_instr')}
                  rows={2}
                  placeholder="e.g. Dry clean only. Store in a muslin bag."
                />
              </div>
            </div>
          </div>

          {/* ── Tab 2: Media ─────────────────────────────────────────── */}
          <div className={activeTab === 1 ? '' : 'hidden'}>
            <div className="card p-6 space-y-4">
              {isNew && (
                <p className="text-sm text-kb-muted">
                  Dropping photos saves the product as a draft so they can upload. Only the name is needed;
                  price and the rest can follow.
                </p>
              )}
              <ImageGrid
                productId={effectiveProductId}
                ensureProductId={ensureProductId}
                images={productData?.images ?? []}
                onRefresh={() => queryClient.invalidateQueries({ queryKey: ['admin-product', effectiveProductId] })}
              />

              <div>
                <label className="block text-sm font-medium text-kb-charcoal mb-1">
                  Video URL
                  <span className="text-xs font-normal text-kb-muted ml-2">YouTube or Vimeo</span>
                </label>
                <input type="text" {...register('video_url')} placeholder="https://youtube.com/watch?v=..." />
              </div>
            </div>
          </div>

          {/* ── Tab 3: Pricing ───────────────────────────────────────── */}
          <div className={activeTab === 2 ? '' : 'hidden'}>
            <div className="card p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-kb-charcoal mb-1">
                    MRP (₹)
                    <span className="text-xs font-normal text-kb-muted ml-2">needed to go live</span>
                  </label>
                  <input type="number" {...register('mrp')} min="0" step="0.01" placeholder="7500" />
                  {errors.mrp && <p className="mt-1 text-xs text-kb-error">{errors.mrp.message}</p>}
                </div>

                <div>
                  <label className="block text-sm font-medium text-kb-charcoal mb-1">
                    Sale Price (₹)
                    <span className="text-xs font-normal text-kb-muted ml-2">optional</span>
                  </label>
                  <input type="number" {...register('sale_price')} min="0" step="0.01" placeholder="6750" />
                  {salePrice > 0 && mrp > 0 && discount > 0 && (
                    <p className="mt-1 text-xs text-kb-success font-medium">
                      Showing {discount}% off to customers
                    </p>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-kb-charcoal mb-1">
                    Cost Price (₹)
                    <span className="text-xs font-normal text-kb-muted ml-2">internal only</span>
                  </label>
                  <input type="number" {...register('cost_price')} min="0" step="0.01" placeholder="3200" />
                  <p className="mt-1 text-xs text-kb-muted">Not shown to customers</p>
                </div>

                <div>
                  <label className="block text-sm font-medium text-kb-charcoal mb-1">GST Rate</label>
                  <select {...register('gst_rate')}>
                    <option value={5}>5%</option>
                    <option value={12}>12%</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-kb-charcoal mb-1">
                  HSN Code <span className="text-xs font-normal text-kb-muted">(for GST; needed to go live)</span>
                </label>
                <input type="text" list="hsn-options" inputMode="numeric" {...register('hsn_code')} placeholder="e.g. 5007" className="max-w-[200px]" />
                <HsnDatalist />
                <p className="mt-1 text-xs text-kb-muted">
                  {(() => {
                    const code = String(watch('hsn_code') ?? '').trim();
                    const fromCat = categoryHsn(selCategories);
                    if (code) return hsnLabel(code) ?? 'Your own code.';
                    if (fromCat) return `Will be ${fromCat.code} (${hsnLabel(fromCat.code) ?? fromCat.from}), from ${fromCat.from}.`;
                    return 'Pick from the list, or choose a category under Organise that has one.';
                  })()}
                </p>
              </div>

              {/* Price preview */}
              {mrp > 0 && (
                <div className="p-3 rounded-lg bg-gray-50 border border-gray-100">
                  <p className="text-xs text-kb-muted mb-1">Customer will see</p>
                  <div className="flex items-baseline gap-2">
                    {salePrice > 0 && salePrice < mrp ? (
                      <>
                        <span className="text-lg font-bold text-kb-gold">{formatINR(salePrice)}</span>
                        <span className="text-sm text-kb-muted line-through">{formatINR(mrp)}</span>
                        <span className="text-xs font-medium px-1.5 py-0.5 rounded"
                          style={{ background: 'rgba(200,151,26,0.12)', color: 'var(--kb-gold)' }}>
                          {discount}% off
                        </span>
                      </>
                    ) : (
                      <span className="text-lg font-bold text-kb-charcoal">{formatINR(mrp)}</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* ── Tab 4: Inventory ─────────────────────────────────────── */}
          <div className={activeTab === 3 ? '' : 'hidden'}>
            <div className="card p-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-kb-charcoal mb-1">
                    Stock Quantity
                  </label>
                  <input type="number" {...register('stock_qty')} min="0" placeholder="3" />
                </div>

                <div>
                  <label className="block text-sm font-medium text-kb-charcoal mb-1">
                    Low Stock Threshold
                  </label>
                  <input type="number" {...register('low_stock_threshold')} min="0" placeholder="0" />
                  <p className="mt-1 text-xs text-kb-muted">
                    The shop shows "Only N left" when stock is at or below this; 0 never shows it.
                    Needs "Only N left" labels on in Settings → Store.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-kb-charcoal mb-2">
                  When Out of Stock
                </label>
                <div className="space-y-2">
                  {([
                    { value: 'show_sold_out', label: 'Show as Sold Out (recommended)' },
                    { value: 'hide',          label: 'Hide from store' },
                  ] as const).map(({ value, label }) => (
                    <label key={value} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="radio"
                        value={value}
                        {...register('oos_behavior')}
                        className="text-kb-teal"
                      />
                      <span className="text-sm text-kb-charcoal">{label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ── Tab 5: Organisation ──────────────────────────────────── */}
          <div className={activeTab === 4 ? '' : 'hidden'}>
            <div className="card p-6 space-y-6">

              {/* Categories — recursive renderer (Department -> Family -> Type) */}
              <div>
                <h3 className="text-sm font-semibold text-kb-charcoal mb-2">Categories</h3>
                {!Array.isArray(categoriesData) || categoriesData.length === 0 ? (
                  <p className="text-sm text-kb-muted">No categories configured.</p>
                ) : (
                  <div className="space-y-1.5">
                    {(function renderCategoryTree(
                      nodes: Array<{ id: string; name: string; children?: typeof nodes }>,
                      depth: number,
                    ): React.ReactNode {
                      return nodes.map((node) => (
                        <div key={node.id} style={{ paddingLeft: depth * 16 }}>
                          <button
                            type="button"
                            onClick={() => toggleCategory(node.id)}
                            className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                              depth === 0 ? 'font-medium' : ''
                            } ${
                              selCategories.includes(node.id)
                                ? 'bg-kb-teal text-white border-kb-teal'
                                : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
                            }`}
                          >
                            {depth > 0 ? '↳ ' : ''}{node.name}
                          </button>
                          {node.children && node.children.length > 0 && (
                            <div className="mt-1 space-y-1">
                              {renderCategoryTree(node.children, depth + 1)}
                            </div>
                          )}
                        </div>
                      ));
                    })(categoriesData as Array<{ id: string; name: string; children?: typeof categoriesData }>, 0)}
                  </div>
                )}
              </div>

              {/* Tag groups */}
              {tagGroupEntries.map((group) => (
                <div key={group.key}>
                  <h3 className="text-sm font-semibold text-kb-charcoal mb-2">{group.label}</h3>
                  <div className="flex flex-wrap gap-1.5">
                    {group.tags.map((t: { id: string; value: string }) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelTags((prev) =>
                          prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )}
                        className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                          selTags.includes(t.id)
                            ? 'bg-kb-teal text-white border-kb-teal'
                            : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
                        }`}
                      >
                        {t.value}
                      </button>
                    ))}
                  </div>
                </div>
              ))}

              {/* Collections */}
              <div>
                <h3 className="text-sm font-semibold text-kb-charcoal mb-2">Collections</h3>
                {(Array.isArray(collectionsData) ? collectionsData : []).length === 0 ? (
                  <p className="text-sm text-kb-muted">No collections configured.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {(Array.isArray(collectionsData) ? collectionsData : []).map((c: { id: string; name: string }) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setSelCollections((prev) =>
                          prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                        )}
                        className={`px-2.5 py-1 rounded-full text-xs border transition-colors ${
                          selCollections.includes(c.id)
                            ? 'bg-kb-teal text-white border-kb-teal'
                            : 'bg-white text-kb-muted border-gray-200 hover:border-kb-teal hover:text-kb-teal'
                        }`}
                      >
                        {c.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Badges */}
              <div>
                <h3 className="text-sm font-semibold text-kb-charcoal mb-2">Badges</h3>
                {badgesData.length === 0 ? (
                  <p className="text-sm text-kb-muted">No badges configured. <a href="/badges" className="text-kb-teal hover:underline">Create one →</a></p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {badgesData.map((b) => {
                      const active = selBadges.includes(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setSelBadges((prev) =>
                            prev.includes(b.id) ? prev.filter((x) => x !== b.id) : [...prev, b.id]
                          )}
                          className="px-2.5 py-1 rounded-full text-xs border transition-all"
                          style={active
                            ? { backgroundColor: b.hex_color, color: b.text_color, borderColor: b.hex_color }
                            : { backgroundColor: 'white', color: '#6B7280', borderColor: '#E5E7EB' }
                          }
                        >
                          {b.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

            </div>
          </div>

          {/* ── Tab 6: SEO ───────────────────────────────────────────── */}
          <div className={activeTab === 5 ? '' : 'hidden'}>
            <div className="card p-6 space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-kb-charcoal">Meta Title</label>
                  <CharCount value={metaTitle} max={60} />
                </div>
                <input
                  type="text"
                  {...register('meta_title')}
                  maxLength={60}
                  placeholder={watch('name') ?? 'Product title for search engines'}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-kb-charcoal">Meta Description</label>
                  <CharCount value={metaDesc} max={160} />
                </div>
                <textarea
                  {...register('meta_desc')}
                  rows={3}
                  maxLength={160}
                  placeholder={shortDesc || 'Description for search engine results…'}
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-kb-charcoal">Link (URL slug)</label>
                  {!slugAuto && (
                    <button
                      type="button"
                      onClick={() => { setSlugAuto(true); setValue('slug', '', { shouldDirty: true }); }}
                      className="text-xs font-medium text-kb-teal hover:underline"
                    >
                      Make it from the name
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={shownSlug}
                  onChange={(e) => {
                    setSlugAuto(false);
                    setValue('slug', e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'), { shouldDirty: true });
                  }}
                  placeholder="product-link"
                />
                <div className="mt-1 text-xs text-kb-muted font-mono bg-gray-50 px-2 py-1.5 rounded border border-gray-100">
                  krishnasbliss.com/product/{shownSlug || '…'}
                </div>
                <p className="mt-1 text-xs text-kb-muted">
                  {slugAuto
                    ? 'Made from the product name and follows it as you rename. Type here to set your own.'
                    : 'Set by hand. If another product already has it, -2 is added.'}
                </p>
                {!isNew && productData?.status === 'active' && (
                  <p className="mt-1 text-xs text-kb-amber">
                    ⚠ This product is live: changing its link breaks links already shared.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* ── Sticky footer ────────────────────────────────────────────── */}
          <div className="sticky bottom-0 flex items-center justify-between mt-6 px-6 py-3 bg-white rounded-lg border border-gray-100 shadow-sm gap-4">
            <button
              type="button"
              onClick={() => {
                if (isDirty && !confirm('Leave without saving your changes?')) return;
                navigate('/products');
              }}
              className="text-sm text-kb-muted hover:text-kb-charcoal flex-shrink-0"
            >
              ← Products
            </button>

            {/* Status pills */}
            <div className="flex items-center gap-1 rounded-lg border border-gray-200 p-0.5 bg-gray-50">
              {(['draft', 'active', 'archived'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setValue('status', s, { shouldDirty: true })}
                  className={`px-3 py-1 rounded-md text-xs font-medium capitalize transition-colors ${
                    currentStatus === s
                      ? s === 'active'
                        ? 'bg-green-600 text-white shadow-sm'
                        : s === 'archived'
                          ? 'bg-gray-500 text-white shadow-sm'
                          : 'bg-amber-500 text-white shadow-sm'
                      : 'text-kb-muted hover:text-kb-charcoal'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {isDirty && !saveMutation.isPending && (
                <span className="text-xs text-kb-amber hidden sm:inline">Unsaved changes</span>
              )}
              {activeTab > 0 && (
                <button type="button" onClick={() => setActiveTab((s) => s - 1)} className="btn-secondary">
                  Back
                </button>
              )}
              {activeTab < lastStep && (
                <button type="button" onClick={goNext} className="btn-secondary">
                  Next: {STEPS[activeTab + 1]} →
                </button>
              )}
              {!id && (
                <button
                  type="submit"
                  disabled={saveMutation.isPending}
                  onClick={() => { addAnotherRef.current = true; }}
                  className="btn-secondary"
                  title="Save this product and start the next one"
                >
                  Save &amp; add another
                </button>
              )}
              <button
                type="submit"
                disabled={saveMutation.isPending}
                onClick={() => { addAnotherRef.current = false; }}
                className="btn-primary"
              >
                {saveMutation.isPending ? (
                  <>
                    <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    Saving…
                  </>
                ) : (
                  isNew ? (currentStatus === 'active' ? 'Save & publish' : 'Save draft') : 'Save'
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

    </AdminLayout>
  );
}
