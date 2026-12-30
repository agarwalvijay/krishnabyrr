import Image from 'next/image';
import Link from 'next/link';

/** "Shop by fabric" section: { heading, subheading?, fabrics?: guide slugs, empty for all }. */
export interface FabricTilesPayload {
  heading?: string;
  subheading?: string;
  fabrics?: string[];
}

/** "Shop by occasion" section: one tile per tag, in this order. */
export interface OccasionTilesPayload {
  heading?: string;
  subheading?: string;
  tiles?: Array<{ tag_id: string; label?: string; image?: string | null }>;
}

/** A tile ready to show: the page works out the link, picture and count. */
export interface Tile {
  key: string;
  label: string;
  href: string;
  /** Ready-to-use picture address; without one the tile shows its initial. */
  image?: string;
  count: number;
}

function pieces(n: number) {
  return `${n} ${n === 1 ? 'piece' : 'pieces'}`;
}

function Heading({ heading, subheading }: { heading: string; subheading?: string }) {
  return (
    <div className="text-center mb-10">
      <h2 className="font-display text-3xl font-semibold text-kb-charcoal">{heading}</h2>
      {subheading && <p className="mt-2 text-sm text-kb-muted max-w-xl mx-auto">{subheading}</p>}
    </div>
  );
}

/** Round close-ups of each weave, like swatches on a table. */
export function FabricTiles({ payload, tiles }: { payload: FabricTilesPayload; tiles: Tile[] }) {
  if (tiles.length === 0) return null;
  return (
    <section className="bg-kb-cream/60 border-y border-kb-cream">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <Heading heading={payload.heading || 'Shop by fabric'} subheading={payload.subheading} />
        <ul className="flex flex-wrap justify-center gap-x-6 gap-y-8 sm:gap-x-10">
          {tiles.map((t) => (
            <li key={t.key} className="w-[calc(33.333%-1rem)] sm:w-32 lg:w-36">
              <Link href={t.href} className="group block text-center">
                <span className="relative block aspect-square rounded-full overflow-hidden bg-white ring-1 ring-black/5 shadow-sm transition-transform duration-300 group-hover:-translate-y-1 group-hover:shadow-md">
                  {t.image ? (
                    <Image
                      src={t.image}
                      alt=""
                      fill
                      sizes="(max-width: 640px) 33vw, 144px"
                      className="object-cover transition-transform duration-500 group-hover:scale-110"
                    />
                  ) : (
                    <span className="absolute inset-0 flex items-center justify-center font-display text-3xl text-kb-teal">
                      {t.label.charAt(0)}
                    </span>
                  )}
                </span>
                <span className="mt-3 block text-sm font-medium text-kb-charcoal group-hover:text-kb-teal transition-colors">
                  {t.label}
                </span>
                <span className="block text-xs text-kb-muted">{pieces(t.count)}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="mt-10 text-center">
          <Link href="/fabrics" className="text-sm font-medium text-kb-teal hover:underline">
            New to these weaves? Know your fabrics →
          </Link>
        </p>
      </div>
    </section>
  );
}

/** Tall picture cards with the occasion written over them. */
export function OccasionTiles({ payload, tiles }: { payload: OccasionTilesPayload; tiles: Tile[] }) {
  if (tiles.length === 0) return null;
  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
      <Heading heading={payload.heading || 'Shop by occasion'} subheading={payload.subheading} />
      <ul className="flex flex-wrap justify-center gap-4">
        {tiles.map((t) => (
          <li key={t.key} className="w-[calc(50%-0.5rem)] sm:w-[calc(33.333%-0.75rem)] lg:w-[calc(25%-0.75rem)] max-w-xs">
            <Link href={t.href} className="group relative block aspect-[4/5] overflow-hidden rounded-2xl bg-kb-cream">
              {t.image ? (
                <Image
                  src={t.image}
                  alt=""
                  fill
                  sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 320px"
                  className="object-cover transition-transform duration-700 group-hover:scale-105"
                />
              ) : (
                <span className="absolute inset-0 bg-gradient-to-br from-kb-teal/80 to-kb-charcoal/90" />
              )}
              <span className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/70 via-black/25 to-transparent" />
              <span className="absolute inset-x-0 bottom-0 p-4 sm:p-5 text-white">
                <span className="block font-display text-xl sm:text-2xl font-semibold leading-tight">{t.label}</span>
                <span className="mt-1 flex items-center gap-1 text-xs sm:text-sm text-white/85">
                  {pieces(t.count)}
                  <span className="ml-auto inline-flex items-center gap-1 font-medium opacity-0 -translate-x-1 transition-all duration-300 group-hover:opacity-100 group-hover:translate-x-0">
                    Shop
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                    </svg>
                  </span>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
