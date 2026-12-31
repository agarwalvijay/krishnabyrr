/**
 * HSN codes for what the shop sells, in plain words, for the HSN pickers on
 * products and categories. The field still takes any other code. These are
 * for unstitched fabric (dress material), all 5% GST; a CA should confirm.
 */
export const HSN_OPTIONS: Array<{ code: string; label: string }> = [
  { code: '5007', label: 'Silk fabric' },
  { code: '5208', label: 'Cotton fabric' },
  { code: '5212', label: 'Cotton blend fabric' },
  { code: '5111', label: 'Pashmina / fine wool fabric' },
  { code: '5112', label: 'Wool fabric' },
  { code: '5309', label: 'Linen fabric' },
  { code: '5407', label: 'Polyester / art silk fabric' },
  { code: '5516', label: 'Viscose / rayon fabric' },
  { code: '6214', label: 'Shawl, stole or dupatta (sold alone)' },
  { code: '6204', label: 'Stitched suit or kurta' },
];

export const hsnLabel = (code?: string | null) => HSN_OPTIONS.find((o) => o.code === code?.trim())?.label;

/** A <datalist> of the codes; give the input list="hsn-options". */
export function HsnDatalist() {
  return (
    <datalist id="hsn-options">
      {HSN_OPTIONS.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
    </datalist>
  );
}
