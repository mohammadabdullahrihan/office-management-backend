import { Router } from 'express';
import { checkIn, checkOut, listAttendance, listLiveLocations, getUserRoute } from '../controllers/attendance.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { checkInSchema, checkOutSchema } from '../validators/attendance.validators';

const router = Router();

router.use(authenticate, requireDb);

router.post('/check-in', validateBody(checkInSchema), checkIn);
router.post('/check-out', validateBody(checkOutSchema), checkOut);
router.get('/live', requireRole('admin', 'moderator'), listLiveLocations);
router.get('/route', getUserRoute);
router.get('/', listAttendance);

export default router;
