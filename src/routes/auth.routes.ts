import { Router } from 'express';
import { register, login, refresh, logout, me, changePassword } from '../controllers/auth.controller';
import {
  getRegistrationOptions,
  verifyRegistration,
  listCredentials,
  deleteCredential,
  getLoginOptions,
  verifyLogin,
} from '../controllers/webauthn.controller';
import { authenticate, authenticateAllowingPasswordChange } from '../middleware/auth';
import { requireRole } from '../middleware/rbac';
import { requireDb } from '../middleware/requireDb';
import { validateBody } from '../middleware/validate';
import { authLimiter } from '../middleware/rateLimit';
import {
  registerSchema,
  loginSchema,
  refreshSchema,
  changePasswordSchema,
} from '../validators/auth.validators';

const router = Router();

router.post('/register', authenticate, requireRole('admin'), requireDb, validateBody(registerSchema), register);
router.post('/login', authLimiter, requireDb, validateBody(loginSchema), login);
router.post('/refresh', requireDb, validateBody(refreshSchema), refresh);
// These three stay open to a session that must still change its temporary password (P7-1).
router.post('/logout', authenticateAllowingPasswordChange, logout);
router.get('/me', authenticateAllowingPasswordChange, requireDb, me);
router.post(
  '/change-password',
  authenticateAllowingPasswordChange,
  requireDb,
  validateBody(changePasswordSchema),
  changePassword
);

// Biometric / passkey login (WebAuthn) — register/manage credentials while
// signed in; the login/* pair below is public, it's how you sign IN.
router.post('/webauthn/register/options', authenticate, requireDb, getRegistrationOptions);
router.post('/webauthn/register/verify', authenticate, requireDb, verifyRegistration);
router.get('/webauthn/credentials', authenticate, requireDb, listCredentials);
router.delete('/webauthn/credentials/:id', authenticate, requireDb, deleteCredential);
router.post('/webauthn/login/options', authLimiter, requireDb, getLoginOptions);
router.post('/webauthn/login/verify', authLimiter, requireDb, verifyLogin);

export default router;
