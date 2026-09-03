import { Router } from 'express';
import { createExpenseClaim, listExpenseClaims, reviewExpenseClaim } from '../controllers/expenseClaims.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { createExpenseClaimSchema, reviewExpenseClaimSchema } from '../validators/expenseClaims.validators';

const router = Router();

router.use(authenticate, requireDb);

router.post('/', validateBody(createExpenseClaimSchema), createExpenseClaim);
router.get('/', listExpenseClaims);
router.patch('/:id', requireRole('admin', 'moderator'), validateBody(reviewExpenseClaimSchema), reviewExpenseClaim);

export default router;
