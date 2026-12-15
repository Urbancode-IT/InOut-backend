const EodReport = require('../models/EodReport');
const User = require('../models/User');
const {
  pushEodToSeyal,
  fetchEodHistoryFromSeyal,
} = require('../services/seyalEodService');

const YMD = /^\d{4}-\d{2}-\d{2}$/;

/**
 * JWT historically had no email. Prefer token email; else load from User by id
 * so existing mobile sessions can still submit / pull Seyal history.
 */
const resolveUserEmail = async (req) => {
  const fromToken = String(req.user?.email || '').trim().toLowerCase();
  if (fromToken) return fromToken;
  const id = req.user?._id;
  if (!id) return '';
  const u = await User.findById(id).select('email').lean();
  return String(u?.email || '').trim().toLowerCase();
};

/** Today as YYYY-MM-DD in Asia/Kolkata. */
const istToday = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
};

const daysBetween = (from, to) => {
  const a = Date.parse(`${from}T00:00:00+05:30`);
  const b = Date.parse(`${to}T00:00:00+05:30`);
  return Math.round((b - a) / 86_400_000);
};

const addDaysYmd = (ymd, delta) => {
  const t = Date.parse(`${ymd}T12:00:00+05:30`) + delta * 86_400_000;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(t));
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
};

const stripHtml = (html) =>
  String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const ts = (v) => {
  const n = Date.parse(v);
  return Number.isFinite(n) ? n : 0;
};

const toClient = (doc) => ({
  date: doc.date,
  text: doc.text || '',
  summary: doc.text || '',
  tomorrow_plan: doc.tomorrowPlan || '',
  blockers: doc.blockers || '',
  hours_worked: doc.hoursWorked ?? null,
  team: doc.team || '',
  external_ref: doc.externalRef || '',
  report_id: doc.seyalReportId ?? null,
  submittedAt: doc.submittedAt || doc.updatedAt || doc.createdAt,
  sent: !!doc.seyalOk,
  source: doc.source || (doc.seyalOk ? 'inout' : 'local'),
});

const normalizeRemote = (r) => {
  const date = String(r.report_date || r.reportDate || r.date || '').slice(0, 10);
  if (!YMD.test(date)) return null;
  const text =
    String(r.summary || r.text || r.achievements || '').trim() ||
    stripHtml(r.summary_html || r.html || r.achievements_html);
  return {
    date,
    text,
    summary: text,
    tomorrow_plan: r.tomorrow_plan || r.tomorrowPlan || '',
    blockers: r.blockers || '',
    hours_worked: r.hours_worked ?? r.hoursWorked ?? null,
    team: r.team || '',
    external_ref: r.external_ref || r.externalRef || '',
    report_id: r.report_id ?? r.reportId ?? null,
    submittedAt: r.edited_at || r.created_at || r.submittedAt || r.updatedAt || r.createdAt || null,
    sent: true,
    source: r.source || 'seyal',
  };
};

/**
 * Pick which copy to show for a date.
 * - Unsent local draft never hides a Seyal/InOut-synced report.
 * - Otherwise newer submittedAt wins (so Seyal edits appear in InOut and vice versa).
 */
const preferReport = (a, b) => {
  if (!a) return b;
  if (!b) return a;
  if (a.sent && !b.sent) return a;
  if (b.sent && !a.sent) return b;
  return ts(b.submittedAt) >= ts(a.submittedAt) ? b : a;
};

