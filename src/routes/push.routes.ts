import { Router } from 'express';
import { getVapidPublicKey, subscribe, unsubscribe } from '../controllers/push.controller';
import { authenticate } from '../middleware/auth';
import { requireDb } from '../middleware/requireDb';

const router = Router();

router.use(authenticate);

// Doesn't touch the DB — only reads VAPID env config — so no requireDb here.
router.get('/vapid-public-key', getVapidPublicKey);

router.post('/subscribe', requireDb, subscribe);
router.delete('/subscribe', requireDb, unsubscribe);

export default router;
