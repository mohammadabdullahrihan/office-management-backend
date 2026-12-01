import { Router } from 'express';
import { listApartments, getApartment, apartmentsSummary, apartmentsVersion } from '../controllers/apartments.controller';
import { authenticate } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';

const router = Router();

// Read-only view of the CRM's apartment data: staff who run the office (admin, moderator), not field employees.
router.use(authenticate, requireDb, requireRole('admin', 'moderator'));

// Literal path first, same convention as the other route files.
router.get('/version', apartmentsVersion);
router.get('/summary', apartmentsSummary);
router.get('/', listApartments);
router.get('/:id', getApartment);

export default router;