/** Persist a Seyal (or merged) report into InOut DB so it shows offline and on later opens. */
const mirrorRemoteToDb = async (userId, email, rec) => {
  if (!rec?.date || !rec.text) return null;
  const existing = await EodReport.findOne({ user: userId, date: rec.date }).lean();
  const existingClient = existing ? toClient(existing) : null;
  const winner = preferReport(existingClient, rec);
  // Only write when remote (or merge winner) should replace what we store.
  if (existing && winner === existingClient) {
    // Still refresh Seyal ids / external_ref if we learned them.
    const patch = {};
    if (!existing.externalRef && rec.external_ref) patch.externalRef = rec.external_ref;
    if (!existing.seyalReportId && rec.report_id) patch.seyalReportId = rec.report_id;
    if (Object.keys(patch).length) {
      return EodReport.findOneAndUpdate(
        { user: userId, date: rec.date },
        { $set: patch },
        { new: true }
      );
    }
    return existing;
  }

  return EodReport.findOneAndUpdate(
    { user: userId, date: rec.date },
    {
      email,
      text: winner.text || rec.text,
      tomorrowPlan: winner.tomorrow_plan || '',
      blockers: winner.blockers || '',
      hoursWorked: winner.hours_worked ?? null,
      team: winner.team || '',
      externalRef: winner.external_ref || existing?.externalRef || '',
      seyalReportId: winner.report_id ?? existing?.seyalReportId ?? null,
      submittedAt: winner.submittedAt ? new Date(winner.submittedAt) : new Date(),
      seyalOk: true,
      seyalStatus: 200,
      source: winner.source || 'seyal',
    },
    { upsert: true, new: true, setDefaultsOnInsert: true }
  );
};

