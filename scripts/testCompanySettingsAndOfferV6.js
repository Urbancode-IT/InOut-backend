/**
 * Verification tests for CompanySettings model/controller, admin route auth,
 * company isolation (Urbancode vs Jobzenter), and Offer Letter v6 snapshot
 * backward compatibility.
 *
 * Run: node scripts/testCompanySettingsAndOfferV6.js
 */
const buffer = require('buffer');
if (!buffer.SlowBuffer) {
  buffer.SlowBuffer = buffer.Buffer;
}

const assert = require('assert');
const CompanySettings = require('../models/CompanySettings');
const { DEFAULT_COMPANY_SETTINGS } = CompanySettings;
const {
  getCompanySettings,
  updateCompanySettings,
  proxyCompanyAsset,
} = require('../controllers/companySettingsController');
const { snapshotOfferDetails } = require('../services/offerLetterService');
const adminRoutes = require('../routes/adminRoutes');

function testCompanyDefaultsIsolation() {
  const uc = DEFAULT_COMPANY_SETTINGS.urbancode;
  const jz = DEFAULT_COMPANY_SETTINGS.jobzenter;

  assert.strictEqual(uc.companyKey, 'urbancode');
  assert.strictEqual(uc.legalName, 'Urbancode Edutech Solutions Pvt. Ltd.');
  assert.strictEqual(uc.cin, 'U46512TN2025PTC175901');
  assert.strictEqual(uc.gstin, '33AADCU7262Q1ZR');
  assert.strictEqual(uc.salaryConfig.basicPercent, 50);
  assert.strictEqual(uc.salaryConfig.hraPercent, 25);
  assert.strictEqual(uc.salaryConfig.conveyanceMonthly, 1600);

  assert.strictEqual(jz.companyKey, 'jobzenter');
  assert.strictEqual(jz.cin, '', 'Jobzenter must not inherit Urbancode CIN');
  assert.strictEqual(jz.gstin, '', 'Jobzenter must not inherit Urbancode GSTIN');
  assert.strictEqual(jz.address, '', 'Jobzenter must not inherit Urbancode address');
  assert.strictEqual(jz.hrEmail, '', 'Jobzenter must not inherit Urbancode HR email');
  assert.ok(!jz.legalName.toLowerCase().includes('urbancode'));
  console.log('✓ CompanySettings defaults isolate Urbancode and Jobzenter');
}

function testSnapshotBackwardCompatibility() {
  // Exact 19 legacy keys used before v6 upgrade
  const legacyObj = {
    candidateName: 'Jane Doe',
    email: 'jane@example.com',
    phone: '9876543210',
    addressLine1: '10 Main St',
    addressLine2: 'Chennai',
    designation: 'Software Engineer',
    department: 'Engineering',
    company: 'Urbancode Edutech Solutions Pvt. Ltd.',
    salary: '300000',
    joiningDate: '2026-12-21',
    offerDate: '2026-12-16',
    probationPeriod: '6 months',
    noticePeriod: '2 months',
    workingHours: '9:30 AM to 6:30 PM',
    workLocation: 'Chennai',
    workLocationBranch: 'Chennai - Pallikaranai',
    reportingManager: 'Lead',
    employmentType: 'Full-Time',
    letterTemplate: 'Standard',
  };

  const legacySnap = snapshotOfferDetails(legacyObj);
  const parsed = JSON.parse(legacySnap);
  assert.strictEqual(Object.keys(parsed).length, 19, 'Legacy records must produce exact 19-key snapshot');
  assert.strictEqual(parsed.salary, '300000');

  // Adding v6 fields updates snapshot cleanly
  const v6Snap = snapshotOfferDetails({
    ...legacyObj,
    companyKey: 'urbancode',
    monthlyGross: 25000,
    annualCtc: 300000,
    salaryBreakup: {
      basic: 12500,
      hra: 6250,
      conveyance: 1600,
      otherAllowance: 4650,
      monthlyGross: 25000,
      annualCtc: 300000,
    },
  });
  assert.notStrictEqual(legacySnap, v6Snap);
  const v6Parsed = JSON.parse(v6Snap);
  assert.strictEqual(v6Parsed.monthlyGross, '25000');
  assert.strictEqual(v6Parsed.salaryBreakup.otherAllowance, '4650');
  console.log('✓ snapshotOfferDetails maintains legacy compatibility and tracks v6 fields');
}

function testAdminRoutesProtected() {
  const routes = adminRoutes.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route.path,
      methods: Object.keys(layer.route.methods),
      middlewareCount: layer.route.stack.length,
    }));

  const settingsGet = routes.find((r) => r.path === '/company-settings' && r.methods.includes('get'));
  const settingsPut = routes.find((r) => r.path === '/company-settings' && r.methods.includes('put'));
  const assetPost = routes.find((r) => r.path === '/company-settings/upload-asset' && r.methods.includes('post'));
  const proxyGet = routes.find((r) => r.path === '/company-settings/asset-proxy' && r.methods.includes('get'));

  assert.ok(settingsGet && settingsGet.middlewareCount >= 3, 'GET /company-settings must have auth + admin middleware');
  assert.ok(settingsPut && settingsPut.middlewareCount >= 3, 'PUT /company-settings must have auth + admin middleware');
  assert.ok(assetPost && assetPost.middlewareCount >= 4, 'POST /company-settings/upload-asset must have auth + admin + upload middleware');
  assert.ok(proxyGet && proxyGet.middlewareCount >= 3, 'GET /company-settings/asset-proxy must have auth + admin middleware');
  console.log('✓ All /api/admin/company-settings routes mounted with admin auth middleware');
}

