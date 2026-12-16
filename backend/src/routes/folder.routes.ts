import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import { folderSchema } from '../validators/meeting.validator';
import * as controller from '../controllers/folder.controller';

const router = Router();

router.use(requireAuth);

router.get('/', controller.list);
router.post('/', validate(folderSchema), controller.create);
router.patch('/:id', validate(folderSchema.partial()), controller.update);
router.delete('/:id', controller.remove);

export default router;
