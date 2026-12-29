import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useDropzone } from 'react-dropzone';
import toast from 'react-hot-toast';
import AdminLayout from '../../components/Layout/AdminLayout';
import { api } from '../../lib/api';
import { toSlug } from '../../lib/slug';
import { type FabricGuide, guideImageUrl, guideUrl } from './shared';

// The editable fields, as the API takes them.
interface Draft {
  name: string;
  slug: string;
  tagline: string;
  origin: string;
  feel: string;
  drape: string;
  why_it_stands_out: string;
  best_for: string[];
  care: string[];
  styling_notes: string[];
  is_active: boolean;
}

const EMPTY: Draft = {
  name: '', slug: '', tagline: '', origin: '', feel: '', drape: '', why_it_stands_out: '',
  best_for: [''], care: [''], styling_notes: [''], is_active: true,
};

function toDraft(g: FabricGuide): Draft {
  const list = (a: string[]) => (a.length ? [...a] : ['']);
  return {
    name: g.name, slug: g.slug, tagline: g.tagline, origin: g.origin, feel: g.feel, drape: g.drape,
    why_it_stands_out: g.why_it_stands_out, best_for: list(g.best_for), care: list(g.care),
    styling_notes: list(g.styling_notes), is_active: g.is_active,
  };
}

const clean = (d: Draft) => ({
  ...d,
  best_for: d.best_for.map((x) => x.trim()).filter(Boolean),
  care: d.care.map((x) => x.trim()).filter(Boolean),
  styling_notes: d.styling_notes.map((x) => x.trim()).filter(Boolean),
});

// ── Pieces ────────────────────────────────────────────────────────────────────

function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium text-kb-charcoal mb-1">{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs text-kb-error">{error}</p> : hint && <p className="mt-1 text-xs text-kb-muted">{hint}</p>}
    </div>
  );
}

/** A list of short lines, one input each. */
function ListEditor({ label, hint, items, onChange, placeholder }: {
  label: string; hint?: string; items: string[]; onChange: (items: string[]) => void; placeholder: string;
}) {
  const set = (i: number, v: string) => onChange(items.map((x, j) => (j === i ? v : x)));
  return (
    <Field label={label} hint={hint}>
      <div className="space-y-2">
        {items.map((item, i) => (
          <div key={i} className="flex gap-2">
            <input value={item} onChange={(e) => set(i, e.target.value)} placeholder={placeholder}
              aria-label={`${label}, line ${i + 1}`}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); onChange([...items.slice(0, i + 1), '', ...items.slice(i + 1)]); }
              }} />
            <button type="button" aria-label={`Remove line ${i + 1}`}
              onClick={() => onChange(items.length > 1 ? items.filter((_, j) => j !== i) : [''])}
              className="px-2 text-kb-muted hover:text-kb-error">×</button>
          </div>
        ))}
        <button type="button" onClick={() => onChange([...items, ''])} className="text-sm text-kb-teal hover:underline">
          + Add a line
        </button>
      </div>
    </Field>
  );
}

