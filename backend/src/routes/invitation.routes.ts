import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import * as controller from '../controllers/invitation.controller';

const router = Router();

router.use(requireAuth);

router.get('/:token', controller.preview);
router.post('/:token/accept', controller.accept);

export default router;
