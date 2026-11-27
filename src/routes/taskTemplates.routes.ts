import { Router } from 'express';
import {
  listTaskTemplates,
  createTaskTemplate,
  updateTaskTemplate,
  deleteTaskTemplate,
} from '../controllers/taskTemplates.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { createTaskTemplateSchema, updateTaskTemplateSchema } from '../validators/taskTemplate.validators';

const router = Router();

router.use(authenticate, requireDb, requireRole('admin', 'moderator'));

router.get('/', listTaskTemplates);
router.post('/', validateBody(createTaskTemplateSchema), createTaskTemplate);
router.patch('/:id', validateBody(updateTaskTemplateSchema), updateTaskTemplate);
router.delete('/:id', deleteTaskTemplate);

export default router;
