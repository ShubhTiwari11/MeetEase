import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { authLimiter } from '../middleware/rateLimit';
import * as controller from '../controllers/auth.controller';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  preferencesSchema,
  registerSchema,
  resetPasswordSchema,
  updateProfileSchema,
} from '../validators/auth.validator';

const router = Router();

router.post('/register', authLimiter, validate(registerSchema), controller.register);
router.post('/login', authLimiter, validate(loginSchema), controller.login);
router.post('/refresh', controller.refresh);
router.post('/logout', controller.logout);
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), controller.forgotPassword);
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), controller.resetPassword);

router.get('/me', requireAuth, controller.me);
router.patch('/me', requireAuth, validate(updateProfileSchema), controller.updateMe);
router.put('/me/preferences', requireAuth, validate(preferencesSchema), controller.updatePreferences);
router.post(
  '/me/password',
  requireAuth,
  validate(changePasswordSchema),
  controller.changePassword,
);

router.get('/sessions', requireAuth, controller.sessions);
router.delete('/sessions/:sessionId', requireAuth, controller.revokeSession);
router.delete('/sessions', requireAuth, controller.revokeOtherSessions);

export default router;
