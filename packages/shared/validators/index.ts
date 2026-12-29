import { z } from 'zod';

export const AddressSchema = z.object({
  name: z.string().min(1),
  phone: z.string().regex(/^[6-9]\d{9}$/, 'Invalid Indian mobile number'),
  line1: z.string().min(1),
  line2: z.string().optional(),
  city: z.string().min(1),
  state: z.string().min(1),
  pincode: z.string().regex(/^\d{6}$/, 'Invalid pincode'),
  country: z.string().default('India'),
});

export const CreateOrderSchema = z.object({
  line_items: z.array(z.object({
    product_id: z.string().uuid(),
    qty: z.number().int().min(1),
  })).min(1),
  shipping_address: AddressSchema,
  coupon_code: z.string().optional(),
  billing_gstin: z.string().optional(),
  guest_email: z.string().email().optional(),
  guest_phone: z.string().optional(),
});

export const CouponSchema = z.object({
  code: z.string().min(1).max(50).toUpperCase(),
  description: z.string().optional(),
  type: z.enum(['percentage', 'fixed_amount', 'free_shipping']),
  value: z.number().positive().optional(),
  valid_from: z.string().datetime().optional(),
  valid_until: z.string().datetime().optional(),
  max_uses_total: z.number().int().positive().optional(),
  max_uses_per_customer: z.number().int().positive().default(1),
  min_order_value: z.number().positive().optional(),
  max_discount_cap: z.number().positive().optional(),
  is_public: z.boolean().default(true),
  auto_apply: z.boolean().default(false),
  is_active: z.boolean().default(true),
});

export const ProductSchema = z.object({
  name: z.string().min(1).max(255),
  // slug and sku are auto-generated server-side if not provided
  slug: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.string().min(1).max(255).regex(/^[a-z0-9-]+$/).optional()),
  sku: z.preprocess((v) => (v === '' || v == null ? undefined : v), z.string().min(1).max(100).optional()),
  short_desc: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  care_instr: z.string().nullable().optional(),
  // A draft may be saved before it has a price; going live needs one (below).
  mrp: z.number().positive().nullable().optional(),
  sale_price: z.number().positive().nullable().optional(),
  cost_price: z.number().positive().nullable().optional(),
  gst_rate: z.number().min(0).max(28).default(5),
  hsn_code: z.string().nullable().optional(),
  stock_qty: z.number().int().min(0).default(0),
  low_stock_threshold: z.number().int().min(0).default(2),
  oos_behavior: z.enum(['show_sold_out', 'hide']).default('show_sold_out'),
  video_url: z.string().nullable().optional(),
  meta_title: z.string().nullable().optional(),
  meta_desc: z.string().nullable().optional(),
  status: z.enum(['draft', 'active', 'archived']).default('draft'),
}).refine((p) => p.status !== 'active' || p.mrp != null, {
  message: 'Add the MRP before making the product active',
  path: ['mrp'],
});
