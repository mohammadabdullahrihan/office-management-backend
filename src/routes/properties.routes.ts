import { Router } from 'express';
import {
  listProperties,
  getProperty,
  createProperty,
  updateProperty,
  deleteProperty,
  bulkImportProperties,
} from '../controllers/properties.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { createPropertySchema, updatePropertySchema } from '../validators/property.validators';

const router = Router();

router.use(authenticate, requireDb);

router.get('/', listProperties);
// Registered before `/:id` — same "literal path ahead of the param route"
// convention as users.routes.ts's own bulk-import route.
router.post('/bulk-import', requireRole('admin'), bulkImportProperties);
router.get('/:id', getProperty);
router.post('/', requireRole('admin', 'moderator'), validateBody(createPropertySchema), createProperty);
router.patch('/:id', requireRole('admin', 'moderator'), validateBody(updatePropertySchema), updateProperty);
router.delete('/:id', requireRole('admin', 'moderator'), deleteProperty);

export default router;
