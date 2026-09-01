import { Router } from 'express';
import {
  dailyReport,
  weeklyReport,
  monthlyReport,
  yearlyReport,
  getScorecards,
  getMyScorecard,
  getUserScorecard,
} from '../controllers/reports.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';

const router = Router();

// Only auth here — `/scorecards/me` is intentionally open to every role
// (an employee views their own performance), while every other report stays
// Admin/Moderator-only via a per-route `requireRole` below.
router.use(authenticate, requireDb);

router.get('/daily', requireRole('admin', 'moderator'), dailyReport);
router.get('/weekly', requireRole('admin', 'moderator'), weeklyReport);
router.get('/monthly', requireRole('admin', 'moderator'), monthlyReport);
router.get('/yearly', requireRole('admin', 'moderator'), yearlyReport);
router.get('/scorecards', requireRole('admin', 'moderator'), getScorecards);
router.get('/scorecards/me', getMyScorecard);
// Registered after '/scorecards/me' — Express matches routes in
// registration order, and 'me' would otherwise be captured as :userId here.
router.get('/scorecards/:userId', requireRole('admin', 'moderator'), getUserScorecard);

export default router;
