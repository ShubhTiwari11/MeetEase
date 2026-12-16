import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import * as controller from '../controllers/notification.controller';

const router = Router();

router.use(requireAuth);

router.get('/', controller.list);
router.get('/unread-count', controller.unreadCount);
router.post('/read-all', controller.markAllRead);
router.delete('/read', controller.clearRead);
router.post('/:id/read', controller.markRead);
router.delete('/:id', controller.remove);

export default router;
