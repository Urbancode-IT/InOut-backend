const FRONTEND_BASE = 'https://inout.urbancode.tech';

const URLS = {
  checkIn: `${FRONTEND_BASE}/attendance?action=checkin`,
  checkOut: `${FRONTEND_BASE}/attendance?action=checkout`,
  applyLeave: `${FRONTEND_BASE}/apply-leave`,
};

/** Format YYYY-MM-DD or Date for reminder body {date}. Defaults to today (IST). */
const formatReminderDate = (dateInput) => {
  if (typeof dateInput === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    const [y, m, d] = dateInput.split('-').map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d, 6, 30));
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(utc);
  }
  const d = dateInput instanceof Date ? dateInput : new Date();
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(d);
};

const brandHeader = `
  <tr>
    <td style="background-color:#0b2d67;padding:20px 24px;border-radius:12px 12px 0 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td style="font-family:Segoe UI,Arial,sans-serif;color:#ffffff;font-size:18px;font-weight:700;letter-spacing:0.3px;">
            Urbancode
          </td>
          <td align="right" style="font-family:Segoe UI,Arial,sans-serif;color:#c7d7f5;font-size:12px;">
            InOut Attendance
          </td>
        </tr>
      </table>
    </td>
  </tr>
`;

const footer = `
  <tr>
    <td style="padding:20px 24px 8px 24px;border-top:1px solid #e5e7eb;">
      <p style="margin:0 0 8px 0;font-family:Segoe UI,Arial,sans-serif;font-size:12px;line-height:1.5;color:#6b7280;text-align:center;">
        This is an automated email from<br/>
        <strong style="color:#374151;">Urbancode InOut Attendance System</strong><br/>
        Please do not reply to this email.
      </p>
      <p style="margin:0;font-family:Segoe UI,Arial,sans-serif;font-size:12px;color:#9ca3af;text-align:center;">
        &copy; Urbancode
      </p>
    </td>
  </tr>
`;

const wrapEmail = (title, bodyHtml) => `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#f3f4f6;padding:24px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background-color:#ffffff;border-radius:12px;border:1px solid #e5e7eb;">
          ${brandHeader}
          <tr>
            <td style="padding:28px 24px 8px 24px;font-family:Segoe UI,Arial,sans-serif;color:#111827;">
              ${bodyHtml}
            </td>
          </tr>
          ${footer}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>
`;

const primaryButton = (label, href) => `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 16px 0;">
    <tr>
      <td align="center" bgcolor="#0b2d67" style="border-radius:8px;">
        <a href="${href}" target="_blank"
           style="display:inline-block;padding:12px 22px;font-family:Segoe UI,Arial,sans-serif;font-size:14px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:8px;">
          ${label}
        </a>
      </td>
    </tr>
  </table>
`;

const secondaryButton = (label, href) => `
  <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 8px 0;">
    <tr>
      <td align="center" bgcolor="#eef2ff" style="border-radius:8px;border:1px solid #c7d2fe;">
        <a href="${href}" target="_blank"
           style="display:inline-block;padding:11px 20px;font-family:Segoe UI,Arial,sans-serif;font-size:14px;font-weight:600;color:#0b2d67;text-decoration:none;border-radius:8px;">
          ${label}
        </a>
      </td>
    </tr>
  </table>
`;

const buildCheckInReminderHtml = (employeeName, date) => {
  const name = employeeName || 'Team Member';
  const dateLabel = formatReminderDate(date);
  const checkInUrl = URLS.checkIn;
  const leaveUrl = URLS.applyLeave;

  return wrapEmail(
    'Reminder: Please Complete Your Check-In',
    `
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Dear ${name},
      </p>
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        This is a reminder that our records indicate you have not yet completed your check-in for today (${dateLabel}).
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.6;color:#374151;">
        Please complete your check-in through the InOut Employee Portal at your earliest convenience.
      </p>
      ${primaryButton('Check In Now', checkInUrl)}
      <p style="margin:18px 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        If you are unable to attend work today, please submit a leave request through the portal.
      </p>
      ${secondaryButton('Apply for Leave', leaveUrl)}
      <p style="margin:22px 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Best regards,<br/>
        <strong>HR Team</strong><br/>
        Urbancode
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">
        This is an automated reminder from the InOut Employee Management System.
      </p>
    `
  );
};

