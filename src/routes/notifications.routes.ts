import { Router } from 'express';
import { listNotifications, markNotificationRead } from '../controllers/notifications.controller';
import { authenticate } from '../middleware/auth';
import { requireDb } from '../middleware/requireDb';

const router = Router();

router.use(authenticate, requireDb);

router.get('/', listNotifications);
router.patch('/:id/read', markNotificationRead);

export default router;
