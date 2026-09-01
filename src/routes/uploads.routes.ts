import { Router } from 'express';
import { authenticate } from '../middleware/auth';
import { uploadFile, uploadMiddleware } from '../controllers/uploads.controller';

const router = Router();

// Any authenticated user (any role) may upload a file — no requireDb, since
// uploads don't touch MongoDB.
router.post('/', authenticate, uploadMiddleware, uploadFile);

export default router;