async function testControllerCrudAndProxyGuard() {
  // Mock CompanySettings.findOne / create / findOneAndUpdate in-memory
  const store = new Map();
  const origFindOne = CompanySettings.findOne;
  const origCreate = CompanySettings.create;
  const origFindOneAndUpdate = CompanySettings.findOneAndUpdate;

  const wrapDoc = (doc) => {
    if (!doc) return null;
    const obj = {
      ...doc,
      defaultOffer: { ...(doc.defaultOffer || {}) },
      salaryConfig: { ...(doc.salaryConfig || {}) },
      markModified: () => {},
      toObject: () => {
        const { markModified, save, toObject, ...plain } = obj;
        return {
          ...plain,
          defaultOffer: { ...(plain.defaultOffer || {}) },
          salaryConfig: { ...(plain.salaryConfig || {}) },
        };
      },
      save: async () => {
        store.set(obj.companyKey, obj.toObject());
        return obj;
      },
    };
    return obj;
  };

  CompanySettings.findOne = async ({ companyKey }) =>
    store.has(companyKey) ? wrapDoc(store.get(companyKey)) : null;
  CompanySettings.create = async (doc) => {
    const saved = { ...doc };
    store.set(doc.companyKey, saved);
    return wrapDoc(saved);
  };
  CompanySettings.findOneAndUpdate = async ({ companyKey }, update) => {
    const existing = store.get(companyKey) || { ...DEFAULT_COMPANY_SETTINGS[companyKey] };
    const merged = { ...existing, ...(update.$set || {}) };
    store.set(companyKey, merged);
    return wrapDoc(merged);
  };

  const makeRes = () => {
    const out = { statusCode: 200, body: null };
    return {
      out,
      status(code) { out.statusCode = code; return this; },
      json(data) { out.body = data; return this; },
    };
  };

  try {
    // 1. GET all companies
    const res1 = makeRes();
    await getCompanySettings({ query: {} }, res1);
    assert.strictEqual(res1.out.statusCode, 200);
    assert.strictEqual(res1.out.body.companies.urbancode.cin, 'U46512TN2025PTC175901');
    assert.strictEqual(res1.out.body.companies.jobzenter.cin, '');

    // 2. PUT Jobzenter settings — ensure Urbancode untouched
    const res2 = makeRes();
    await updateCompanySettings(
      {
        user: { _id: 'admin-1' },
        body: {
          companyKey: 'jobzenter',
          legalName: 'Jobzenter Services Pvt. Ltd.',
          cin: 'U99999TN2026PTC000001',
          gstin: '33AADCJ0000Q1Z1',
          hrEmail: 'hr@jobzenter.in',
          salaryConfig: { basicPercent: 45, hraPercent: 20, conveyanceMonthly: 1600 },
        },
      },
      res2
    );
    assert.strictEqual(res2.out.statusCode, 200);
    assert.strictEqual(res2.out.body.settings.legalName, 'Jobzenter Services Pvt. Ltd.');
    assert.strictEqual(res2.out.body.settings.cin, 'U99999TN2026PTC000001');
    assert.strictEqual(store.get('urbancode').cin, 'U46512TN2025PTC175901');
    assert.strictEqual(store.get('urbancode').hrEmail, 'admin@urbancode.in');

    // 3. Reject invalid company key
    const res3 = makeRes();
    await updateCompanySettings({ body: { companyKey: 'unknown-co' } }, res3);
    assert.strictEqual(res3.out.statusCode, 400);

    // 4. Reject SSRF URLs in asset proxy (HTTP metadata & untrusted HTTPS host)
    const res4 = makeRes();
    await proxyCompanyAsset(
      { query: { url: 'http://169.254.169.254/latest/meta-data/' }, get: () => 'localhost:5000' },
      res4
    );
    assert.ok([400, 403].includes(res4.out.statusCode));

    const res5 = makeRes();
    await proxyCompanyAsset(
      { query: { url: 'https://evil.example.com/logo.png' }, get: () => 'localhost:5000' },
      res5
    );
    assert.ok([400, 403].includes(res5.out.statusCode));

    console.log('✓ CompanySettings GET/PUT isolation and asset proxy SSRF guard passed');
  } finally {
    CompanySettings.findOne = origFindOne;
    CompanySettings.create = origCreate;
    CompanySettings.findOneAndUpdate = origFindOneAndUpdate;
  }
}

(async () => {
  try {
    testCompanyDefaultsIsolation();
    testSnapshotBackwardCompatibility();
    testAdminRoutesProtected();
    await testControllerCrudAndProxyGuard();
    console.log('\nAll CompanySettings & Offer Letter v6 backend tests passed.');
    process.exit(0);
  } catch (err) {
    console.error('FAILED:', err);
    process.exit(1);
  }
})();
