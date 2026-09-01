import { Router } from 'express';
import { listTeams, getTeam, createTeam, updateTeam, deleteTeam } from '../controllers/teams.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { createTeamSchema, updateTeamSchema } from '../validators/team.validators';

const router = Router();

router.use(authenticate, requireDb);

router.get('/', requireRole('admin', 'moderator'), listTeams);
router.get('/:id', requireRole('admin', 'moderator'), getTeam);
router.post('/', requireRole('admin'), validateBody(createTeamSchema), createTeam);
router.patch('/:id', requireRole('admin'), validateBody(updateTeamSchema), updateTeam);
router.delete('/:id', requireRole('admin'), deleteTeam);

export default router;
