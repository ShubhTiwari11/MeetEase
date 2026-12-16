import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { digestSchema } from '../validators/ai.validator';
import * as controller from '../controllers/analytics.controller';

const router = Router();

router.use(requireAuth);

router.get('/dashboard', controller.dashboard);
router.get('/digest', validate(digestSchema, 'query'), controller.digest);
router.post('/insights/regenerate', controller.regenerateInsights);
router.get('/workspace', controller.workspaceOverview);

export default router;
