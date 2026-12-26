import { Router } from 'express';

import { processInteractionsV2 } from '../controllers/activityV2Controller.js';
import { requireActiveAccount } from '../middlewares/activeAccount.js';

const router = Router();
router.post('/interactions/batch', requireActiveAccount, processInteractionsV2);
export default router;
