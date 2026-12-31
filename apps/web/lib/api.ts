import axios from 'axios';

// ── Types ──────────────────────────────────────────────────────────────────────

export interface ProductImage {
  id: string;
  gcs_path: string;
  alt_text: string | null;
  display_order?: number;
  is_primary?: boolean;
}

export interface TagItem {
  id: string;
  group_name: string;
  value: string;
  hex_color: string | null;
  /** Live products with this tag (from /api/tags). */
  product_count?: number;
}

export type BannerHeight = 'sm' | 'md' | 'lg' | 'xl';

export const BANNER_HEIGHT_PX: Record<BannerHeight, number> = {
  sm: 180,
  md: 360,
  lg: 500,
  xl: 650,
};

export interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  parent_id: string | null;
  description?: string | null;
  banner_img?:    string | null;
  banner_height?: BannerHeight;
  nav_order?: number;
  is_active?: boolean;
  /** Live products in this category or its subcategories (from /api/categories). */
  product_count?: number;
  children?: CategoryItem[];
}

export interface BadgeItem {
  id: string;
  name: string;
  hex_color: string;
  text_color: string;
  product_count?: number;
}

export interface ProductListItem {
  id: string;
  name: string;
  slug: string;
  sku: string;
  short_desc: string | null;
  mrp: number;
  sale_price: number | null;
  gst_rate: number;
  stock_qty: number;
  low_stock_threshold?: number;
  status: string;
  primary_image: ProductImage | null;
  second_image:  ProductImage | null;
  tags: TagItem[];
  badges: BadgeItem[];
  created_at: string;
}

export interface ProductDetail {
  id: string;
  name: string;
  slug: string;
  sku: string;
  short_desc:  string | null;
  description: string | null;
  care_instr:  string | null;
  mrp:         number;
  sale_price:  number | null;
  gst_rate:    number;
  hsn_code:    string | null;
  stock_qty:   number;
  low_stock_threshold: number;
  oos_behavior: string;
  video_url:   string | null;
  meta_title:  string | null;
  meta_desc:   string | null;
  status:      string;
  images:      ProductImage[];
  tags:        Record<string, TagItem[]>;
  badges:      BadgeItem[];
  categories:  CategoryItem[];
  related_similar: ProductListItem[];
  related_look:    ProductListItem[];
}

export interface PublicSettings {
  /** Exchange wording from Admin → Settings → Exchange, filled in. */
  exchange_text?: import('@/components/ui/ExchangePolicyContent').ExchangeText;
  store_name?: string;
  whatsapp_number?: string;
  exchange_window_days?: string;
  zone_a_rate?: string;
  zone_b_rate?: string;
  zone_a_free_above?: string;
  zone_b_free_above?: string;
  exchange_active?: string;
  support_email?: string;
  ga_tag?: string;
  low_stock_labels?: boolean;
  motion_enabled?: boolean;
  motion_zoom_pct?: number;
  motion_seconds?: number;
  motion_speedup?: string;
  motion_single_hold?: number;
  motion_multi_hold?: number;
  motion_once_multi?: boolean;
  motion_once_single?: boolean;
}

export interface CartItem {
  id:           string;
  productId:    string;
  name:         string;
  slug:         string;
  sku:          string;
  mrp:          number;
  salePrice:    number | null;
  primaryImage: string | null;
  stockQty:     number;
  quantity:     number;
  maxQty:       number;
}

export interface CouponSnapshot {
  code:            string;
  type:            string;
  discount_amount: number;
  description?:   string;
}

export interface CartData {
  sessionId:  string;
  customerId: string | null;
  items:      CartItem[];
  couponCode: string | null;
  couponData: CouponSnapshot | null;
  pincode:    string | null;
  zone:       'A' | 'B' | null;
  updatedAt:  string;
}

export interface CartTotals {
  /** GST-INCLUSIVE — what customers see as the line-items sum */
  subtotal:       number;
  discountAmount: number;
  shipping:       number;
  /** GST already included in `subtotal` (informational, NOT added to total) */
  gst:            number;
  /** subtotal − discount + shipping. GST is part of subtotal, not added again. */
  total:          number;
}

