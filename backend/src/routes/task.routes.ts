import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { validate } from '../middleware/validate';
import * as controller from '../controllers/task.controller';
import {
  createTaskSchema,
  listTasksSchema,
  updateTaskSchema,
} from '../validators/task.validator';

const router = Router();

router.use(requireAuth);

router.get('/', validate(listTasksSchema, 'query'), controller.list);
router.get('/summary', controller.summary);
router.get('/suggest-duplicates', controller.suggestDuplicates);
router.post('/', validate(createTaskSchema), controller.create);
router.get('/:id/duplicates', controller.duplicates);
router.patch('/:id', validate(updateTaskSchema), controller.update);
router.post('/:id/restore', controller.restore);
router.delete('/:id', controller.remove);

export default router;
