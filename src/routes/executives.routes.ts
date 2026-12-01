import { Router } from 'express';
import { listExecutives, executivesSummary, executivesVersion } from '../controllers/executives.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';

const router = Router();

// A directory of people with phone numbers: admin and moderator only, never field employees.
router.use(authenticate, requireDb, requireRole('admin', 'moderator'));

router.get('/version', executivesVersion);
router.get('/summary', executivesSummary);
router.get('/', listExecutives);

export default router;
