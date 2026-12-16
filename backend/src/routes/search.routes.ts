import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { crossSearchSchema } from '../validators/ai.validator';
import * as searchController from '../controllers/search.controller';
import * as aiController from '../controllers/ai.controller';

const router = Router();

router.use(requireAuth);

router.get('/', validate(crossSearchSchema, 'query'), searchController.search);
router.get('/status', aiController.status);
router.post('/chat', aiController.crossMeetingChat);
router.post('/compare', aiController.compare);

export default router;
