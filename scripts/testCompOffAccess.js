'use strict';

const assert = require('assert');
const bufferMod = require('buffer');
if (!bufferMod.SlowBuffer) {
  bufferMod.SlowBuffer = Buffer;
}
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'compoff-test-secret';

const User = require('../models/User');
const CompOffRequest = require('../models/CompOffRequest');
const Schedule = require('../models/Schedule');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const Task = require('../models/Task');
const Payslip = require('../models/Payslip');
const PendingUser = require('../models/PendingUser');
const role = require('../middleware/role');
const { requireCompOffAccess } = require('../middleware/compOffAccess');
const userController = require('../controllers/userController');
const compOffController = require('../controllers/compOffController');

let passed = 0;
let failed = 0;

const pass = (name) => {
  passed += 1;
  console.log(`PASS  ${name}`);
};

const fail = (name, err) => {
  failed += 1;
  console.error(`FAIL  ${name}`);
  console.error(err && err.stack ? err.stack : err);
};

const mockRes = () => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
    return this;
  },
});

async function run() {
  // 1. Schema defaults & partial unique indexes
  try {
    const compOffPath = User.schema.path('compOffEnabled');
    assert.ok(compOffPath, 'User schema must define compOffEnabled');
    assert.strictEqual(compOffPath.options.default, false, 'compOffEnabled must default to false');

    assert.ok(CompOffRequest.schema.path('employeeSnapshot.name'));
    assert.ok(CompOffRequest.schema.path('employeeSnapshot.email'));
    assert.ok(CompOffRequest.schema.path('employeeSnapshot.employeeId'));
    assert.strictEqual(CompOffRequest.schema.path('employeeDeleted').options.default, false);
    assert.ok(CompOffRequest.schema.path('reviewedByName'));
    assert.ok(CompOffRequest.schema.path('reviewedByEmail'));

    const indexes = CompOffRequest.schema.indexes();
    const workedIdx = indexes.find(
      ([fields, opts]) => fields.user === 1 && fields.workedDate === 1 && opts.unique === true
    );
    const compOffIdx = indexes.find(
      ([fields, opts]) => fields.user === 1 && fields.compOffDate === 1 && opts.unique === true
    );
    assert.ok(workedIdx, 'Partial unique index on (user, workedDate) required');
    assert.ok(compOffIdx, 'Partial unique index on (user, compOffDate) required');
    assert.deepStrictEqual(workedIdx[1].partialFilterExpression, {
      status: { $in: ['Pending', 'Approved'] },
    });
    assert.deepStrictEqual(compOffIdx[1].partialFilterExpression, {
      status: { $in: ['Pending', 'Approved'] },
    });
    pass('schema: User.compOffEnabled defaults false & CompOffRequest defines snapshots + partial unique indexes');
  } catch (e) {
    fail('schema: User.compOffEnabled defaults false & CompOffRequest defines snapshots + partial unique indexes', e);
  }

  // In-memory store for User & CompOffRequest stubs
  const empAId = new mongoose.Types.ObjectId();
  const empBId = new mongoose.Types.ObjectId();
  const empCId = new mongoose.Types.ObjectId();
  const inactiveEmpId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();

  const usersStore = new Map([
    [
      String(empAId),
      {
        _id: empAId,
        name: 'Employee A',
        email: 'a@test.com',
        employeeId: 'UC0001',
        role: 'employee',
        isActive: true,
        compOffEnabled: false,
      },
    ],
    [
      String(empBId),
      {
        _id: empBId,
        name: 'Employee B',
        email: 'b@test.com',
        employeeId: 'UC0002',
        role: 'employee',
        isActive: true,
        compOffEnabled: false,
      },
    ],
    [
      String(empCId),
      {
        _id: empCId,
        name: 'Employee C',
        email: 'c@test.com',
        employeeId: 'UC0003',
        role: 'employee',
        isActive: true,
        compOffEnabled: false,
      },
    ],
    [
      String(inactiveEmpId),
      {
        _id: inactiveEmpId,
        name: 'Inactive Emp',
        email: 'i@test.com',
        employeeId: 'UC0004',
        role: 'employee',
        isActive: false,
        compOffEnabled: true,
      },
    ],
    [
      String(adminId),
      {
        _id: adminId,
        name: 'HR Admin',
        email: 'admin@test.com',
        employeeId: '',
        role: 'admin',
        isActive: true,
        compOffEnabled: false,
      },
    ],
  ]);

  const compOffStore = [];
  let forceRaceSkipFindOne = false;

  // Save originals
  const origUserFindById = User.findById;
  const origUserFindByIdAndUpdate = User.findByIdAndUpdate;
  const origUserFindByIdAndDelete = User.findByIdAndDelete;
  const origCompOffFindOne = CompOffRequest.findOne;
  const origCompOffFindById = CompOffRequest.findById;
  const origCompOffCreate = CompOffRequest.create;
  const origCompOffFind = CompOffRequest.find;
  const origCompOffFindOneAndUpdate = CompOffRequest.findOneAndUpdate;
  const origCompOffFindOneAndDelete = CompOffRequest.findOneAndDelete;
  const origCompOffUpdateMany = CompOffRequest.updateMany;
  const origCompOffDeleteMany = CompOffRequest.deleteMany;
  const origScheduleDeleteMany = Schedule.deleteMany;
  const origAttendanceDeleteMany = Attendance.deleteMany;
  const origLeaveDeleteMany = LeaveRequest.deleteMany;
  const origTaskDeleteMany = Task.deleteMany;
  const origPayslipDeleteMany = Payslip.deleteMany;
  const origPendingDeleteMany = PendingUser.deleteMany;

  let compOffDeleteManyCalled = false;

  const wrapQuery = (doc) => ({
    select() {
      return this;
    },
    populate() {
      return this;
    },
    lean() {
      return Promise.resolve(doc ? { ...doc } : null);
    },
    then(resolve, reject) {
      return Promise.resolve(doc ? { ...doc } : null).then(resolve, reject);
    },
  });

  User.findById = (id) => wrapQuery(usersStore.get(String(id)) || null);
  User.findByIdAndUpdate = (id, update) => {
    const key = String(id);
    const existing = usersStore.get(key);
    if (!existing) return wrapQuery(null);
    const updated = { ...existing, ...(update?.$set || {}) };
    usersStore.set(key, updated);
    return wrapQuery(updated);
  };
  User.findByIdAndDelete = async (id) => {
    const key = String(id);
    const existing = usersStore.get(key) || null;
    usersStore.delete(key);
    return existing;
  };

  Schedule.deleteMany = async () => ({ deletedCount: 0 });
  Attendance.deleteMany = async () => ({ deletedCount: 0 });
  LeaveRequest.deleteMany = async () => ({ deletedCount: 0 });
  Task.deleteMany = async () => ({ deletedCount: 0 });
  Payslip.deleteMany = async () => ({ deletedCount: 0 });
  PendingUser.deleteMany = async () => ({ deletedCount: 0 });

  CompOffRequest.deleteMany = async () => {
    compOffDeleteManyCalled = true;
    return { deletedCount: 0 };
  };

  CompOffRequest.updateMany = async (filter, update) => {
    let modified = 0;
    const setObj = update?.$set || {};
    for (let i = 0; i < compOffStore.length; i += 1) {
      const item = compOffStore[i];
      if (filter.user && String(item.user) !== String(filter.user)) continue;
      const next = {
        ...item,
        employeeSnapshot: { ...(item.employeeSnapshot || {}) },
      };
      for (const [k, v] of Object.entries(setObj)) {
        if (k.startsWith('employeeSnapshot.')) {
          next.employeeSnapshot[k.slice('employeeSnapshot.'.length)] = v;
        } else {
          next[k] = v;
        }
      }
      compOffStore[i] = next;
      modified += 1;
    }
    return { modifiedCount: modified };
  };

  CompOffRequest.findById = (id) => {
    const found = compOffStore.find((item) => String(item._id) === String(id)) || null;
    return wrapQuery(found);
  };

  CompOffRequest.findOne = (query) => {
    if (forceRaceSkipFindOne) {
      return { lean: () => Promise.resolve(null) };
    }
    const hit = compOffStore.find((item) => {
      if (query.user && String(item.user) !== String(query.user)) return false;
      if (query.status?.$in && !query.status.$in.includes(item.status)) return false;
      if (Array.isArray(query.$or)) {
        return query.$or.some((cond) => {
          if (cond.workedDate) {
            const t = item.workedDate.getTime();
            return t >= cond.workedDate.$gte.getTime() && t <= cond.workedDate.$lte.getTime();
          }
          if (cond.compOffDate) {
            const t = item.compOffDate.getTime();
            return t >= cond.compOffDate.$gte.getTime() && t <= cond.compOffDate.$lte.getTime();
          }
          return false;
        });
      }
      return true;
    });
    return { lean: () => Promise.resolve(hit ? { ...hit } : null) };
  };

  // Enforces the exact same partial unique index constraint MongoDB enforces in production
  CompOffRequest.create = async (payload) => {
    const activeStatuses = ['Pending', 'Approved'];
    if (activeStatuses.includes(payload.status || 'Pending')) {
      const collision = compOffStore.find(
        (item) =>
          String(item.user) === String(payload.user) &&
          activeStatuses.includes(item.status) &&
          (item.workedDate.getTime() === payload.workedDate.getTime() ||
            item.compOffDate.getTime() === payload.compOffDate.getTime())
      );
      if (collision) {
        const dupErr = new Error('E11000 duplicate key error collection: compoffrequests');
        dupErr.code = 11000;
        dupErr.codeName = 'DuplicateKey';
        throw dupErr;
      }
    }
    const doc = {
      _id: new mongoose.Types.ObjectId(),
      ...payload,
      createdAt: new Date(),
    };
    compOffStore.push(doc);
    return doc;
  };

  CompOffRequest.find = (filter = {}) => {
    const matches = compOffStore.filter((item) =>
      filter.user ? String(item.user) === String(filter.user) : true
    );
    const chain = {
      populate() {
        return chain;
      },
      sort() {
        return chain;
      },
      lean() {
        return Promise.resolve(matches.map((m) => ({ ...m })));
      },
    };
    return chain;
  };

  CompOffRequest.findOneAndUpdate = (filter, update) => {
    const idx = compOffStore.findIndex((item) => {
      if (filter._id && String(item._id) !== String(filter._id)) return false;
      if (filter.status && item.status !== filter.status) return false;
      return true;
    });
    let updated = null;
    if (idx !== -1) {
      updated = { ...compOffStore[idx], ...(update?.$set || {}) };
      compOffStore[idx] = updated;
    }
    return wrapQuery(updated);
  };

  CompOffRequest.findOneAndDelete = async (filter) => {
    const idx = compOffStore.findIndex((item) => {
      if (filter._id && String(item._id) !== String(filter._id)) return false;
      if (filter.status?.$in && !filter.status.$in.includes(item.status)) return false;
      return true;
    });
    if (idx === -1) return null;
    const [removed] = compOffStore.splice(idx, 1);
    return removed;
  };

  try {
    // 2. Employee cannot self-enable compOffEnabled via updateProfile
    try {
      const res = mockRes();
      await userController.updateProfile(
        { user: { _id: empAId, role: 'employee' }, body: { compOffEnabled: true } },
        res
      );
      assert.strictEqual(res.statusCode, 403);
      assert.strictEqual(usersStore.get(String(empAId)).compOffEnabled, false);
      pass('security: employee cannot self-enable compOffEnabled via PUT /users/profile');
    } catch (e) {
      fail('security: employee cannot self-enable compOffEnabled via PUT /users/profile', e);
    }

    // 3. Non-admin blocked by role('admin') middleware
    try {
      const res = mockRes();
      let called = false;
      role('admin')({ user: { _id: empAId, role: 'employee' } }, res, () => {
        called = true;
      });
      assert.strictEqual(res.statusCode, 403);
      assert.strictEqual(called, false);
      pass('rbac: non-admin rejected from admin Comp Off toggle & review routes');
    } catch (e) {
      fail('rbac: non-admin rejected from admin Comp Off toggle & review routes', e);
    }

    // 4. Non-employee compOffEnabled hardening & invalid ObjectId validation (Fix #5)
    try {
      const resBadUserId = mockRes();
      await userController.updateCompOffAccess(
        { params: { id: 'not-a-valid-id' }, body: { compOffEnabled: true }, user: { _id: adminId, role: 'admin' } },
        resBadUserId
      );
      assert.strictEqual(resBadUserId.statusCode, 400);

      const resAdminToggle = mockRes();
      await userController.updateCompOffAccess(
        { params: { id: String(adminId) }, body: { compOffEnabled: true }, user: { _id: adminId, role: 'admin' } },
        resAdminToggle
      );
      assert.strictEqual(resAdminToggle.statusCode, 400);
      assert.strictEqual(usersStore.get(String(adminId)).compOffEnabled, false);

      const resAdminEdit = mockRes();
      await userController.updateUser(
        { params: { id: String(adminId) }, body: { compOffEnabled: true }, user: { _id: adminId, role: 'admin' } },
        resAdminEdit
      );
      assert.strictEqual(resAdminEdit.statusCode, 400);
      assert.strictEqual(usersStore.get(String(adminId)).compOffEnabled, false);

      const resBadEditId = mockRes();
      await userController.updateUser(
        { params: { id: 'bad-object-id' }, body: { compOffEnabled: true }, user: { _id: adminId, role: 'admin' } },
        resBadEditId
      );
      assert.strictEqual(resBadEditId.statusCode, 400);

      const resBadStatusId = mockRes();
      await compOffController.updateCompOffStatus(
        { params: { id: 'invalid-id' }, body: { status: 'Approved' }, user: { _id: adminId, role: 'admin' } },
        resBadStatusId
      );
      assert.strictEqual(resBadStatusId.statusCode, 400);

      const resBadDeleteId = mockRes();
      await compOffController.deleteCompOffRequest(
        { params: { id: 'invalid-id' }, user: { _id: adminId, role: 'admin' } },
        resBadDeleteId
      );
      assert.strictEqual(resBadDeleteId.statusCode, 400);

      pass('hardening: invalid ObjectIds return 400 & non-employee accounts cannot enable compOffEnabled');
    } catch (e) {
      fail('hardening: invalid ObjectIds return 400 & non-employee accounts cannot enable compOffEnabled', e);
    }

    // 5. Multi-employee independent enablement (A + B simultaneously enabled, C stays disabled)
    try {
      const resA = mockRes();
      await userController.updateCompOffAccess(
        { params: { id: String(empAId) }, body: { compOffEnabled: true }, user: { _id: adminId, role: 'admin' } },
        resA
      );
      assert.strictEqual(resA.statusCode, 200);
      assert.strictEqual(usersStore.get(String(empAId)).compOffEnabled, true);
      assert.strictEqual(usersStore.get(String(empBId)).compOffEnabled, false);

      const resB = mockRes();
      await userController.updateCompOffAccess(
        { params: { id: String(empBId) }, body: { compOffEnabled: true }, user: { _id: adminId, role: 'admin' } },
        resB
      );
      assert.strictEqual(resB.statusCode, 200);
      assert.strictEqual(usersStore.get(String(empAId)).compOffEnabled, true, 'Employee A must stay enabled');
      assert.strictEqual(usersStore.get(String(empBId)).compOffEnabled, true, 'Employee B must be enabled');
      assert.strictEqual(usersStore.get(String(empCId)).compOffEnabled, false, 'Employee C must remain disabled');
      pass('multi-employee: enabling Employee B keeps Employee A enabled simultaneously');
    } catch (e) {
      fail('multi-employee: enabling Employee B keeps Employee A enabled simultaneously', e);
    }

    // 6. Middleware gating & snapshot attachment
    try {
      const runMw = async (uid, userRole = 'employee') => {
        const req = { user: { _id: uid, role: userRole } };
        const res = mockRes();
        let nextCalled = false;
        await requireCompOffAccess(req, res, () => {
          nextCalled = true;
        });
        return { req, res, nextCalled };
      };

      const checkA = await runMw(empAId);
      assert.strictEqual(checkA.nextCalled, true);
      assert.strictEqual(checkA.req.compOffUser.employeeId, 'UC0001');

      const checkB = await runMw(empBId);
      assert.strictEqual(checkB.nextCalled, true);

      const checkC = await runMw(empCId);
      assert.strictEqual(checkC.nextCalled, false);
      assert.strictEqual(checkC.res.statusCode, 403);
      assert.strictEqual(checkC.res.body.code, 'COMP_OFF_DISABLED');

      const checkInactive = await runMw(inactiveEmpId);
      assert.strictEqual(checkInactive.nextCalled, false);
      assert.strictEqual(checkInactive.res.statusCode, 403);

      const checkAdmin = await runMw(adminId, 'admin');
      assert.strictEqual(checkAdmin.nextCalled, false);
      assert.strictEqual(checkAdmin.res.statusCode, 403);

      pass('middleware: allows multiple enabled active employees and rejects disabled/inactive/non-employee');
    } catch (e) {
      fail('middleware: allows multiple enabled active employees and rejects disabled/inactive/non-employee', e);
    }

    // 7. Strict date validation & reason length validation (Fix #3)
    try {
      const invalidDates = [
        '2026-12-20T00:00:00Z',
        '2026-12-20T00:00:00+05:30',
        '2026-02-29', // non-leap year
        '2026-02-31',
        '2026-04-31',
        '2026-13-01',
        '1999-12-31', // below 2000
        '2101-01-01', // above 2100
        '20-12-2026',
        1700000000000,
        true,
        false,
        {},
      ];
      for (const bad of invalidDates) {
        assert.strictEqual(compOffController.parseDateOnly(bad), null, `Expected invalid date: ${String(bad)}`);
        const res = mockRes();
        await compOffController.submitCompOff(
          {
            user: { _id: empAId, role: 'employee' },
            compOffUser: usersStore.get(String(empAId)),
            body: { workedDate: bad, compOffDate: '2026-12-26', reason: 'Valid reason' },
          },
          res
        );
        assert.strictEqual(res.statusCode, 400, `Expected 400 for workedDate=${String(bad)}`);
      }

      // Leap day 2024-02-29 is valid
      assert.ok(compOffController.parseDateOnly('2024-02-29') instanceof Date);

      // Reason > 1000 chars rejected with 400
      const resLongReason = mockRes();
      await compOffController.submitCompOff(
        {
          user: { _id: empAId, role: 'employee' },
          compOffUser: usersStore.get(String(empAId)),
          body: { workedDate: '2026-12-20', compOffDate: '2026-12-26', reason: 'x'.repeat(1001) },
        },
        resLongReason
      );
      assert.strictEqual(resLongReason.statusCode, 400);

      pass('validation: strict YYYY-MM-DD (2000-2100) rejects timestamps/offsets/booleans/numbers/rollovers & reason > 1000 chars');
    } catch (e) {
      fail('validation: strict YYYY-MM-DD (2000-2100) rejects timestamps/offsets/booleans/numbers/rollovers & reason > 1000 chars', e);
    }

    // 8. Independent multi-employee submissions, duplicate protection, cross-date collisions & concurrent race (Fix #4)
    let reqAId;
    let reqBId;
    try {
      const resA = mockRes();
      await compOffController.submitCompOff(
        {
          user: { _id: empAId, role: 'employee' },
          compOffUser: usersStore.get(String(empAId)),
          body: { workedDate: '2026-12-20', compOffDate: '2026-12-26', reason: 'Sunday release deployment' },
        },
        resA
      );
      assert.strictEqual(resA.statusCode, 201);
      reqAId = resA.body.request._id;
      assert.strictEqual(resA.body.request.employeeSnapshot.name, 'Employee A');
      assert.strictEqual(resA.body.request.employeeSnapshot.employeeId, 'UC0001');

      // Employee B independently uses the exact same dates -> 201
      const resB = mockRes();
      await compOffController.submitCompOff(
        {
          user: { _id: empBId, role: 'employee' },
          compOffUser: usersStore.get(String(empBId)),
          body: { workedDate: '2026-12-20', compOffDate: '2026-12-26', reason: 'Sunday client support' },
        },
        resB
      );
      assert.strictEqual(resB.statusCode, 201);
      reqBId = resB.body.request._id;

      // Same-user duplicate workedDate -> 409
      const resDupWorked = mockRes();
      await compOffController.submitCompOff(
        {
          user: { _id: empAId, role: 'employee' },
          compOffUser: usersStore.get(String(empAId)),
          body: { workedDate: '2026-12-20', compOffDate: '2026-12-28', reason: 'Duplicate worked date' },
        },
        resDupWorked
      );
      assert.strictEqual(resDupWorked.statusCode, 409);

      // Cross-date collision: new workedDate equals existing compOffDate -> 409
      const resCross1 = mockRes();
      await compOffController.submitCompOff(
        {
          user: { _id: empAId, role: 'employee' },
          compOffUser: usersStore.get(String(empAId)),
          body: { workedDate: '2026-12-26', compOffDate: '2026-12-30', reason: 'Cross collision 1' },
        },
        resCross1
      );
      assert.strictEqual(resCross1.statusCode, 409);

      // Cross-date collision: new compOffDate equals existing workedDate -> 409
      const resCross2 = mockRes();
      await compOffController.submitCompOff(
        {
          user: { _id: empAId, role: 'employee' },
          compOffUser: usersStore.get(String(empAId)),
          body: { workedDate: '2026-12-13', compOffDate: '2026-12-20', reason: 'Cross collision 2' },
        },
        resCross2
      );
      assert.strictEqual(resCross2.statusCode, 409);

      // Concurrent duplicate submission race: bypass findOne pre-check so DB partial unique index triggers E11000 -> 409
      forceRaceSkipFindOne = true;
      try {
        const resRace1 = mockRes();
        const resRace2 = mockRes();
        await Promise.all([
          compOffController.submitCompOff(
            {
              user: { _id: empAId, role: 'employee' },
              compOffUser: usersStore.get(String(empAId)),
              body: { workedDate: '2026-11-01', compOffDate: '2026-11-05', reason: 'Concurrent submit 1' },
            },
            resRace1
          ),
          compOffController.submitCompOff(
            {
              user: { _id: empAId, role: 'employee' },
              compOffUser: usersStore.get(String(empAId)),
              body: { workedDate: '2026-11-01', compOffDate: '2026-11-05', reason: 'Concurrent submit 2' },
            },
            resRace2
          ),
        ]);
        const statuses = [resRace1.statusCode, resRace2.statusCode].sort();
        assert.deepStrictEqual(statuses, [201, 409]);
      } finally {
        forceRaceSkipFindOne = false;
      }

      pass('duplicates: multi-employee same dates allowed; same-user duplicates, cross-date collisions & concurrent race return 409');
    } catch (e) {
      fail('duplicates: multi-employee same dates allowed; same-user duplicates, cross-date collisions & concurrent race return 409', e);
    }

    // 9. Immutable status transitions (Fix #1)
    try {
      // Non-existent request -> 404
      const resMissing = mockRes();
      await compOffController.updateCompOffStatus(
        {
          params: { id: String(new mongoose.Types.ObjectId()) },
          body: { status: 'Approved' },
          user: { _id: adminId, role: 'admin', name: 'HR Admin', email: 'admin@test.com' },
        },
        resMissing
      );
      assert.strictEqual(resMissing.statusCode, 404);

      // Pending -> Approved succeeds & saves reviewer snapshot
      const resApprove = mockRes();
      await compOffController.updateCompOffStatus(
        {
          params: { id: String(reqAId) },
          body: { status: 'Approved', adminNote: 'Approved by HR' },
          user: { _id: adminId, role: 'admin', name: 'HR Admin', email: 'admin@test.com' },
        },
        resApprove
      );
      assert.strictEqual(resApprove.statusCode, 200);
      assert.strictEqual(resApprove.body.request.status, 'Approved');
      assert.strictEqual(resApprove.body.request.reviewedByName, 'HR Admin');
      assert.strictEqual(resApprove.body.request.reviewedByEmail, 'admin@test.com');

      // Approved -> Rejected blocked with 409
      const resFlipApproved = mockRes();
      await compOffController.updateCompOffStatus(
        {
          params: { id: String(reqAId) },
          body: { status: 'Rejected' },
          user: { _id: adminId, role: 'admin', name: 'HR Admin', email: 'admin@test.com' },
        },
        resFlipApproved
      );
      assert.strictEqual(resFlipApproved.statusCode, 409);
      const stillApproved = compOffStore.find((r) => String(r._id) === String(reqAId));
      assert.strictEqual(stillApproved.status, 'Approved');

      // Pending -> Rejected succeeds; Rejected -> Approved blocked with 409
      const resReject = mockRes();
      await compOffController.updateCompOffStatus(
        {
          params: { id: String(reqBId) },
          body: { status: 'Rejected', adminNote: 'Shift already compensated' },
          user: { _id: adminId, role: 'admin', name: 'HR Admin', email: 'admin@test.com' },
        },
        resReject
      );
      assert.strictEqual(resReject.statusCode, 200);
      assert.strictEqual(resReject.body.request.status, 'Rejected');

      const resFlipRejected = mockRes();
      await compOffController.updateCompOffStatus(
        {
          params: { id: String(reqBId) },
          body: { status: 'Approved' },
          user: { _id: adminId, role: 'admin', name: 'HR Admin', email: 'admin@test.com' },
        },
        resFlipRejected
      );
      assert.strictEqual(resFlipRejected.statusCode, 409);

      // Re-applying after Rejected succeeds (partial unique index excludes Rejected)
      const resReapply = mockRes();
      await compOffController.submitCompOff(
        {
          user: { _id: empBId, role: 'employee' },
          compOffUser: usersStore.get(String(empBId)),
          body: { workedDate: '2026-12-20', compOffDate: '2026-12-26', reason: 'Re-submitted with updated details' },
        },
        resReapply
      );
      assert.strictEqual(resReapply.statusCode, 201);

      pass('status transitions: atomic Pending-only transitions, 404 missing, 409 on finalized, reviewer snapshots stored');
    } catch (e) {
      fail('status transitions: atomic Pending-only transitions, 404 missing, 409 on finalized, reviewer snapshots stored', e);
    }

    // 10. Delete policy: Pending & Rejected deletable, Approved returns 409
    try {
      // Missing ID -> 404
      const resDelMissing = mockRes();
      await compOffController.deleteCompOffRequest(
        { params: { id: String(new mongoose.Types.ObjectId()) }, user: { _id: adminId, role: 'admin' } },
        resDelMissing
      );
      assert.strictEqual(resDelMissing.statusCode, 404);

      // Approved request cannot be deleted -> 409
      const resDelApproved = mockRes();
      await compOffController.deleteCompOffRequest(
        { params: { id: String(reqAId) }, user: { _id: adminId, role: 'admin' } },
        resDelApproved
      );
      assert.strictEqual(resDelApproved.statusCode, 409);
      assert.ok(compOffStore.find((r) => String(r._id) === String(reqAId)), 'Approved record must remain intact');

      // Rejected request can be deleted -> 200
      const resDelRejected = mockRes();
      await compOffController.deleteCompOffRequest(
        { params: { id: String(reqBId) }, user: { _id: adminId, role: 'admin' } },
        resDelRejected
      );
      assert.strictEqual(resDelRejected.statusCode, 200);
      assert.ok(!compOffStore.find((r) => String(r._id) === String(reqBId)));

      // Pending request can be deleted -> 200
      const pendingB = compOffStore.find((r) => String(r.user) === String(empBId) && r.status === 'Pending');
      assert.ok(pendingB);
      const resDelPending = mockRes();
      await compOffController.deleteCompOffRequest(
        { params: { id: String(pendingB._id) }, user: { _id: adminId, role: 'admin' } },
        resDelPending
      );
      assert.strictEqual(resDelPending.statusCode, 200);

      pass('delete policy: Pending & Rejected deletable (200); Approved rejected (409) and preserved');
    } catch (e) {
      fail('delete policy: Pending & Rejected deletable (200); Approved rejected (409) and preserved', e);
    }

    // 11. Independent disable: disabling Employee A immediately blocks A while B stays enabled
    try {
      const resDisable = mockRes();
      await userController.updateCompOffAccess(
        { params: { id: String(empAId) }, body: { compOffEnabled: false }, user: { _id: adminId, role: 'admin' } },
        resDisable
      );
      assert.strictEqual(resDisable.statusCode, 200);
      assert.strictEqual(usersStore.get(String(empAId)).compOffEnabled, false);
      assert.strictEqual(usersStore.get(String(empBId)).compOffEnabled, true, 'Employee B must stay enabled');

      const resMwA = mockRes();
      let nextA = false;
      await requireCompOffAccess({ user: { _id: empAId, role: 'employee' } }, resMwA, () => {
        nextA = true;
      });
      assert.strictEqual(nextA, false);
      assert.strictEqual(resMwA.statusCode, 403);

      const resMwB = mockRes();
      let nextB = false;
      await requireCompOffAccess({ user: { _id: empBId, role: 'employee' } }, resMwB, () => {
        nextB = true;
      });
      assert.strictEqual(nextB, true);

      pass('independent disable: disabling Employee A blocks A while Employee B remains enabled');
    } catch (e) {
      fail('independent disable: disabling Employee A blocks A while Employee B remains enabled', e);
    }

    // 12. Audit history retention on employee deletion (Fix #2)
    try {
      const beforeCount = compOffStore.filter((r) => String(r.user) === String(empAId)).length;
      assert.ok(beforeCount >= 1, 'Employee A should have existing Comp Off history before deletion');

      const resDeleteEmp = mockRes();
      await userController.deleteUser(
        { params: { id: String(empAId) }, user: { _id: adminId, role: 'admin' } },
        resDeleteEmp
      );
      assert.strictEqual(resDeleteEmp.statusCode, 200);
      assert.strictEqual(compOffDeleteManyCalled, false, 'deleteUser must NOT delete CompOffRequest records');
      assert.strictEqual(usersStore.has(String(empAId)), false, 'User record itself should be deleted');

      const retained = compOffStore.filter((r) => String(r.user) === String(empAId));
      assert.strictEqual(retained.length, beforeCount, 'All Comp Off history records for deleted employee must remain');
      for (const rec of retained) {
        assert.strictEqual(rec.employeeDeleted, true);
        assert.strictEqual(rec.employeeSnapshot.name, 'Employee A');
        assert.strictEqual(rec.employeeSnapshot.email, 'a@test.com');
        assert.strictEqual(rec.employeeSnapshot.employeeId, 'UC0001');
      }

      pass('audit retention: deleting employee preserves Comp Off history with employeeDeleted=true & immutable snapshot');
    } catch (e) {
      fail('audit retention: deleting employee preserves Comp Off history with employeeDeleted=true & immutable snapshot', e);
    }
  } finally {
    User.findById = origUserFindById;
    User.findByIdAndUpdate = origUserFindByIdAndUpdate;
    User.findByIdAndDelete = origUserFindByIdAndDelete;
    CompOffRequest.findOne = origCompOffFindOne;
    CompOffRequest.findById = origCompOffFindById;
    CompOffRequest.create = origCompOffCreate;
    CompOffRequest.find = origCompOffFind;
    CompOffRequest.findOneAndUpdate = origCompOffFindOneAndUpdate;
    CompOffRequest.findOneAndDelete = origCompOffFindOneAndDelete;
    CompOffRequest.updateMany = origCompOffUpdateMany;
    CompOffRequest.deleteMany = origCompOffDeleteMany;
    Schedule.deleteMany = origScheduleDeleteMany;
    Attendance.deleteMany = origAttendanceDeleteMany;
    LeaveRequest.deleteMany = origLeaveDeleteMany;
    Task.deleteMany = origTaskDeleteMany;
    Payslip.deleteMany = origPayslipDeleteMany;
    PendingUser.deleteMany = origPendingDeleteMany;
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  process.exit(failed > 0 ? 1 : 0);
}

run();
