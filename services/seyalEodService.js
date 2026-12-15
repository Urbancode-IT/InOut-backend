const axios = require('axios');

/** Same path for POST (submit) and GET (history with ?email&from&to). */
const DEFAULT_URL = 'https://api.seyal.urbancode.in/api/integrations/inout/eod';

const isEnabled = () => {
  if (process.env.SEYAL_INOUT_ENABLED === 'false') return false;
  if (process.env.SEYAL_INOUT_ENABLED === 'true') return true;
  return false;
};

const getConfig = () => {
  const key = String(process.env.SEYAL_INOUT_KEY || '').trim();
  const base = String(
    process.env.SEYAL_API_BASE_URL || 'https://api.seyal.urbancode.in'
  )
    .trim()
    .replace(/\/+$/, '');
  const url = String(
    process.env.SEYAL_INOUT_EOD_URL || `${base}/api/integrations/inout/eod`
  ).trim();
  return { key, url };
};

/**
 * POST /api/integrations/inout/eod
 * Plain-text summary only. Prefer external_ref so re-submits upsert instead of duplicating.
 */
const pushEodToSeyal = async ({
  email,
  date,
  summary,
  externalRef,
  tomorrowPlan,
  blockers,
  hoursWorked,
  team,
}) => {
  if (!isEnabled()) {
    return { skipped: true, reason: 'disabled' };
  }

  const { key, url } = getConfig();
  if (!key) {
    console.warn('[Seyal EOD] SEYAL_INOUT_KEY not set — skip push');
    return { skipped: true, reason: 'no_key' };
  }
  if (!email || !summary) {
    return { skipped: true, reason: 'empty' };
  }

  const body = {
    email: String(email).trim().toLowerCase(),
    summary: String(summary).slice(0, 10_000),
  };
  if (date) {
    const d = String(date).slice(0, 10);
    body.report_date = d;
    body.date = d; // alias accepted by Seyal
  }
  if (externalRef) body.external_ref = String(externalRef).slice(0, 200);
  if (tomorrowPlan) body.tomorrow_plan = String(tomorrowPlan).slice(0, 5_000);
  if (blockers) body.blockers = String(blockers).slice(0, 5_000);
  if (hoursWorked != null && hoursWorked !== '') {
    const n = Number(hoursWorked);
    if (!Number.isNaN(n)) body.hours_worked = n;
  }
  if (team) body.team = String(team).trim();

  try {
    const res = await axios.post(url, body, {
      headers: {
        'Content-Type': 'application/json',
        'X-InOut-Key': key,
      },
      timeout: 20_000,
      validateStatus: () => true,
    });

    if (res.status >= 200 && res.status < 300) {
      return { ok: true, status: res.status, data: res.data };
    }

    console.error(`[Seyal EOD] push failed ${res.status}:`, res.data);
    return {
      ok: false,
      status: res.status,
      data: res.data,
      message: res.data?.message || res.data?.error,
      retryable: res.status >= 500 || res.status === 503,
    };
  } catch (err) {
    console.error('[Seyal EOD] push error:', err.message);
    return { ok: false, reason: err.message, retryable: true };
  }
};

/**
 * GET /api/integrations/inout/eod?email=&from=&to=
 * Max range 31 days. Defaults on Seyal: last 7 IST days.
 */
const fetchEodHistoryFromSeyal = async (email, { from, to } = {}) => {
  if (!isEnabled()) {
    return { skipped: true, reason: 'disabled', reports: [] };
  }

  const { key, url } = getConfig();
  if (!key) {
    return { skipped: true, reason: 'no_key', reports: [] };
  }

  const params = { email: String(email || '').trim().toLowerCase() };
  if (from) params.from = String(from).slice(0, 10);
  if (to) params.to = String(to).slice(0, 10);

  try {
    const res = await axios.get(url, {
      params,
      headers: { 'X-InOut-Key': key },
      timeout: 20_000,
      validateStatus: () => true,
    });

    if (res.status < 200 || res.status >= 300) {
      console.error(`[Seyal EOD] history failed ${res.status}:`, res.data);
      return { ok: false, status: res.status, data: res.data, reports: [] };
    }

    const raw = res.data;
    const list = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.reports)
        ? raw.reports
        : Array.isArray(raw?.data)
          ? raw.data
          : [];

    return { ok: true, status: res.status, reports: list };
  } catch (err) {
    console.error('[Seyal EOD] history error:', err.message);
    return { ok: false, reason: err.message, reports: [] };
  }
};

module.exports = {
  isEnabled,
  pushEodToSeyal,
  fetchEodHistoryFromSeyal,
  DEFAULT_URL,
};
