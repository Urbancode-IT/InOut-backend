const mongoose = require('mongoose');

const eodReportSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    date: { type: String, required: true }, // YYYY-MM-DD (IST day)
    text: { type: String, default: '' }, // plain summary from the app
    tomorrowPlan: { type: String, default: '' },
    blockers: { type: String, default: '' },
    hoursWorked: { type: Number, default: null },
    team: { type: String, default: '' },
    /** Stable id for Seyal upsert — same value updates instead of duplicating. */
    externalRef: { type: String, default: '', index: true },
    seyalReportId: { type: Number, default: null },
    submittedAt: { type: Date, default: Date.now },
    seyalOk: { type: Boolean, default: false },
    seyalStatus: { type: Number, default: null },
    /** Where the winning copy last came from: inout | seyal | local */
    source: { type: String, default: 'inout' },
  },
  { timestamps: true }
);

eodReportSchema.index({ user: 1, date: 1 }, { unique: true });

module.exports = mongoose.model('EodReport', eodReportSchema);
