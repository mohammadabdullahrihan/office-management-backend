import { Router } from 'express';
import { dailyReport, weeklyReport, monthlyReport, yearlyReport, getScorecards } from '../controllers/reports.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';

const router = Router();

router.use(authenticate, requireDb, requireRole('admin', 'moderator'));

router.get('/daily', dailyReport);
router.get('/weekly', weeklyReport);
router.get('/monthly', monthlyReport);
router.get('/yearly', yearlyReport);
router.get('/scorecards', getScorecards);

export default router;
