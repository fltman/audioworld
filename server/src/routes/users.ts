import { Router } from 'express';
import type { Role } from '@audioworld/shared';
import { asyncHandler } from '../lib/http';
import { ValidationError } from '../lib/mapping';
import { forgetUser, requireRole, type AuthedRequest } from '../lib/auth';
import { forgetKeys } from '../lib/apiKeys';
import * as Users from '../models/user';
import * as Invites from '../models/invite';
import * as Reports from '../models/report';
import { deleteAccount, isLastAdmin } from '../lib/accounts';

export const usersRouter = Router();

// Everything here is admin-only.
usersRouter.use(requireRole('admin'));

usersRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await Users.listUsers() });
  })
);

usersRouter.patch(
  '/:id/role',
  asyncHandler(async (req, res) => {
    const role = (req.body as { role?: unknown } | null)?.role;
    if (role !== 'basic' && role !== 'superuser' && role !== 'admin') {
      throw new ValidationError('role must be "basic", "superuser" or "admin"');
    }
    if (role !== 'admin' && (await isLastAdmin(req.params.id))) {
      throw new ValidationError('That is the only admin — make someone else admin first.');
    }
    const user = await Users.setRole(req.params.id, role as Role);
    forgetUser(req.params.id);
    forgetKeys(req.params.id);
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    res.json({ success: true, data: user });
  })
);

// Invite codes for the closed beta. (Registered before '/:id' routes that could shadow them.)
usersRouter.get(
  '/invites/all',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await Invites.listInvites() });
  })
);

usersRouter.post(
  '/invites',
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = (req.body ?? {}) as { note?: unknown; maxUses?: unknown; expiresInDays?: unknown };
    const maxUses = b.maxUses === undefined ? 1 : Number(b.maxUses);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000) throw new ValidationError('maxUses must be 1–1000');
    const days = b.expiresInDays == null || b.expiresInDays === '' ? null : Number(b.expiresInDays);
    if (days != null && (!Number.isInteger(days) || days < 1 || days > 365)) {
      throw new ValidationError('expiresInDays must be 1–365');
    }
    const note = typeof b.note === 'string' ? b.note.trim().slice(0, 200) || null : null;
    const data = await Invites.createInvite(req.user!.id, { note, maxUses, expiresInDays: days });
    res.status(201).json({ success: true, data });
  })
);

usersRouter.delete(
  '/invites/:code',
  asyncHandler(async (req, res) => {
    if (!(await Invites.revokeInvite(req.params.code))) {
      res.status(404).json({ success: false, error: 'No such invite code' });
      return;
    }
    res.json({ success: true, data: { code: req.params.code } });
  })
);

// Listener reports about walks.
usersRouter.get(
  '/reports/all',
  asyncHandler(async (_req, res) => {
    res.json({ success: true, data: await Reports.listReports() });
  })
);

usersRouter.post(
  '/reports/:id/resolve',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!(await Reports.resolveReport(req.params.id, req.user!.id))) {
      res.status(404).json({ success: false, error: 'No such report' });
      return;
    }
    res.json({ success: true, data: { id: req.params.id } });
  })
);

// Delete an account and everything in it (an admin acting on a request or a ban).
usersRouter.delete(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    if (req.params.id === req.user!.id) throw new ValidationError('Delete your own account from the Account tab');
    if (await isLastAdmin(req.params.id)) throw new ValidationError('That is the only admin');
    const target = await Users.findById(req.params.id);
    if (!target) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    res.json({ success: true, data: await deleteAccount(req.params.id) });
  })
);

// Account settings an admin controls: suspend/restore, use of the site's AI keys, storage cap.
usersRouter.patch(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = (req.body ?? {}) as { disabled?: unknown; houseKeys?: unknown; storageQuotaMb?: unknown };
    const patch: { disabled?: boolean; houseKeys?: boolean; storageQuotaMb?: number | null } = {};
    if (b.disabled !== undefined) {
      if (typeof b.disabled !== 'boolean') throw new ValidationError('disabled must be true or false');
      if (b.disabled && req.params.id === req.user!.id) throw new ValidationError('You cannot suspend yourself');
      patch.disabled = b.disabled;
    }
    if (b.houseKeys !== undefined) {
      if (typeof b.houseKeys !== 'boolean') throw new ValidationError('houseKeys must be true or false');
      patch.houseKeys = b.houseKeys;
    }
    if (b.storageQuotaMb !== undefined) {
      const q = b.storageQuotaMb === null || b.storageQuotaMb === '' ? null : Number(b.storageQuotaMb);
      if (q !== null && (!Number.isInteger(q) || q < 1 || q > 1_000_000)) {
        throw new ValidationError('storageQuotaMb must be a whole number of MB (or empty for the default)');
      }
      patch.storageQuotaMb = q;
    }
    const user = await Users.updateAccount(req.params.id, patch);
    forgetUser(req.params.id);
    forgetKeys(req.params.id);
    if (!user) {
      res.status(404).json({ success: false, error: 'User not found' });
      return;
    }
    res.json({ success: true, data: user });
  })
);
