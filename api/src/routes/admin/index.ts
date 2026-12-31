import { Router } from 'express';
import { requireAuth, requireRole } from '../../middleware/auth';
import authRouter from './auth';
import adminProductsRouter from './products';
import adminCategoriesRouter from './categories';
import adminTagsRouter from './tags';
import adminTagGroupsRouter from './tag-groups';
import adminCollectionsRouter from './collections';
import adminOrdersRouter from './orders';
import adminCouponsRouter from './coupons';
import adminSettingsRouter from './settings';
import adminHomepageRouter from './homepage';
import adminFabricGuidesRouter from './fabric-guides';
import adminRevalidateRouter from './revalidate';
import adminCustomersRouter from './customers';
import adminDashboardRouter from './dashboard';
import adminAccountsRouter from './accounts';
import adminBadgesRouter from './badges';
import adminWhatsappRouter from './whatsapp';
import adminWhatsappMessagesRouter from './whatsapp-messages';
import { refreshAfterChange } from '../../services/storefront-refresh';
import adminPhotoCalibrationRouter from './photo-calibration';

const router = Router();

// Auth endpoints (login etc) are public — they have their own checks.
router.use('/auth', authRouter);

// Catalog domain — managed by catalog_manager (and super_admin via passthrough)
router.use('/products',    requireAuth, requireRole('catalog_manager'), refreshAfterChange, adminProductsRouter);
router.use('/categories',  requireAuth, requireRole('catalog_manager'), refreshAfterChange, adminCategoriesRouter);
router.use('/tags',        requireAuth, requireRole('catalog_manager'), refreshAfterChange, adminTagsRouter);
router.use('/tag-groups',  requireAuth, requireRole('catalog_manager'), refreshAfterChange, adminTagGroupsRouter);
router.use('/collections', requireAuth, requireRole('catalog_manager'), refreshAfterChange, adminCollectionsRouter);
router.use('/badges',      requireAuth, requireRole('catalog_manager'), refreshAfterChange, adminBadgesRouter);
router.use('/homepage',    requireAuth, requireRole('catalog_manager'), adminHomepageRouter);
router.use('/fabric-guides', requireAuth, requireRole('catalog_manager'), adminFabricGuidesRouter);
// Camera colour calibration — belongs with the catalog since it governs how
// product photos are processed on upload.
router.use('/photo-calibration', requireAuth, requireRole('catalog_manager'), adminPhotoCalibrationRouter);

// Order domain — managed by order_manager (and super_admin via passthrough)
router.use('/orders',    requireAuth, requireRole('order_manager'), adminOrdersRouter);
router.use('/customers', requireAuth, requireRole('order_manager'), adminCustomersRouter);
router.use('/coupons',   requireAuth, requireRole('order_manager'), adminCouponsRouter);
// What was sent to customers on WhatsApp: customer data, so the order team's.
router.use('/whatsapp-messages', requireAuth, requireRole('order_manager'), adminWhatsappMessagesRouter);

// Cross-cutting endpoints — read-only or shared utilities
router.use('/dashboard',        requireAuth, adminDashboardRouter);
// Money and GST: the owner's (super admin) only.
router.use('/accounts',         requireAuth, requireRole(), adminAccountsRouter);
router.use('/revalidate-cache', requireAuth, adminRevalidateRouter);

// Site settings + WhatsApp token — only super_admin (no role passes the empty allow-list)
router.use('/settings', requireAuth, requireRole(), adminSettingsRouter);
router.use('/whatsapp', requireAuth, requireRole(), adminWhatsappRouter);

export default router;
