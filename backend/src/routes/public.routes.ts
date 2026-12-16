import { Router } from 'express';
import * as controller from '../controllers/public.controller';

const router = Router();

// Public by design: possession of the expiring token grants read-only access
// to the summary and action items only. No transcript, audio or user records.
router.get('/summary/:token', controller.summary);

export default router;
