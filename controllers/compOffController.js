const mongoose = require('mongoose');
const CompOffRequest = require('../models/CompOffRequest');
const User = require('../models/User');

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const MAX_REASON_LENGTH = 1000;
const MAX_ADMIN_NOTE_LENGTH = 500;

/**
 * Strictly parse a YYYY-MM-DD calendar date string into UTC midnight.
 * Rejects non-strings (numbers, booleans, objects), timestamps, timezone offsets,
 * out-of-range years (outside 2000-2100), and invalid calendar dates (e.g. Feb 30/31).
 */
function parseDateOnly(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!YMD_RE.test(trimmed)) return null;

  const [y, m, d] = trimmed.split('-').map(Number);
  if (y < MIN_YEAR || y > MAX_YEAR || m < 1 || m > 12 || d < 1 || d > 31) {
    return null;
  }

  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }
  return dt;
}

function sameUtcDayRange(date) {
  const start = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 0, 0, 0, 0)
  );
  const end = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999)
  );
  return { $gte: start, $lte: end };
}

function isDuplicateKeyError(err) {
  return Boolean(
    err &&
      (err.code === 11000 ||
        err.codeName === 'DuplicateKey' ||
        (err.cause && err.cause.code === 11000))
  );
}

const compOffController = {
  /**
   * Employee: submit a Comp Off request.
   * Protected by `auth` + `requireCompOffAccess` (live DB compOffEnabled === true).
   */
  submitCompOff: async (req, res) => {
    try {
      const { workedDate, compOffDate, reason } = req.body || {};
      const cleanReason = typeof reason === 'string' ? reason.trim() : '';

      if (workedDate === undefined || workedDate === null || workedDate === '' ||
          compOffDate === undefined || compOffDate === null || compOffDate === '' ||
          !cleanReason) {
        return res.status(400).json({
          error: 'Worked Date, Comp Off Date, and Reason are required.',
        });
      }

      if (cleanReason.length > MAX_REASON_LENGTH) {
        return res.status(400).json({
          error: `Reason cannot exceed ${MAX_REASON_LENGTH} characters.`,
        });
      }

      const parsedWorked = parseDateOnly(workedDate);
      const parsedCompOff = parseDateOnly(compOffDate);

      if (!parsedWorked) {
        return res.status(400).json({
          error: 'Invalid Worked Date. Use YYYY-MM-DD format (years 2000–2100).',
        });
      }
      if (!parsedCompOff) {
        return res.status(400).json({
          error: 'Invalid Comp Off Date. Use YYYY-MM-DD format (years 2000–2100).',
        });
      }
      if (parsedWorked.getTime() === parsedCompOff.getTime()) {
        return res.status(400).json({
          error: 'Worked Date and Comp Off Date cannot be the same day.',
        });
      }

      // Prevent same-user duplicates AND cross-date collisions across Pending/Approved requests.
      // Scoped to req.user._id so multiple employees can independently use the same dates.
      const duplicate = await CompOffRequest.findOne({
        user: req.user._id,
        status: { $in: ['Pending', 'Approved'] },
        $or: [
          { workedDate: sameUtcDayRange(parsedWorked) },
          { compOffDate: sameUtcDayRange(parsedCompOff) },
          { workedDate: sameUtcDayRange(parsedCompOff) },
          { compOffDate: sameUtcDayRange(parsedWorked) },
        ],
      }).lean();

      if (duplicate) {
        return res.status(409).json({
          error:
            'A pending or approved Comp Off request already conflicts with the selected Worked Date or Comp Off Date.',
        });
      }

      // Capture immutable employee identity snapshot for audit retention
      let actor = req.compOffUser || null;
      if (!actor || (!actor.name && !actor.email)) {
        actor =
          (await User.findById(req.user._id)
            .select('name email employeeId')
            .lean()) || req.user || {};
      }

      const created = await CompOffRequest.create({
        user: req.user._id,
        employeeSnapshot: {
          name: String(actor.name || '').trim(),
          email: String(actor.email || '').trim(),
          employeeId: String(actor.employeeId || '').trim(),
        },
        employeeDeleted: false,
        workedDate: parsedWorked,
        compOffDate: parsedCompOff,
        reason: cleanReason,
        status: 'Pending',
      });

      return res.status(201).json({
        message: 'Comp Off request submitted successfully.',
        request: created,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return res.status(409).json({
          error:
            'A pending or approved Comp Off request already exists for this Worked Date or Comp Off Date.',
        });
      }
      console.error('Comp Off submit error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },

  /**
   * Employee: list own Comp Off requests.
   * Protected by `auth` + `requireCompOffAccess`.
   */
  getMyCompOffRequests: async (req, res) => {
    try {
      const requests = await CompOffRequest.find({ user: req.user._id })
        .sort({ createdAt: -1 })
        .lean();
      return res.json(requests);
    } catch (err) {
      console.error('Fetch my Comp Off requests error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },

  /**
   * Admin: list all Comp Off requests (including historical records of deleted employees).
   * Protected by `auth` + `role('admin')`.
   */
  getAllCompOffRequests: async (req, res) => {
    try {
      const requests = await CompOffRequest.find()
        .populate('user', 'name email employeeId department position compOffEnabled')
        .populate('reviewedBy', 'name email')
        .sort({ createdAt: -1 })
        .lean();
      return res.json(requests);
    } catch (err) {
      console.error('Fetch all Comp Off requests error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },

  /**
   * Admin: approve or reject a Pending Comp Off request.
   * Enforces atomic Pending-only state transition so finalized requests are immutable.
   * Protected by `auth` + `role('admin')`.
   */
  updateCompOffStatus: async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ error: 'Invalid Comp Off request ID.' });
      }

      const { status, adminNote } = req.body || {};
      if (!['Approved', 'Rejected'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status. Use Approved or Rejected.' });
      }

      if (adminNote !== undefined && adminNote !== null) {
        if (typeof adminNote !== 'string') {
          return res.status(400).json({ error: 'Admin note must be a string.' });
        }
        if (adminNote.trim().length > MAX_ADMIN_NOTE_LENGTH) {
          return res.status(400).json({
            error: `Admin note cannot exceed ${MAX_ADMIN_NOTE_LENGTH} characters.`,
          });
        }
      }

      let reviewerName = String(req.user?.name || '').trim();
      let reviewerEmail = String(req.user?.email || '').trim();
      if (req.user?._id && (!reviewerName || !reviewerEmail)) {
        const reviewerDoc = await User.findById(req.user._id)
          .select('name email')
          .lean();
        if (reviewerDoc) {
          reviewerName = reviewerName || String(reviewerDoc.name || '').trim();
          reviewerEmail = reviewerEmail || String(reviewerDoc.email || '').trim();
        }
      }

      const updateFields = {
        status,
        reviewedBy: req.user._id,
        reviewedByName: reviewerName,
        reviewedByEmail: reviewerEmail,
        reviewedAt: new Date(),
      };
      if (adminNote !== undefined) {
        updateFields.adminNote = adminNote === null ? '' : adminNote.trim();
      }

      // Atomic Pending-only transition: prevents overwriting Approved/Rejected requests
      const updated = await CompOffRequest.findOneAndUpdate(
        { _id: req.params.id, status: 'Pending' },
        { $set: updateFields },
        { new: true }
      )
        .populate('user', 'name email employeeId department position compOffEnabled')
        .populate('reviewedBy', 'name email');

      if (!updated) {
        const existing = await CompOffRequest.findById(req.params.id)
          .select('_id status')
          .lean();
        if (!existing) {
          return res.status(404).json({ error: 'Comp Off request not found' });
        }
        return res.status(409).json({
          error: `Comp Off request is already ${existing.status}. Only Pending requests can be approved or rejected.`,
        });
      }

      return res.json({
        message: `Comp Off request ${status.toLowerCase()}.`,
        request: updated,
      });
    } catch (err) {
      if (isDuplicateKeyError(err)) {
        return res.status(409).json({
          error: 'Conflicting Comp Off request exists for this date.',
        });
      }
      console.error('Update Comp Off status error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },

  /**
   * Admin: delete a Pending or Rejected Comp Off request.
   * Approved requests are immutable audit records and cannot be deleted (HTTP 409).
   * Protected by `auth` + `role('admin')`.
   */
  deleteCompOffRequest: async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ error: 'Invalid Comp Off request ID.' });
      }

      const deleted = await CompOffRequest.findOneAndDelete({
        _id: req.params.id,
        status: { $in: ['Pending', 'Rejected'] },
      });

      if (!deleted) {
        const existing = await CompOffRequest.findById(req.params.id)
          .select('_id status')
          .lean();
        if (!existing) {
          return res.status(404).json({ error: 'Comp Off request not found' });
        }
        if (existing.status === 'Approved') {
          return res.status(409).json({
            error: 'Approved Comp Off requests cannot be deleted.',
          });
        }
        return res.status(409).json({
          error: 'Comp Off request cannot be deleted in its current status.',
        });
      }

      return res.json({ message: 'Comp Off request deleted.', id: req.params.id });
    } catch (err) {
      console.error('Delete Comp Off request error:', err);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },
};

module.exports = {
  ...compOffController,
  parseDateOnly,
};
