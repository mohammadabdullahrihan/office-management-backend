import { Router } from 'express';
import { search } from '../controllers/search.controller';
import { authenticate } from '../middleware/auth';
import { requireDb } from '../middleware/requireDb';

const router = Router();

router.use(authenticate, requireDb);

router.get('/', search);

export default router;
