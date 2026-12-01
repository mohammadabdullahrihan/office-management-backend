import { Router } from 'express';
import { listUsers, getUser, createUser, updateUser, deleteUser, bulkImportUsers, resetUserPassword } from '../controllers/users.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { createUserSchema, updateUserSchema } from '../validators/user.validators';

const router = Router();

router.use(authenticate, requireDb);

router.get('/', requireRole('admin', 'moderator'), listUsers);
// Registered before `/:id` so a literal path segment never risks being
// swallowed by the `:id` param route (not currently an issue since `:id`
// only has GET/PATCH/DELETE handlers and this is POST-only, but keeping the
// literal route earlier is the safer convention regardless of method).
// Admin, and moderator for employees of their own team (the controller enforces which, P8-1).
router.post('/bulk-import', requireRole('admin', 'moderator'), bulkImportUsers);
router.get('/:id', requireRole('admin', 'moderator'), getUser);
// Who may reset whom (admin any user but self, moderator own-team employees) is decided in the controller.
router.post('/:id/reset-password', requireRole('admin', 'moderator'), resetUserPassword);
router.post('/', requireRole('admin', 'moderator'), validateBody(createUserSchema), createUser);
// Not role-gated at the route level — a user must always be able to update
// their *own* record (name/phone/avatar — see ProfilePage.jsx/SettingsPage.jsx's
// account card), regardless of role. Everything else (team-scoping for
// moderators, which fields a non-admin/moderator self-update may touch) is
// enforced inside the controller, which knows the target id.
router.patch('/:id', validateBody(updateUserSchema), updateUser);
router.delete('/:id', requireRole('admin'), deleteUser);

export default router;
