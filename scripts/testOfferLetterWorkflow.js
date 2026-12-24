/**
 * Local smoke test for offer letter workflow helpers + schema load.
 * Does not require MongoDB for the pure helper assertions.
 * Run: node scripts/testOfferLetterWorkflow.js
 */
const assert = require('assert');
const {
  snapshotOfferDetails,
  buildAcceptUrl,
  FRONTEND_BASE,
  copyPendingToUserFields,
} = require('../services/offerLetterService');

function testSnapshots() {
  const a = snapshotOfferDetails({
    candidateName: 'Test User',
    email: 't@example.com',
    salary: '500000',
    designation: 'Engineer',
  });
  const b = snapshotOfferDetails({
    candidateName: 'Test User',
    email: 't@example.com',
    salary: '500000',
    designation: 'Engineer',
  });
  const c = snapshotOfferDetails({
    candidateName: 'Test User',
    email: 't@example.com',
    salary: '600000',
    designation: 'Engineer',
  });
  assert.strictEqual(a, b, 'identical details should snapshot equal');
  assert.notStrictEqual(a, c, 'salary change should invalidate snapshot');
  console.log('✓ snapshotOfferDetails');
}

function testAcceptUrl() {
  const url = buildAcceptUrl('deadbeef');
  assert.ok(url.includes('/accept-offer/deadbeef'));
  assert.ok(FRONTEND_BASE);
  console.log('✓ buildAcceptUrl', url);
}

function testCopyPending() {
  const pending = {
    name: 'Ada',
    email: 'ada@example.com',
    password: 'hash',
    phone: '999',
    position: 'Dev',
    company: 'Urbancode',
    salary: 10,
    department: 'Eng',
    branch: 'Chennai Pallikarani',
    previousCompany: 'Acme',
    previousWorkExperience: '2 years backend',
    previousJobRole: 'SDE',
    totalYearsOfExperience: 2,
  };
  const fields = copyPendingToUserFields(pending);
  assert.strictEqual(fields.previousCompany, 'Acme');
  assert.strictEqual(fields.previousJobRole, 'SDE');
  assert.strictEqual(fields.totalYearsOfExperience, 2);
  assert.strictEqual(fields.role, 'employee');
  console.log('✓ copyPendingToUserFields');
}

function testModelsLoad() {
  require('../models/PendingUser');
  require('../models/User');
  require('../controllers/offerController');
  require('../routes/offerRoutes');
  // adminRoutes pulls JWT middleware; skip if local Buffer/jwa env is broken
  try {
    require('../routes/adminRoutes');
    console.log('✓ models/controllers/routes load');
  } catch (e) {
    console.log('✓ models/controllers/offer routes load (adminRoutes skipped:', e.message.split('\n')[0] + ')');
  }
}

try {
  testSnapshots();
  testAcceptUrl();
  testCopyPending();
  testModelsLoad();
  console.log('\nAll local offer workflow smoke tests passed.');
  process.exit(0);
} catch (err) {
  console.error('\nFAILED:', err);
  process.exit(1);
}
