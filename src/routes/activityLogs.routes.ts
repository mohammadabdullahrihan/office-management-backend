import { Router } from 'express';
import { listActivityLogs, listMyActivity } from '../controllers/activityLogs.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';

const router = Router();

// Only auth here — '/me' is intentionally open to every role (anyone views
// their own activity), while the full audit trail stays admin-only via a
// per-route `requireRole` below.
router.use(authenticate, requireDb);

router.get('/', requireRole('admin'), listActivityLogs);
router.get('/me', listMyActivity);

export default router;
