// === models/CompOffRequest.js ===
const mongoose = require('mongoose');

/**
 * Isolated Comp Off request collection.
 * Kept strictly separate from LeaveRequest so existing leave quotas,
 * attendance lock checks, monthly reports, payroll/LOP calculations,
 * and email/WhatsApp/Seyal notifications remain completely untouched.
 */
const CompOffRequestSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    // Immutable employee identity snapshot so Comp Off history & audit records
    // remain readable even after an employee account is deleted.
    employeeSnapshot: {
      name: { type: String, default: '', trim: true },
      email: { type: String, default: '', trim: true },
      employeeId: { type: String, default: '', trim: true },
    },
    employeeDeleted: {
      type: Boolean,
      default: false,
      index: true,
    },
    workedDate: {
      type: Date,
      required: true,
    },
    compOffDate: {
      type: Date,
      required: true,
    },
    reason: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1000,
    },
    status: {
      type: String,
      enum: ['Pending', 'Approved', 'Rejected'],
      default: 'Pending',
      index: true,
    },
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    reviewedByName: {
      type: String,
      default: '',
      trim: true,
    },
    reviewedByEmail: {
      type: String,
      default: '',
      trim: true,
    },
    reviewedAt: {
      type: Date,
      default: null,
    },
    adminNote: {
      type: String,
      default: '',
      trim: true,
      maxlength: 500,
    },
  },
  {
    timestamps: true,
  }
);

// Database-level duplicate protection for active (Pending/Approved) Comp Off dates per employee.
// Scoped by `user` so multiple employees can independently request the same dates,
// and partial-filtered to Pending/Approved so employees can re-apply after a Rejected request.
CompOffRequestSchema.index(
  { user: 1, workedDate: 1 },
  {
    unique: true,
    name: 'uniq_active_compoff_user_workedDate',
    partialFilterExpression: { status: { $in: ['Pending', 'Approved'] } },
  }
);

CompOffRequestSchema.index(
  { user: 1, compOffDate: 1 },
  {
    unique: true,
    name: 'uniq_active_compoff_user_compOffDate',
    partialFilterExpression: { status: { $in: ['Pending', 'Approved'] } },
  }
);

module.exports = mongoose.model('CompOffRequest', CompOffRequestSchema);