/** The guide's picture: uploads at once for a saved guide, after the first save for a new one. */
function PicturePicker({ guide, pending, onPending }: {
  guide: FabricGuide | null; pending: File | null; onPending: (f: File | null) => void;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const pendingUrl = useMemo(() => (pending ? URL.createObjectURL(pending) : null), [pending]);
  useEffect(() => () => { if (pendingUrl) URL.revokeObjectURL(pendingUrl); }, [pendingUrl]);
  const shown = pendingUrl ?? guideImageUrl(guide?.image);

  const upload = async (file: File) => {
    if (!guide) { onPending(file); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('image', file);
      await api.post(`/admin/fabric-guides/${guide.id}/image`, fd);
      toast.success('Picture saved');
      queryClient.invalidateQueries({ queryKey: ['admin-fabric-guides'] });
      queryClient.invalidateQueries({ queryKey: ['admin-fabric-guide', guide.id] });
    } catch {
      toast.error('Could not upload the picture');
    } finally { setBusy(false); }
  };

  const remove = async () => {
    if (!guide) { onPending(null); return; }
    if (!confirm('Remove this picture from the guide?')) return;
    setBusy(true);
    try {
      await api.delete(`/admin/fabric-guides/${guide.id}/image`);
      queryClient.invalidateQueries({ queryKey: ['admin-fabric-guides'] });
      queryClient.invalidateQueries({ queryKey: ['admin-fabric-guide', guide.id] });
    } catch { toast.error('Could not remove the picture'); } finally { setBusy(false); }
  };

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    accept: { 'image/*': [] }, multiple: false, disabled: busy,
    onDrop: (files) => { if (files[0]) void upload(files[0]); },
  });

  return (
    <Field label="Picture" hint="A close-up of the weave, landscape (3:2). Shown at the top of the guide and on its card at /fabrics.">
      <div {...getRootProps()}
        className={`relative aspect-[3/2] rounded-lg border-2 border-dashed overflow-hidden cursor-pointer grid place-items-center
          ${isDragActive ? 'border-kb-teal bg-kb-teal/5' : 'border-gray-200 hover:border-kb-teal/50 bg-gray-50'}`}>
        <input {...getInputProps()} aria-label="Choose a picture" />
        {shown ? (
          <img src={shown} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          <p className="text-sm text-kb-muted px-4 text-center">Drop a picture here, or click to choose one</p>
        )}
        {busy && <div className="absolute inset-0 bg-white/70 grid place-items-center text-sm">Working…</div>}
      </div>
      {shown && (
        <div className="mt-2 flex gap-4 text-sm">
          <button type="button" onClick={remove} disabled={busy} className="text-kb-error hover:underline">Remove picture</button>
          {pending && <span className="text-kb-muted">Uploads when you save</span>}
        </div>
      )}
    </Field>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function GuideForm() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const isNew = !id;

  const { data: guide, isLoading, isError } = useQuery<FabricGuide>({
    queryKey: ['admin-fabric-guide', id],
    queryFn: () => api.get(`/admin/fabric-guides/${id}`).then((r) => r.data.data),
    enabled: !isNew,
  });

  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [saved, setSaved] = useState<Draft>(EMPTY);
  const [slugTouched, setSlugTouched] = useState(false);
  const [pendingImage, setPendingImage] = useState<File | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const loadedFor = useRef<string | null>(null);

  // Fill the form once per guide (not on every refetch, which would wipe edits).
  useEffect(() => {
    if (guide && loadedFor.current !== guide.id) {
      loadedFor.current = guide.id;
      setDraft(toDraft(guide)); setSaved(toDraft(guide)); setSlugTouched(true);
    }
  }, [guide]);

  const dirty = JSON.stringify(clean(draft)) !== JSON.stringify(clean(saved)) || pendingImage != null;

  // Warn before leaving with unsaved changes: closing the tab, or a link in the admin.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || new URL(a.href).origin !== window.location.origin) return;
      if (!confirm('Leave without saving your changes to this guide?')) { e.preventDefault(); e.stopPropagation(); }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    document.addEventListener('click', onClick, true);
    return () => { window.removeEventListener('beforeunload', onBeforeUnload); document.removeEventListener('click', onClick, true); };
  }, [dirty]);

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setDraft((d) => {
      const next = { ...d, [key]: value };
      if (key === 'name' && !slugTouched) next.slug = toSlug(value as string);
      return next;
    });
    setErrors((e) => ({ ...e, [key]: '' }));
  };

  const save = useMutation({
    mutationFn: async () => {
      const body = clean(draft);
      const res = isNew
        ? await api.post('/admin/fabric-guides', body)
        : await api.put(`/admin/fabric-guides/${id}`, body);
      const savedGuide = res.data.data as FabricGuide;
      if (pendingImage) {
        const fd = new FormData();
        fd.append('image', pendingImage);
        try { await api.post(`/admin/fabric-guides/${savedGuide.id}/image`, fd); }
        catch { toast.error('The guide is saved, but its picture did not upload. Try it again.'); }
      }
      return savedGuide;
    },
    onSuccess: (g) => {
      toast.success(isNew ? `${g.name} added` : 'Saved');
      setPendingImage(null);
      setSaved(draft);
      queryClient.invalidateQueries({ queryKey: ['admin-fabric-guides'] });
      queryClient.invalidateQueries({ queryKey: ['admin-fabric-guide', g.id] });
      if (isNew) {
        loadedFor.current = null;
        // Let the dirty check clear before moving on, so no leave warning shows.
        setTimeout(() => navigate(`/fabric-guides/${g.id}/edit`, { replace: true }), 0);
      }
    },
    onError: (err: unknown) => {
      const e = (err as { response?: { data?: { error?: { message?: string; code?: string; fields?: Array<{ field: string; message: string }> } } } })
        .response?.data?.error;
      if (e?.code === 'SLUG_TAKEN') setErrors({ slug: e.message ?? 'Already used' });
      else if (e?.fields) setErrors(Object.fromEntries(e.fields.map((f) => [f.field, f.message])));
      toast.error(e?.message ?? 'Could not save the guide');
    },
  });

  const remove = useMutation({
    mutationFn: () => api.delete(`/admin/fabric-guides/${id}`),
    onSuccess: () => {
      toast.success('Guide deleted');
      setSaved(draft); setPendingImage(null);
      queryClient.invalidateQueries({ queryKey: ['admin-fabric-guides'] });
      setTimeout(() => navigate('/fabric-guides'), 0);
    },
    onError: () => toast.error('Could not delete the guide'),
  });

  if (!isNew && isLoading) {
    return <AdminLayout title="Fabric guide"><div className="card p-10 text-center text-kb-muted">Loading…</div></AdminLayout>;
  }
  if (!isNew && (isError || !guide)) {
    return (
      <AdminLayout title="Fabric guide">
        <div className="card p-10 text-center text-kb-muted">
          This guide no longer exists. <Link to="/fabric-guides" className="text-kb-teal hover:underline">Back to the guides</Link>
        </div>
      </AdminLayout>
    );
  }

  const cats = guide?.categories ?? [];
  const slugChanged = !isNew && guide && draft.slug !== guide.slug;

  return (
    <AdminLayout
      title={isNew ? 'New fabric guide' : draft.name || 'Fabric guide'}
      action={
        <div className="flex items-center gap-3">
          {!isNew && guide?.is_active && (
            <a href={guideUrl(guide.slug)} target="_blank" rel="noreferrer" className="btn-secondary">View on site ↗</a>
          )}
          <button type="button" className="btn-primary" disabled={save.isPending || (!isNew && !dirty)} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : isNew ? 'Add guide' : 'Save changes'}
          </button>
        </div>
      }
    >
      <Link to="/fabric-guides" className="inline-block mb-4 text-sm text-kb-muted hover:text-kb-teal">← All fabric guides</Link>

      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }} className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <div className="card p-6 space-y-4">
            <Field label="Fabric name" error={errors.name}>
              <input value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Maheshwari Silk" required />
            </Field>
            <Field label="Web address" error={errors.slug}
              hint={slugChanged
                ? 'Changing this moves the guide to a new address; links to the old one will stop working.'
                : `krishnasbliss.com/fabrics/${draft.slug || '…'}`}>
              <input value={draft.slug} placeholder="maheshwari-silk"
                onChange={(e) => { setSlugTouched(true); set('slug', e.target.value.toLowerCase()); }} />
            </Field>
            <Field label="Tagline" hint="One line under the name, also on its card at /fabrics." error={errors.tagline}>
              <input value={draft.tagline} onChange={(e) => set('tagline', e.target.value)}
                placeholder="Light, lustrous, and easy to wear from day celebrations to elegant evenings." />
            </Field>
          </div>

          <div className="card p-6 space-y-4">
            <Field label="Origin" error={errors.origin}>
              <input value={draft.origin} onChange={(e) => set('origin', e.target.value)} placeholder="Maheshwar, Madhya Pradesh" />
            </Field>
            <Field label="How it feels" error={errors.feel}>
              <textarea rows={2} value={draft.feel} onChange={(e) => set('feel', e.target.value)} />
            </Field>
            <Field label="How it drapes" error={errors.drape}>
              <textarea rows={2} value={draft.drape} onChange={(e) => set('drape', e.target.value)} />
            </Field>
            <Field label="Why it stands out" hint="Also shown on the product page, under the fabric." error={errors.why_it_stands_out}>
              <textarea rows={4} value={draft.why_it_stands_out} onChange={(e) => set('why_it_stands_out', e.target.value)} />
            </Field>
          </div>

          <div className="card p-6 space-y-6">
            <ListEditor label="Best for" items={draft.best_for} onChange={(v) => set('best_for', v)} placeholder="Festive daywear"
              hint="Short occasions. Enter adds a line." />
            <ListEditor label="Care" items={draft.care} onChange={(v) => set('care', v)} placeholder="Dry clean preferred" />
            <ListEditor label="Styling notes" items={draft.styling_notes} onChange={(v) => set('styling_notes', v)}
              placeholder="Pairs beautifully with heritage jewellery" />
          </div>
        </div>

        <div className="space-y-6">
          <div className="card p-6 space-y-4">
            <label className="flex items-start gap-3">
              <input type="checkbox" className="rounded mt-0.5" checked={draft.is_active}
                onChange={(e) => set('is_active', e.target.checked)} />
              <span>
                <span className="block text-sm font-medium text-kb-charcoal">Live on the site</span>
                <span className="block text-xs text-kb-muted">Hidden guides keep everything, but have no page and no links.</span>
              </span>
            </label>
          </div>

          <div className="card p-6">
            <PicturePicker guide={guide ?? null} pending={pendingImage} onPending={setPendingImage} />
          </div>

          <div className="card p-6">
            <p className="text-sm font-medium text-kb-charcoal mb-1">Shows on products in</p>
            {isNew ? (
              <p className="text-xs text-kb-muted">
                Any category named “{draft.name || '…'}” or with the address “{draft.slug || '…'}”. You'll see which once it's saved.
              </p>
            ) : cats.length > 0 ? (
              <ul className="text-sm space-y-1">
                {cats.map((c) => (
                  <li key={c.id}>{c.name} <span className="text-kb-muted">· {c.live_products} live product{c.live_products === 1 ? '' : 's'}</span></li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-amber-700">
                No category is named “{guide?.name}” or uses the address “{guide?.slug}”, so this guide won't show on any
                product page. Give the guide the same name as the category to link them.
              </p>
            )}
          </div>

          {!isNew && (
            <div className="text-right">
              <button type="button" disabled={remove.isPending}
                onClick={() => { if (confirm(`Delete the ${guide?.name} guide for good? Its page will stop working.`)) remove.mutate(); }}
                className="text-sm text-kb-error hover:underline disabled:opacity-50">
                Delete this guide…
              </button>
            </div>
          )}
        </div>
      </form>
    </AdminLayout>
  );
}
