import { Router, type Response } from 'express';
import { sqlClient } from '../db/index.js';
import type { AuthRequest } from '../middlewares/authMiddleware.js';
import { reportContent, validKind, validReason } from '../services/communitySafety.js';
import { setUserBlock } from '../services/followService.js';
import { sendControllerError, sendError, sendSuccess } from '../utils/response.js';
import { isValidUuid } from '../utils/validators.js';

const router = Router();

router.get('/blocks', async (req: AuthRequest, res) => {
  const viewer = req.user!.userId;
  const after = req.query.after;
  if (after !== undefined && (typeof after !== 'string' || !isValidUuid(after))) {
    return sendError(res, 400, 'Invalid page.');
  }
  const users = await sqlClient`
    SELECT b.blocked_id AS user_id,u.username FROM app.user_blocks b JOIN app.users u ON u.user_id=b.blocked_id
    WHERE b.blocker_id=${viewer}::uuid AND (${after ?? null}::uuid IS NULL OR b.blocked_id>${after ?? null}::uuid)
    ORDER BY b.blocked_id LIMIT 51`;
  sendSuccess(res, 200, { items: users.slice(0, 50), next: users.length > 50 ? users[49].user_id : null });
});

router.route('/blocks/:id').put(block).delete(block);
async function block(req: AuthRequest, res: Response): Promise<void> {
  const target = String(req.params.id).toLowerCase();
  if (!isValidUuid(target)) return sendError(res, 400, 'Invalid user.');
  try {
    await setUserBlock(req.user!.userId, target, req.method === 'PUT');
    res.status(204).end();
  } catch (error) { sendControllerError(res, error); }
}

router.post('/reports', async (req: AuthRequest, res) => {
  const { kind, target_id: target, reason } = req.body ?? {};
  if (!validKind(kind) || typeof target !== 'string' || !isValidUuid(target) || !validReason(reason)) {
    return sendError(res, 400, 'Choose a valid item and a reason.');
  }
  const result = await reportContent(req.user!.userId, kind, target, reason);
  if (result === 'unavailable') return sendError(res, 404, 'This item is unavailable.');
  if (result === 'limited') return sendError(res, 429, 'You’ve reached the daily reporting limit. Please try again later.');
  sendSuccess(res, 202, { accepted: true });
});

router.get('/decisions', async (req: AuthRequest, res) => {
  const items = await sqlClient`
    SELECT r.report_id,r.reason,r.kind,r.reviewed_at,
      CASE WHEN a.reviewed_at IS NOT NULL THEN 'upheld'
        WHEN a.report_id IS NOT NULL THEN 'pending' ELSE 'available' END AS appeal
    FROM app.safety_reports r LEFT JOIN app.safety_appeals a USING(report_id)
    WHERE r.subject_id=${req.user!.userId}::uuid AND r.status='restricted'
    ORDER BY r.reviewed_at DESC, r.report_id LIMIT 50`;
  sendSuccess(res, 200, { items });
});

router.post('/decisions/:id/appeal', async (req: AuthRequest, res) => {
  const report = String(req.params.id);
  const text = req.body?.explanation;
  if (!isValidUuid(report) || typeof text !== 'string' || !text.trim() || text.length > 1000 || text.includes('\0')) {
    return sendError(res, 400, 'Explain your appeal in up to 1,000 characters.');
  }
  const [appeal] = await sqlClient`
    INSERT INTO app.safety_appeals(report_id,explanation)
    SELECT report_id,${text.trim()} FROM app.safety_reports
    WHERE subject_id=${req.user!.userId}::uuid AND report_id=${report}::uuid AND status='restricted'
    ON CONFLICT DO NOTHING RETURNING report_id`;
  if (!appeal) return sendError(res, 404, 'No pending decision to appeal.');
  sendSuccess(res, 202, { accepted: true });
});

export default router;