const buildCheckoutReminderHtml = (employeeName, { finalReminder = false, date } = {}) => {
  const name = employeeName || 'Team Member';
  const dateLabel = formatReminderDate(date);
  const checkOutUrl = URLS.checkOut;

  if (finalReminder) {
    return wrapEmail(
      'Final Reminder: Pending Check-Out',
      `
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Dear ${name},
      </p>
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        This is a final reminder that your check-out for today (${dateLabel}) has not yet been recorded in the InOut system.
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.6;color:#374151;">
        Please complete your check-out as soon as possible using the link below:
      </p>
      ${primaryButton('Complete Check-Out', checkOutUrl)}
      <p style="margin:18px 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        If you have already completed your check-out, please disregard this message.
      </p>
      <p style="margin:22px 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Best regards,<br/>
        <strong>HR Team</strong><br/>
        Urbancode
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">
        This is an automated reminder from the InOut Employee Management System.
      </p>
    `
    );
  }

  return wrapEmail(
    'Reminder: Please Complete Your Check-Out',
    `
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Dear ${name},
      </p>
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Our records indicate that your check-out for today (${dateLabel}) is still pending.
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.6;color:#374151;">
        Please complete your check-out through the InOut Employee Portal before the end of your workday.
      </p>
      ${primaryButton('Complete Check-Out', checkOutUrl)}
      <p style="margin:18px 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        If you have already checked out, please disregard this reminder.
      </p>
      <p style="margin:22px 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Best regards,<br/>
        <strong>HR Team</strong><br/>
        Urbancode
      </p>
      <p style="margin:0;font-size:13px;line-height:1.5;color:#6b7280;">
        This is an automated reminder from the InOut Employee Management System.
      </p>
    `
  );
};

const buildMeetingCallReminderHtml = (
  employeeName,
  { title, whenLabel, callName, detail }
) =>
  wrapEmail(
    title,
    `
      <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;color:#0b2d67;">
        ${title}
      </h1>
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        Dear ${employeeName || 'Team Member'},
      </p>
      <p style="margin:0 0 14px 0;font-size:15px;line-height:1.6;color:#374151;">
        This is a reminder that the <strong>${callName}</strong> is scheduled for
        <strong>${whenLabel}</strong> today.
      </p>
      <p style="margin:0 0 18px 0;font-size:15px;line-height:1.6;color:#374151;">
        ${detail}
      </p>
      <p style="margin:22px 0 0 0;font-size:15px;line-height:1.6;color:#374151;">
        Regards,<br/>
        <strong>HR Team</strong><br/>
        Urbancode
      </p>
    `
  );

const buildItStatusCallReminderHtml = (employeeName) =>
  buildMeetingCallReminderHtml(employeeName, {
    title: 'Reminder: IT Status Call at 12:00 PM',
    whenLabel: '12:00 PM IST',
    callName: 'IT Status Call',
    detail: 'Please join the IT Status Call on time and be ready with your updates.',
  });

const buildConsultancyCallReminderHtml = (employeeName) =>
  buildMeetingCallReminderHtml(employeeName, {
    title: 'Reminder: Consultancy Call at 3:00 PM',
    whenLabel: '3:00 PM IST',
    callName: 'Consultancy Call',
    detail: 'Please join the Consultancy Call on time.',
  });

module.exports = {
  FRONTEND_BASE,
  URLS,
  buildCheckInReminderHtml,
  buildCheckoutReminderHtml,
  buildItStatusCallReminderHtml,
  buildConsultancyCallReminderHtml,
};
