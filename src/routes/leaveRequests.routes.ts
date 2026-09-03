import { Router } from 'express';
import { createLeaveRequest, listLeaveRequests, reviewLeaveRequest, getLeaveBalance } from '../controllers/leaveRequests.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { createLeaveRequestSchema, reviewLeaveRequestSchema } from '../validators/attendance.validators';

const router = Router();

router.use(authenticate, requireDb);

router.post('/', validateBody(createLeaveRequestSchema), createLeaveRequest);
router.get('/', listLeaveRequests);
router.get('/balance/:target', getLeaveBalance);
router.patch('/:id', requireRole('admin', 'moderator'), validateBody(reviewLeaveRequestSchema), reviewLeaveRequest);

export default router;
