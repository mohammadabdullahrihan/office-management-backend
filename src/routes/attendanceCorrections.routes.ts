import { Router } from 'express';
import {
  createCorrectionRequest,
  listCorrectionRequests,
  reviewCorrectionRequest,
} from '../controllers/attendanceCorrection.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import {
  createAttendanceCorrectionSchema,
  reviewAttendanceCorrectionSchema,
} from '../validators/attendanceCorrection.validators';

const router = Router();

router.use(authenticate, requireDb);

router.post('/', validateBody(createAttendanceCorrectionSchema), createCorrectionRequest);
router.get('/', listCorrectionRequests);
router.patch(
  '/:id',
  requireRole('admin', 'moderator'),
  validateBody(reviewAttendanceCorrectionSchema),
  reviewCorrectionRequest
);

export default router;
