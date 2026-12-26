import { Router } from 'express';

import { getFeedV2 } from '../controllers/feedV2Controller.js';
import { requireActiveAccount } from '../middlewares/activeAccount.js';

const router = Router();
router.post('/feed', requireActiveAccount, getFeedV2);
export default router;
