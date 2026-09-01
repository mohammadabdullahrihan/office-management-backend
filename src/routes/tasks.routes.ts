import { Router } from 'express';
import {
  listTasks,
  getTask,
  createTask,
  updateTask,
  deleteTask,
  listTaskActivity,
} from '../controllers/tasks.controller';
import { listComments, createComment } from '../controllers/taskComments.controller';
import { listVisits, createVisit, updateVisit, deleteVisit } from '../controllers/visits.controller';
import { addChecklistItem, updateChecklistItem, deleteChecklistItem } from '../controllers/taskChecklist.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import {
  createTaskSchema,
  updateTaskSchema,
  createCommentSchema,
  createVisitSchema,
  updateVisitSchema,
  addChecklistItemSchema,
  updateChecklistItemSchema,
} from '../validators/task.validators';

const router = Router();

router.use(authenticate, requireDb);

router.get('/', listTasks);
router.get('/:id', getTask);
router.post('/', requireRole('admin', 'moderator'), validateBody(createTaskSchema), createTask);
router.patch('/:id', validateBody(updateTaskSchema), updateTask);
router.delete('/:id', requireRole('admin', 'moderator'), deleteTask);

router.get('/:id/comments', listComments);
router.post('/:id/comments', validateBody(createCommentSchema), createComment);

router.get('/:id/visits', listVisits);
router.post('/:id/visits', validateBody(createVisitSchema), createVisit);
router.patch('/:id/visits/:visitId', validateBody(updateVisitSchema), updateVisit);
router.delete('/:id/visits/:visitId', deleteVisit);

router.post('/:id/checklist', validateBody(addChecklistItemSchema), addChecklistItem);
router.patch('/:id/checklist/:itemId', validateBody(updateChecklistItemSchema), updateChecklistItem);
router.delete('/:id/checklist/:itemId', deleteChecklistItem);

router.get('/:id/activity', listTaskActivity);

export default router;
