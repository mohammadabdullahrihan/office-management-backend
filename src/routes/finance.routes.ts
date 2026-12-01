import { Router } from 'express';
import { listFinance, financeSummary, financeVersion } from '../controllers/finance.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';

const router = Router();

// Money data: admin only (the `developer` role arrives here as admin). Moderators and employees get 403.
router.use(authenticate, requireDb, requireRole('admin'));

router.get('/version', financeVersion);
router.get('/summary', financeSummary);
router.get('/', listFinance);

export default router;