export interface ApiMeta {
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface Customer {
  id:             string;
  email:          string | null;
  name:           string;
  phone:          string | null;
  phone_verified: boolean;
  total_orders:   number;
  lifetime_value: string;
  has_password?:  boolean;
  created_at:     string;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const DEFAULT_API_ORIGIN = 'http://localhost:3001';
const API_ORIGIN =
  process.env.NEXT_PUBLIC_API_ORIGIN ??
  process.env.API_ORIGIN ??
  DEFAULT_API_ORIGIN;

// Server-side fetches (SSR/SSG) must use SERVER_API_ORIGIN, which defaults to
// localhost so builds never reach the public hostname. API_ORIGIN is intentionally
// NOT in the fallback chain — .env.production sets it to the public host.
const SERVER_API_ORIGIN =
  process.env.SERVER_API_ORIGIN ??
  DEFAULT_API_ORIGIN;

/** Convert a DB gcs_path to a displayable URL. */
/**
 * Resolve a stored image path to a URL.
 *
 * Uploads produce two WebP variants — `<uuid>.webp` for the product gallery
 * (1440px wide) and `<uuid>-tile.webp` for grid cards and thumbnails (600px).
 * Next's image optimiser is disabled for RAM reasons, so the file we request
 * IS the file the browser downloads: asking for the tile in a grid is the
 * difference between ~8MB and ~1MB across a 20-product page.
 *
 * Images predating the tile variant, and any non-WebP legacy upload, fall back
 * to the full file.
 */
export function imageUrl(
  gcsPath: string | null | undefined,
  variant: 'full' | 'tile' = 'full',
): string {
  if (!gcsPath) return '';
  const withVariant = variant === 'tile' && gcsPath.endsWith('.webp')
    ? gcsPath.replace(/\.webp$/, '-tile.webp')
    : gcsPath;
  if (withVariant.startsWith('http://') || withVariant.startsWith('https://')) return withVariant;
  if (withVariant.startsWith('/uploads/')) return `${API_ORIGIN}${withVariant}`;
  if (withVariant.startsWith('uploads/')) return `${API_ORIGIN}/${withVariant}`;
  // Local dev path like /tmp/kb_uploads/uuid.jpg
  const filename = withVariant.split('/').pop() ?? '';
  return `${API_ORIGIN}/uploads/${filename}`;
}

/** Format a number as Indian rupees: ₹1,23,456 */
export function formatINR(n: number | string): string {
  // Postgres numeric columns arrive as strings ("3850.00"); a string's
  // toLocaleString returns it unchanged, so convert first: ₹3,850.
  const v = Number(n);
  if (!Number.isFinite(v)) return '₹' + String(n);
  return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

/** Discount percentage, rounded */
export function discountPct(mrp: number, salePrice: number): number {
  if (mrp <= 0) return 0;
  return Math.round(((mrp - salePrice) / mrp) * 100);
}

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

/**
 * lowAt: the product's low_stock_threshold when "Only N left" labels are on
 * (Settings > Store, low_stock_labels), else 0. At 0 a product in stock is
 * never low: most pieces are one of a kind, and "Only 1 left" on all of them
 * would only look odd.
 */
export function getStockStatus(qty: number, lowAt = 0): StockStatus {
  if (qty <= 0) return 'out_of_stock';
  if (qty <= lowAt) return 'low_stock';
  return 'in_stock';
}

/** The number at or below which a product shows "Only N left". */
export function lowStockAt(threshold: number | null | undefined, labelsOn: unknown): number {
  return labelsOn === true ? Math.max(0, Number(threshold) || 0) : 0;
}

// ── Server-side fetch helpers ──────────────────────────────────────────────────

// During `next build`, NEXT_PHASE is set to 'phase-production-build'.
// The API server is not running locally at that point, so we skip all
// network calls entirely. Callers' .catch() / try-catch handle the thrown
// error, and because we never touch fetch() there are no ECONNREFUSED logs.
const IS_BUILD_PHASE = process.env.NEXT_PHASE === 'phase-production-build';

/** Fetch with ISR revalidation (default 1 hour) */
export async function serverFetch<T>(
  path: string,
  options: { revalidate?: number; noStore?: boolean } = {}
): Promise<T> {
  if (IS_BUILD_PHASE) throw new Error(`build-skip: ${path}`);

  const url = `${SERVER_API_ORIGIN}${path}`;
  const nextOpts = options.noStore
    ? { cache: 'no-store' as const }
    : { next: { revalidate: options.revalidate ?? 3600 } };

  const res = await fetch(url, nextOpts);
  if (!res.ok) throw new Error(`API ${res.status}: ${path}`);
  const json = await res.json();
  return json.data ?? json;
}

/** Fetch a list (returns { data, meta }). Never throws — returns empty data on any error. */
export async function serverFetchList<T>(
  path: string,
  options: { revalidate?: number; noStore?: boolean } = {}
): Promise<{ data: T[]; meta: ApiMeta }> {
  const EMPTY = { data: [] as T[], meta: { total: 0, page: 1, limit: 24, pages: 0 } };
  if (IS_BUILD_PHASE) return EMPTY;

  const url = `${SERVER_API_ORIGIN}${path}`;
  const nextOpts = options.noStore
    ? { cache: 'no-store' as const }
    : { next: { revalidate: options.revalidate ?? 3600 } };

  try {
    const res = await fetch(url, nextOpts);
    if (!res.ok) return EMPTY;
    return res.json();
  } catch {
    return EMPTY;
  }
}

// ── Client-side axios instance ─────────────────────────────────────────────────

export const apiClient = axios.create({
  baseURL:         '/api',
  withCredentials: true,
});

// Attach customer JWT if present in localStorage
if (typeof window !== 'undefined') {
  apiClient.interceptors.request.use((config) => {
    const token = localStorage.getItem('kb_customer_token');
    if (token) {
      config.headers = config.headers ?? {};
      config.headers['Authorization'] = `Bearer ${token}`;
    }
    return config;
  });
}
