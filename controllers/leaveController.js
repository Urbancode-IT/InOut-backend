// -----------------------------
// 📁 controllers/leaveController.js
// -----------------------------
const LeaveRequest = require('../models/LeaveRequest');
const transporter = require('../config/emailConfig');
const User = require('../models/User');
const axios = require('axios');
const {
  notifyLeaveApproved,
  notifyLeaveCleared,
} = require('../services/seyalAttendanceService');
const {
  MONTHLY_LEAVE_LIMITS,
  isAllowedLeaveType,
  isForgotPunchLeaveType,
} = require('../utils/leaveTypes');

/** Parse leave dates in local calendar (avoids UTC shift on YYYY-MM-DD). */
function startOfLocalDay(date) {
  if (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(date)) {
    const [y, m, d] = date.slice(0, 10).split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const d = new Date(date);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/** Count calendar days of a leave that fall in a given year/month (0-indexed month). */
function countDaysInMonth(fromDate, toDate, year, month) {
  const start = startOfLocalDay(fromDate);
  const end = startOfLocalDay(toDate);
  if (end < start) return 0;

  let count = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    if (cursor.getFullYear() === year && cursor.getMonth() === month) {
      count += 1;
    }
    cursor.setDate(cursor.getDate() + 1);
  }
  return count;
}

/** Months touched by a date range → [{ year, month }, ...] */
function monthsTouched(fromDate, toDate) {
  const start = startOfLocalDay(fromDate);
  const end = startOfLocalDay(toDate);
  const months = [];
  const cursor = new Date(start.getFullYear(), start.getMonth(), 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 1);
  while (cursor <= last) {
    months.push({ year: cursor.getFullYear(), month: cursor.getMonth() });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return months;
}

const leaveController = {
  applyLeave: async (req, res) => {
    try {
      const { fromDate, toDate, reason, leaveType } = req.body;
      if (!fromDate || !toDate || !reason) {
        return res.status(400).json({ error: 'Missing fields' });
      }
      if (!isAllowedLeaveType(leaveType)) {
        return res.status(400).json({ error: 'Invalid leave type' });
      }
      if (startOfLocalDay(fromDate) > startOfLocalDay(toDate)) {
        return res.status(400).json({ error: 'From Date should not be after To Date' });
      }
      const user = await User.findById(req.user._id);
      if (!user) return res.status(404).json({ error: 'User not found' });

      // Enforce monthly quota for Casual / Sick / Emergency only.
      if (MONTHLY_LEAVE_LIMITS[leaveType] != null) {
        const existing = await LeaveRequest.find({
          user: user._id,
          leaveType,
          status: { $in: ['Pending', 'Approved'] },
        });

        for (const { year, month } of monthsTouched(fromDate, toDate)) {
          const used = existing.reduce(
            (sum, leave) => sum + countDaysInMonth(leave.fromDate, leave.toDate, year, month),
            0
          );
          const requesting = countDaysInMonth(fromDate, toDate, year, month);
          const limit = MONTHLY_LEAVE_LIMITS[leaveType];
          if (used + requesting > limit) {
            const monthLabel = new Date(year, month, 1).toLocaleString('en-IN', {
              month: 'long',
              year: 'numeric',
            });
            return res.status(400).json({
              error: `Monthly ${leaveType} leave limit reached for ${monthLabel}. Only ${limit} ${leaveType} leave day(s) allowed per month (already used: ${used}).`,
            });
          }
        }
      }

      // Forgot punch is attendance correction, not leave — auto-approve so reports count Present.
      const leave = new LeaveRequest({
        user: user._id,
        fromDate,
        toDate,
        reason,
        leaveType,
        status: isForgotPunchLeaveType(leaveType) ? 'Approved' : 'Pending',
      });

      await leave.save();

      // Leave covering the missed locked day unlocks In-Out as soon as it is submitted.
      let inoutUnlocked = false;
      if (user.inoutBlocked && user.inoutBlockedForDate) {
        const {
          clearInoutBlock,
          leaveCoversDateKey,
        } = require('../utils/missedAttendanceLock');
        if (leaveCoversDateKey(leave, user.inoutBlockedForDate)) {
          clearInoutBlock(user);
          await user.save();
          inoutUnlocked = true;
        }
      }

      const leaveDays =
        Math.ceil(
          (new Date(toDate) - new Date(fromDate)) / (1000 * 60 * 60 * 24)
        ) + 1;
      const fromDateLabel = new Date(fromDate).toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
      });
      const toDateLabel = new Date(toDate).toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
      });
      const submittedAt = new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
      });
      const positionLabel = [user.position, user.company]
        .filter((part) => String(part || '').trim())
        .join(' – ') || 'N/A';
      const companyLabel = user.company || 'Urbancode';
      const adminPanelUrl = 'https://inout.urbancode.tech/';

      const mailOptions = {
        from: `InOut Portal <${process.env.NOTIFY_EMAIL}>`,
        to: [
          process.env.NOTIFY_EMAIL,
          'admin@urbancode.in',
          'krithika@urbancode.in',
          'wepenit2020@gmail.com',
          'jayaprathap.rajan27@gmail.com',

        ],
        subject: 'New Leave Request Submitted – InOut',
        text: `Dear HR Team,

A new leave request has been submitted through the InOut Employee Management System and requires your review.

Employee Details

- Employee Name: ${user.name}
- Email Address: ${user.email}
- Position: ${positionLabel}

Leave Details

- Leave Dates: ${fromDateLabel} to ${toDateLabel}
- Total Days: ${leaveDays}
- Leave Type: ${leaveType || 'N/A'}
- Reason: ${reason}

Action Required

Please log in to the InOut Admin Panel to review this request and approve or reject it.
${adminPanelUrl}

Submitted On: ${submittedAt}

Best regards,
${companyLabel} InOut HR Team

This is an automated notification from the InOut Employee Management System.

Please do not reply to this email.`,
        html: `
          <!DOCTYPE html>
          <html lang="en">
          <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="Content-Type" content="text/html; charset=UTF-8"></head>
          <body style="margin: 0; padding: 0; background:#f4f6fb;">
          <div style="font-family: 'Segoe UI', Arial, sans-serif; max-width: 600px; margin: 0 auto; border: 1px solid #e0e8ff; border-radius: 12px; padding: 25px; background: #ffffff; color:#1f2937; line-height:1.65;">
    <h2 style="color: #1d4ed8; margin: 0 0 18px; font-size: 22px;">New Leave Request Submitted</h2>
    <p style="margin:0 0 14px;">Dear HR Team,</p>
    <p style="margin:0 0 18px;">A new leave request has been submitted through the InOut Employee Management System and requires your review.</p>

    <p style="margin:0 0 8px;font-size:16px;font-weight:700;color:#0b2d67;">Employee Details</p>
    <ul style="margin:0 0 18px;padding-left:20px;">
      <li><strong>Employee Name:</strong> ${user.name}</li>
      <li><strong>Email Address:</strong> ${user.email}</li>
      <li><strong>Position:</strong> ${positionLabel}</li>
    </ul>

    <p style="margin:0 0 8px;font-size:16px;font-weight:700;color:#0b2d67;">Leave Details</p>
    <ul style="margin:0 0 18px;padding-left:20px;">
      <li><strong>Leave Dates:</strong> ${fromDateLabel} to ${toDateLabel}</li>
      <li><strong>Total Days:</strong> ${leaveDays}</li>
      <li><strong>Leave Type:</strong> ${leaveType || 'N/A'}</li>
      <li><strong>Reason:</strong> ${reason}</li>
    </ul>

    <div style="background-color: #eef2ff; border-left: 4px solid #1d4ed8; padding: 15px; border-radius: 0 8px 8px 0; margin-bottom: 20px;">
        <p style="margin: 0 0 8px; font-weight: 600; color: #1d4ed8;">Action Required</p>
        <p style="margin: 0 0 14px; font-size: 14px; color: #4b5563;">
            Please log in to the InOut Admin Panel to review this request and approve or reject it.
        </p>
        <p style="margin:0;">
          <a href="${adminPanelUrl}" style="background:#1d4ed8;color:#ffffff;text-decoration:none;padding:11px 18px;border-radius:6px;display:inline-block;font-weight:700;font-size:14px;">Open Admin Panel</a>
        </p>
    </div>

    <p style="margin:0 0 18px;font-size:14px;color:#4b5563;"><strong>Submitted On:</strong> ${submittedAt}</p>
    <p style="margin:0 0 14px;">Best regards,<br/><strong>${companyLabel} InOut HR Team</strong></p>
    <p style="margin:0 0 4px;font-size:12px;color:#6b7280;">This is an automated notification from the InOut Employee Management System.</p>
    <p style="margin:0;font-size:12px;color:#6b7280;">Please do not reply to this email.</p>
</div>
          </body>
          </html>
        `
      };

      transporter.sendMail(mailOptions);


      // List of admin WhatsApp numbers (with country code, no "+")
      const adminNumbers = [
        '919003177131', //Sivagaminathan
        '919650308989',  // Krithika
        '919080258870',  // Jayaprathap

      ];

      // Dynamic WhatsApp message template
      // Dynamic WhatsApp message template
      function createWhatsAppTemplatePayload(number, user, fromDate, toDate, leaveType, reason) {
        const days =
          Math.ceil(
            (new Date(toDate) - new Date(fromDate)) /
            (1000 * 60 * 60 * 24)
          ) + 1;

        return {
          to: number, // No '+' prefix, AskEva expects digits only
          type: "template",
          template: {
            language: {
              policy: "deterministic",
              code: "en"
            },
            name: "leave_request_notification", // replace with your approved template name
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: user.company },
                  { type: "text", text: user.name },
                  { type: "text", text: user.position },
                  { type: "text", text: `${new Date(fromDate).toLocaleDateString()} → ${new Date(toDate).toLocaleDateString()}` },
                  { type: "text", text: `${days} days` },
                  { type: "text", text: leaveType || 'N/A' },
                  { type: "text", text: reason || 'No reason provided' },
                  { type: "text", text: `https://inout.urbancode.tech/` },
                  { type: "text", text: new Date().toLocaleString() }
                ]
              }
            ]
          }
        };
      }
      // Send to all admins
      async function notifyAdminsOnWhatsApp(user, fromDate, toDate, leaveType, reason) {
        for (const number of adminNumbers) {
          try {
            const payload = createWhatsAppTemplatePayload(number, user, fromDate, toDate, leaveType, reason);

            const res = await axios.post(
              `https://backend.askeva.io/v1/message/send-message?token=${process.env.ASKEVA_API_KEY}`,
              payload,
              {
                headers: { "Content-Type": "application/json" }
              }
            );

            console.log(`✅ Sent to ${number}:`, res.data);
          } catch (error) {
            console.error(`❌ Failed for ${number}:`, error.response?.data || error.message);
          }
        }
      }


      notifyAdminsOnWhatsApp();
      res.status(201).json({ message: 'Leave request submitted', inoutUnlocked });
    } catch (err) {
      console.error('Leave apply error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  getAllLeaveRequests: async (req, res) => {
    try {
      const requests = await LeaveRequest.find().populate('user', 'name email');
      res.json(requests);
    } catch (err) {
      console.error('Fetch leave requests error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  updateLeaveStatus: async (req, res) => {
    try {
      const { status } = req.body;
      if (!['Approved', 'Rejected'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status' });
      }

      const updated = await LeaveRequest.findByIdAndUpdate(
        req.params.id,
        { status },
        { new: true }
      ).populate('user', 'name email');

      if (!updated) {
        return res.status(404).json({ error: 'Leave request not found' });
      }
      // Check if user has email
      if (!updated.user?.email) {
        return res.status(400).json({ error: 'No email found for this user' });
      }

      const leaveStatus = status.toUpperCase();
      const decisionMessage =
        status === 'Approved'
          ? 'Your leave request has been approved.'
          : 'Your leave request has not been approved.';
      const employeeName = updated.user.name || 'Employee';
      const fromDateLabel = new Date(updated.fromDate).toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
      });
      const toDateLabel = new Date(updated.toDate).toLocaleDateString('en-IN', {
        timeZone: 'Asia/Kolkata',
      });
      const statusBadgeStyle =
        status === 'Approved'
          ? 'background-color:#d4edda;color:#155724;'
          : 'background-color:#f8d7da;color:#721c24;';

      const mailOptions = {
        from: `InOut Portal <${process.env.NOTIFY_EMAIL}>`,
        to: updated.user.email,
        subject: `Your Leave Request Has Been ${status}`,
        text: `Dear ${employeeName},

Your leave request has been reviewed by the HR / Admin Team.

Please find the decision and request details below.

Leave Request Status: ${leaveStatus}

Leave Details

- From Date: ${fromDateLabel}
- To Date: ${toDateLabel}
- Leave Type: ${updated.leaveType}
- Reason: ${updated.reason}

${decisionMessage}

If you have any questions or need further clarification, please contact the HR / Admin Team.

Best regards,
InOut HR Team
Urbancode`,
        html: `
                <!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
</head>
<body style="margin:0;padding:0;background:#f4f6fb;">
    <div style="font-family:'Segoe UI',Arial,sans-serif;line-height:1.65;color:#1f2937;max-width:600px;margin:0 auto;padding:24px;">
        <div style="border:1px solid #e0e0e0;border-radius:8px;padding:25px;background-color:#ffffff;">
            <p style="margin:0 0 14px;">Dear ${employeeName},</p>
            <p style="margin:0 0 14px;">Your leave request has been reviewed by the HR / Admin Team.</p>
            <p style="margin:0 0 14px;">Please find the decision and request details below.</p>

            <p style="margin:0 0 8px;"><strong>Leave Request Status:</strong></p>
            <p style="margin:0 0 18px;">
              <span style="display:inline-block;padding:6px 12px;border-radius:4px;font-weight:700;${statusBadgeStyle}">
                ${leaveStatus}
              </span>
            </p>

            <p style="margin:0 0 8px;font-size:16px;font-weight:700;color:#0b2d67;">Leave Details</p>
            <ul style="margin:0 0 18px;padding-left:20px;">
              <li><strong>From Date:</strong> ${fromDateLabel}</li>
              <li><strong>To Date:</strong> ${toDateLabel}</li>
              <li><strong>Leave Type:</strong> ${updated.leaveType}</li>
              <li><strong>Reason:</strong> ${updated.reason}</li>
            </ul>

            <p style="margin:0 0 14px;">${decisionMessage}</p>
            <p style="margin:0 0 22px;">If you have any questions or need further clarification, please contact the HR / Admin Team.</p>

            <p style="margin:0;">Best regards,<br/><strong>InOut HR Team</strong><br/>Urbancode</p>
        </div>
    </div>
</body>
</html>
      `
      };

      await transporter.sendMail(mailOptions);

      // Push leave / clear mark to Seyal (no-op until SEYAL_INOUT_ENABLED=true).
      // Forgot Check-In/Out is Present, not leave — never push as leave to Seyal.
      if (updated.user?.email && !isForgotPunchLeaveType(updated.leaveType)) {
        if (status === 'Approved') {
          notifyLeaveApproved({
            email: updated.user.email,
            fromDate: updated.fromDate,
            toDate: updated.toDate,
            leaveType: updated.leaveType,
            reason: updated.reason,
          });
        } else if (status === 'Rejected') {
          notifyLeaveCleared({
            email: updated.user.email,
            fromDate: updated.fromDate,
            toDate: updated.toDate,
          });
        }
      }

      // Approved leave that covers the missed locked day unlocks In-Out automatically.
      let inoutUnlocked = false;
      if (status === 'Approved' && updated.user?._id) {
        const {
          clearInoutBlock,
          leaveCoversDateKey,
        } = require('../utils/missedAttendanceLock');
        const lockedUser = await User.findById(updated.user._id);
        if (
          lockedUser?.inoutBlocked &&
          lockedUser.inoutBlockedForDate &&
          leaveCoversDateKey(updated, lockedUser.inoutBlockedForDate)
        ) {
          clearInoutBlock(lockedUser);
          await lockedUser.save();
          inoutUnlocked = true;
        }
      }

      res.json({
        message: `Leave ${status.toLowerCase()}`,
        request: updated,
        inoutUnlocked,
      });
    } catch (err) {
      console.error('Update leave error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  getMyLeaves: async (req, res) => {
    try {
      const leaves = await LeaveRequest.find({ user: req.user._id }).sort({ createdAt: -1 });
      res.json(leaves);
    } catch (err) {
      console.error('Fetch my leaves error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  deleteLeaveRequest: async (req, res) => {
    try {
      const existing = await LeaveRequest.findById(req.params.id).populate(
        'user',
        'name email'
      );
      if (!existing) {
        return res.status(404).json({ error: 'Leave request not found' });
      }

      await LeaveRequest.findByIdAndDelete(req.params.id);

      // If approved leave is removed, clear Seyal mark for those days
      if (existing.status === 'Approved' && existing.user?.email) {
        notifyLeaveCleared({
          email: existing.user.email,
          fromDate: existing.fromDate,
          toDate: existing.toDate,
        });
      }

      res.json({ message: 'Leave request deleted successfully' });
    } catch (err) {
      console.error('Delete leave request error:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
};

module.exports = leaveController;
