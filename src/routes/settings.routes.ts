import { Router } from 'express';
import { getSettings, updateSettings } from '../controllers/settings.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { updateSettingsSchema } from '../validators/settings.validators';

const router = Router();

router.use(authenticate, requireDb);

router.get('/', getSettings);
router.patch('/', requireRole('admin'), validateBody(updateSettingsSchema), updateSettings);

export default router;
