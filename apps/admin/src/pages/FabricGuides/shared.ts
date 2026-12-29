import { SITE_ORIGIN, imageUrl } from '../../lib/api';

export interface LinkedCategory {
  id: string;
  name: string;
  slug: string;
  live_products: number;
}

export interface FabricGuide {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  origin: string;
  feel: string;
  drape: string;
  best_for: string[];
  why_it_stands_out: string;
  care: string[];
  styling_notes: string[];
  image: string | null;
  is_active: boolean;
  display_order: number;
  /** Categories whose name or address matches the guide: where it shows. */
  categories?: LinkedCategory[];
}

/**
 * The first guides' pictures are in the storefront's public folder
 * (/fabrics/*.jpg); uploaded ones are served by the API under /uploads.
 */
export function guideImageUrl(path: string | null | undefined): string {
  if (!path) return '';
  return path.startsWith('/fabrics/') ? `${SITE_ORIGIN}${path}` : imageUrl(path);
}

export const guideUrl = (slug: string) => `${SITE_ORIGIN}/fabrics/${slug}`;
