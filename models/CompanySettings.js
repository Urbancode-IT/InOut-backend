const mongoose = require('mongoose');

const COMPANY_KEYS = ['urbancode', 'jobzenter'];

/**
 * Default company seeds.
 * Urbancode defaults match Offer_Letter_Urbancode_v6.pdf.
 * Jobzenter intentionally has NO Urbancode legal identifiers, email, or assets.
 */
const DEFAULT_COMPANY_SETTINGS = {
  urbancode: {
    companyKey: 'urbancode',
    displayName: 'Urbancode',
    legalName: 'Urbancode Edutech Solutions Pvt. Ltd.',
    address: '9/29, 5th Street, Kamakoti Nagar,\nPallikaranai, Chennai – 600100',
    cin: 'U46512TN2025PTC175901',
    gstin: '33AADCU7262Q1ZR',
    hrEmail: 'admin@urbancode.in',
    logoUrl: '',
    signatoryName: 'Authorised Signatory',
    signatoryDesignation: 'Human Resources',
    signatureUrl: '',
    sealUrl: '',
    defaultOffer: {
      probationPeriod: '6 months',
      noticePeriod: '2 months',
      offerValidityDays: 15,
      workingHours: '9:30 AM to 6:30 PM',
      workingDays: 'Monday to Saturday',
      reportingManager: 'Sivagaminathan',
      workLocation: 'Chennai',
      jurisdiction: 'Chennai, Tamil Nadu',
      leaveEntitlement:
        '12 days of Casual Leave and 12 days of Sick Leave per calendar year',
      salaryCreditDay: '5th',
      pfEsiNote:
        "Provident Fund (PF) and Employees' State Insurance (ESI) are not applicable.",
    },
    salaryConfig: {
      basicPercent: 50,
      hraPercent: 25,
      conveyanceMonthly: 1600,
      otherAllowanceMode: 'remainder',
      defaultMonthlyGross: 0,
      defaultAnnualCtc: 0,
    },
  },
  jobzenter: {
    companyKey: 'jobzenter',
    displayName: 'Jobzenter',
    legalName: 'Jobzenter',
    address: '',
    cin: '',
    gstin: '',
    hrEmail: '',
    logoUrl: '',
    signatoryName: 'Authorised Signatory',
    signatoryDesignation: 'Human Resources',
    signatureUrl: '',
    sealUrl: '',
    defaultOffer: {
      probationPeriod: '6 months',
      noticePeriod: '2 months',
      offerValidityDays: 15,
      workingHours: '9:30 AM to 6:30 PM',
      workingDays: 'Monday to Saturday',
      reportingManager: '',
      workLocation: 'Chennai',
      jurisdiction: 'Chennai, Tamil Nadu',
      leaveEntitlement:
        '12 days of Casual Leave and 12 days of Sick Leave per calendar year',
      salaryCreditDay: '5th',
      pfEsiNote:
        "Provident Fund (PF) and Employees' State Insurance (ESI) are not applicable.",
    },
    salaryConfig: {
      basicPercent: 50,
      hraPercent: 25,
      conveyanceMonthly: 1600,
      otherAllowanceMode: 'remainder',
      defaultMonthlyGross: 0,
      defaultAnnualCtc: 0,
    },
  },
};

const CompanySettingsSchema = new mongoose.Schema(
  {
    companyKey: {
      type: String,
      enum: COMPANY_KEYS,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },
    displayName: { type: String, default: '' },
    legalName: { type: String, default: '' },
    address: { type: String, default: '' },
    cin: { type: String, default: '' },
    gstin: { type: String, default: '' },
    hrEmail: { type: String, default: '' },
    logoUrl: { type: String, default: '' },
    signatoryName: { type: String, default: '' },
    signatoryDesignation: { type: String, default: '' },
    signatureUrl: { type: String, default: '' },
    sealUrl: { type: String, default: '' },

    defaultOffer: {
      probationPeriod: { type: String, default: '6 months' },
      noticePeriod: { type: String, default: '2 months' },
      offerValidityDays: { type: Number, default: 15 },
      workingHours: { type: String, default: '9:30 AM to 6:30 PM' },
      workingDays: { type: String, default: 'Monday to Saturday' },
      reportingManager: { type: String, default: '' },
      workLocation: { type: String, default: 'Chennai' },
      jurisdiction: { type: String, default: 'Chennai, Tamil Nadu' },
      leaveEntitlement: {
        type: String,
        default:
          '12 days of Casual Leave and 12 days of Sick Leave per calendar year',
      },
      salaryCreditDay: { type: String, default: '5th' },
      pfEsiNote: {
        type: String,
        default:
          "Provident Fund (PF) and Employees' State Insurance (ESI) are not applicable.",
      },
    },

    salaryConfig: {
      basicPercent: { type: Number, default: 50 },
      hraPercent: { type: Number, default: 25 },
      conveyanceMonthly: { type: Number, default: 1600 },
      otherAllowanceMode: { type: String, default: 'remainder' },
      defaultMonthlyGross: { type: Number, default: 0 },
      defaultAnnualCtc: { type: Number, default: 0 },
    },

    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  { timestamps: true }
);

function normalizeCompanyKey(input) {
  const raw = String(input || '')
    .trim()
    .toLowerCase();
  if (!raw) return '';
  if (raw === 'jobzenter' || raw.includes('jobzenter') || raw === 'jz') {
    return 'jobzenter';
  }
  if (raw === 'urbancode' || raw.includes('urbancode') || raw === 'uc') {
    return 'urbancode';
  }
  return '';
}

const CompanySettings = mongoose.model('CompanySettings', CompanySettingsSchema);

module.exports = CompanySettings;
module.exports.COMPANY_KEYS = COMPANY_KEYS;
module.exports.DEFAULT_COMPANY_SETTINGS = DEFAULT_COMPANY_SETTINGS;
module.exports.normalizeCompanyKey = normalizeCompanyKey;
