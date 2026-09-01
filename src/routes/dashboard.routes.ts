import { Router } from 'express';
import { getOverview } from '../controllers/dashboard.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';

const router = Router();

router.get('/overview', authenticate, requireDb, requireRole('admin', 'moderator'), getOverview);

export default router;