const submitEod = async (req, res) => {
  try {
    const email = await resolveUserEmail(req);
    if (!email) {
      return res.status(400).json({ error: 'User email missing from token' });
    }

    const today = istToday();
    const date = String(req.body?.date || req.body?.report_date || req.body?.reportDate || today)
      .trim()
      .slice(0, 10);
    const text = String(
      req.body?.summary || req.body?.text || req.body?.achievements || ''
    ).trim();
    const tomorrowPlan = String(
      req.body?.tomorrow_plan || req.body?.tomorrowPlan || ''
    ).trim();
    const blockers = String(req.body?.blockers || '').trim();
    const team = String(req.body?.team || '').trim();
    const hoursRaw = req.body?.hours_worked ?? req.body?.hoursWorked;
    const hoursWorked =
      hoursRaw === undefined || hoursRaw === null || hoursRaw === ''
        ? null
        : Number(hoursRaw);

    if (!YMD.test(date)) {
      return res.status(400).json({ error: 'date (YYYY-MM-DD) is required' });
    }
    if (!text) {
      return res.status(400).json({ error: 'summary (plain text) is required' });
    }
    if (text.length > 10_000) {
      return res.status(400).json({ error: 'summary must be ≤ 10,000 characters' });
    }
    if (date > today) {
      return res.status(400).json({ error: 'report_date cannot be in the future' });
    }
    if (daysBetween(date, today) > 7) {
      return res.status(400).json({ error: 'report_date must be within the last 7 days' });
    }
    if (hoursWorked != null && (Number.isNaN(hoursWorked) || hoursWorked < 0 || hoursWorked > 24)) {
      return res.status(400).json({ error: 'hours_worked must be between 0 and 24' });
    }

    // Stable external_ref → Seyal upserts instead of creating duplicates.
    // Prefer any external_ref already mirrored from Seyal so InOut edits update that row.
    const existing = await EodReport.findOne({ user: req.user._id, date }).lean();
    const externalRef =
      String(req.body?.external_ref || req.body?.externalRef || '').trim() ||
      existing?.externalRef ||
      `inout-eod-${req.user._id}-${date}`;

    const seyal = await pushEodToSeyal({
      email,
      date,
      summary: text,
      externalRef,
      tomorrowPlan: tomorrowPlan || undefined,
      blockers: blockers || undefined,
      hoursWorked: hoursWorked,
      team: team || undefined,
    });
    const seyalOk = !!seyal.ok;
    const seyalStatus = seyal.status ?? null;
    const seyalReportId =
      seyal.data?.report_id ?? seyal.data?.reportId ?? existing?.seyalReportId ?? null;

    const doc = await EodReport.findOneAndUpdate(
      { user: req.user._id, date },
      {
        email,
        text,
        tomorrowPlan,
        blockers,
        hoursWorked,
        team,
        externalRef,
        seyalReportId,
        submittedAt: new Date(),
        seyalOk,
        seyalStatus,
        source: 'inout',
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    if (!seyalOk && !seyal.skipped) {
      const status =
        seyal.status === 400 || seyal.status === 403 || seyal.status === 404 || seyal.status === 409
          ? seyal.status
          : 502;
      return res.status(status).json({
        error: seyal.message || 'Saved locally but Seyal rejected the EOD',
        seyal,
        report: toClient(doc),
      });
    }

    res.status(existing ? 200 : 201).json({
      ok: true,
      seyal: seyal.skipped
        ? { skipped: true, reason: seyal.reason }
        : {
            ok: true,
            status: seyal.status,
            report_id: seyalReportId,
            updated: !!seyal.data?.updated,
          },
      report: toClient(doc),
    });
  } catch (err) {
    console.error('EOD submit error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

const getEodHistory = async (req, res) => {
  try {
    const limit = Math.min(Number(req.query.limit) || 30, 90);
    const today = istToday();
    let to = String(req.query.to || today).slice(0, 10);
    let from = String(req.query.from || '').slice(0, 10);
    if (!YMD.test(to)) to = today;
    if (!YMD.test(from)) {
      const span = Math.min(Math.max(limit - 1, 0), 30);
      from = addDaysYmd(to, -span);
    }
    if (daysBetween(from, to) > 31) {
      return res.status(400).json({ error: 'Date range cannot exceed 31 days' });
    }

    const email = await resolveUserEmail(req);
    let remote = [];
    let seyalSync = { ok: false, skipped: true, reason: 'no_email' };
    if (email) {
      const remoteRes = await fetchEodHistoryFromSeyal(email, { from, to });
      remote = remoteRes.reports || [];
      seyalSync = {
        ok: !!remoteRes.ok,
        skipped: !!remoteRes.skipped,
        reason: remoteRes.reason || null,
        status: remoteRes.status ?? null,
        count: remote.length,
      };
      if (!remoteRes.ok && !remoteRes.skipped) {
        console.warn('[EOD] Seyal history pull failed', {
          email,
          status: remoteRes.status,
          reason: remoteRes.reason,
        });
      }
    }

    // Mirror Seyal → InOut DB so Seyal-filed EODs show up and stay on later opens.
    for (const r of remote) {
      const rec = normalizeRemote(r);
      if (!rec) continue;
      try {
        await mirrorRemoteToDb(req.user._id, email, rec);
      } catch (err) {
        console.warn('[EOD] mirror failed', rec.date, err.message);
      }
    }

    const local = await EodReport.find({
      user: req.user._id,
      date: { $gte: from, $lte: to },
    })
      .sort({ date: -1 })
      .lean();

    const byDate = new Map();
    for (const r of remote) {
      const rec = normalizeRemote(r);
      if (rec) byDate.set(rec.date, preferReport(byDate.get(rec.date), rec));
    }
    for (const doc of local) {
      const rec = toClient(doc);
      byDate.set(rec.date, preferReport(byDate.get(rec.date), rec));
    }

    const reports = [...byDate.values()]
      .sort((a, b) => (a.date < b.date ? 1 : -1))
      .slice(0, limit);

    res.json({ email, from, to, reports, seyal: seyalSync });
  } catch (err) {
    console.error('EOD history error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

const getEodByDate = async (req, res) => {
  try {
    const date = String(req.params.date || '').slice(0, 10);
    if (!YMD.test(date)) {
      return res.status(400).json({ error: 'Invalid date' });
    }

    const email = await resolveUserEmail(req);
    let remoteHit = null;
    if (email) {
      const remoteRes = await fetchEodHistoryFromSeyal(email, { from: date, to: date });
      remoteHit = (remoteRes.reports || []).map(normalizeRemote).find(Boolean) || null;
      if (remoteHit) {
        try {
          await mirrorRemoteToDb(req.user._id, email, remoteHit);
        } catch (err) {
          console.warn('[EOD] mirror by date failed', date, err.message);
        }
      }
    }

    const doc = await EodReport.findOne({ user: req.user._id, date });
    const local = doc ? toClient(doc) : null;
    const report = preferReport(local, remoteHit);
    if (!report) return res.status(404).json({ error: 'Not found' });
    return res.json({ report });
  } catch (err) {
    console.error('EOD get error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
};

module.exports = { submitEod, getEodHistory, getEodByDate };
