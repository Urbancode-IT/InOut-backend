const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const axios = require('axios');
const cloudinary = require('../config/cloudinary');
const CompanySettings = require('../models/CompanySettings');
const {
  COMPANY_KEYS,
  DEFAULT_COMPANY_SETTINGS,
  normalizeCompanyKey,
} = CompanySettings;

const PUBLIC_API =
  process.env.PUBLIC_API_URL || 'https://api.inout.urbancode.tech';

const ALLOWED_ASSET_FIELDS = {
  logo: 'logoUrl',
  signature: 'signatureUrl',
  seal: 'sealUrl',
};

const safeStr = (val, fallback = '') =>
  val == null ? fallback : String(val).trim();

const safeNum = (val, fallback = 0, { min = 0, max = 1e9 } = {}) => {
  if (val === '' || val == null) return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

function validateAssetUrl(url) {
  const trimmed = safeStr(url);
  if (!trimmed) return '';
  if (trimmed.startsWith('/uploads/company-assets/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Asset URL must use http or https');
    }
    return trimmed;
  } catch {
    const err = new Error('Invalid asset URL format');
    err.status = 400;
    throw err;
  }
}

async function ensureCompanySeed(companyKey) {
  const key = normalizeCompanyKey(companyKey);
  if (!key) {
    const err = new Error('Invalid company key. Must be "urbancode" or "jobzenter".');
    err.status = 400;
    throw err;
  }
  let doc = await CompanySettings.findOne({ companyKey: key });
  if (!doc) {
    const seed = DEFAULT_COMPANY_SETTINGS[key];
    doc = await CompanySettings.findOneAndUpdate(
      { companyKey: key },
      { $setOnInsert: seed },
      { new: true, upsert: true }
    );
  }
  return doc;
}

async function getAllCompanyDocs() {
  const [urbancode, jobzenter] = await Promise.all(
    COMPANY_KEYS.map((key) => ensureCompanySeed(key))
  );
  return {
    urbancode: urbancode.toObject(),
    jobzenter: jobzenter.toObject(),
  };
}

function isAllowedProxyUrl(rawUrl) {
  const value = safeStr(rawUrl);
  if (!value) return false;
  if (value.startsWith('/uploads/company-assets/')) return true;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'res.cloudinary.com') return true;
    if (host.endsWith('.urbancode.tech') || host === 'urbancode.tech') {
      return parsed.pathname.startsWith('/uploads/');
    }
    if (host === 'localhost' || host === '127.0.0.1') {
      return parsed.pathname.startsWith('/uploads/');
    }
    return false;
  } catch {
    return false;
  }
}

const companySettingsController = {
  /**
   * GET /api/admin/company-settings?company=urbancode|jobzenter
   */
  getCompanySettings: async (req, res) => {
    try {
      const companies = await getAllCompanyDocs();
      const requested = req.query.company
        ? normalizeCompanyKey(req.query.company)
        : '';
      if (req.query.company && !requested) {
        return res.status(400).json({
          error: 'Invalid company parameter. Allowed values: urbancode, jobzenter.',
        });
      }
      return res.json({
        selected: requested || 'urbancode',
        settings: companies[requested || 'urbancode'],
        companies,
      });
    } catch (error) {
      console.error('getCompanySettings:', error);
      return res
        .status(error.status || 500)
        .json({ error: error.message || 'Failed to load company settings' });
    }
  },

  /**
   * PUT /api/admin/company-settings
   * Body: { companyKey: 'urbancode' | 'jobzenter', ...fields }
   */
  updateCompanySettings: async (req, res) => {
    try {
      const body = req.body || {};
      const key = normalizeCompanyKey(body.companyKey || body.company);
      if (!key) {
        return res.status(400).json({
          error: 'companyKey is required and must be "urbancode" or "jobzenter".',
        });
      }

      const doc = await ensureCompanySeed(key);

      if (body.displayName !== undefined) doc.displayName = safeStr(body.displayName);
      if (body.legalName !== undefined) doc.legalName = safeStr(body.legalName);
      if (body.address !== undefined) doc.address = safeStr(body.address);
      if (body.cin !== undefined) doc.cin = safeStr(body.cin);
      if (body.gstin !== undefined) doc.gstin = safeStr(body.gstin);
      if (body.hrEmail !== undefined) doc.hrEmail = safeStr(body.hrEmail);
      if (body.signatoryName !== undefined) doc.signatoryName = safeStr(body.signatoryName);
      if (body.signatoryDesignation !== undefined) {
        doc.signatoryDesignation = safeStr(body.signatoryDesignation);
      }

      if (body.logoUrl !== undefined) doc.logoUrl = validateAssetUrl(body.logoUrl);
      if (body.signatureUrl !== undefined) {
        doc.signatureUrl = validateAssetUrl(body.signatureUrl);
      }
      if (body.sealUrl !== undefined) doc.sealUrl = validateAssetUrl(body.sealUrl);

      if (body.defaultOffer && typeof body.defaultOffer === 'object') {
        const o = body.defaultOffer;
        if (!doc.defaultOffer) doc.defaultOffer = {};
        if (o.probationPeriod !== undefined) {
          doc.defaultOffer.probationPeriod = safeStr(o.probationPeriod);
        }
        if (o.noticePeriod !== undefined) {
          doc.defaultOffer.noticePeriod = safeStr(o.noticePeriod);
        }
        if (o.offerValidityDays !== undefined) {
          doc.defaultOffer.offerValidityDays = safeNum(o.offerValidityDays, 15, {
            min: 1,
            max: 365,
          });
        }
        if (o.workingHours !== undefined) {
          doc.defaultOffer.workingHours = safeStr(o.workingHours);
        }
        if (o.workingDays !== undefined) {
          doc.defaultOffer.workingDays = safeStr(o.workingDays);
        }
        if (o.reportingManager !== undefined) {
          doc.defaultOffer.reportingManager = safeStr(o.reportingManager);
        }
        if (o.workLocation !== undefined) {
          doc.defaultOffer.workLocation = safeStr(o.workLocation);
        }
        if (o.jurisdiction !== undefined) {
          doc.defaultOffer.jurisdiction = safeStr(o.jurisdiction);
        }
        if (o.leaveEntitlement !== undefined) {
          doc.defaultOffer.leaveEntitlement = safeStr(o.leaveEntitlement);
        }
        if (o.salaryCreditDay !== undefined) {
          doc.defaultOffer.salaryCreditDay = safeStr(o.salaryCreditDay);
        }
        if (o.pfEsiNote !== undefined) {
          doc.defaultOffer.pfEsiNote = safeStr(o.pfEsiNote);
        }
        doc.markModified('defaultOffer');
      }

      if (body.salaryConfig && typeof body.salaryConfig === 'object') {
        const s = body.salaryConfig;
        if (!doc.salaryConfig) doc.salaryConfig = {};
        if (s.basicPercent !== undefined) {
          doc.salaryConfig.basicPercent = safeNum(s.basicPercent, 50, { min: 0, max: 100 });
        }
        if (s.hraPercent !== undefined) {
          doc.salaryConfig.hraPercent = safeNum(s.hraPercent, 25, { min: 0, max: 100 });
        }
        if (s.conveyanceMonthly !== undefined) {
          doc.salaryConfig.conveyanceMonthly = safeNum(s.conveyanceMonthly, 1600, {
            min: 0,
            max: 1e7,
          });
        }
        if (s.otherAllowanceMode !== undefined) {
          doc.salaryConfig.otherAllowanceMode = safeStr(s.otherAllowanceMode, 'remainder');
        }
        if (s.defaultMonthlyGross !== undefined) {
          doc.salaryConfig.defaultMonthlyGross = safeNum(s.defaultMonthlyGross, 0, {
            min: 0,
            max: 1e8,
          });
        }
        if (s.defaultAnnualCtc !== undefined) {
          doc.salaryConfig.defaultAnnualCtc = safeNum(s.defaultAnnualCtc, 0, {
            min: 0,
            max: 1e9,
          });
        }
        doc.markModified('salaryConfig');
      }

      doc.updatedBy = req.user?._id || req.user?.userId || null;
      await doc.save();

      const companies = await getAllCompanyDocs();
      return res.json({
        message: 'Company settings updated successfully',
        settings: doc.toObject(),
        companies,
      });
    } catch (error) {
      console.error('updateCompanySettings:', error);
      return res
        .status(error.status || 500)
        .json({ error: error.message || 'Failed to update company settings' });
    }
  },

  /**
   * POST /api/admin/company-settings/upload-asset
   * Multipart: asset (PNG/JPG <= 2MB), companyKey, assetType (logo|signature|seal)
   */
  uploadCompanyAsset: async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: 'Image file (asset) is required' });
      }
      const key = normalizeCompanyKey(req.body?.companyKey || req.body?.company);
      if (!key) {
        return res.status(400).json({
          error: 'companyKey is required and must be "urbancode" or "jobzenter".',
        });
      }
      const assetType = safeStr(req.body?.assetType).toLowerCase();
      const targetField = ALLOWED_ASSET_FIELDS[assetType];
      if (!targetField) {
        return res.status(400).json({
          error: 'assetType must be one of: logo, signature, seal',
        });
      }

      const ext = req.file.mimetype === 'image/png' ? '.png' : '.jpg';
      const folder = `company-assets/${key}`;
      const publicId = `${assetType}_${Date.now()}`;
      const localDir = path.join(__dirname, '..', 'uploads', 'company-assets', key);
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      const localFileName = `${publicId}${ext}`;
      fs.writeFileSync(path.join(localDir, localFileName), req.file.buffer);
      let fileUrl = `${PUBLIC_API.replace(/\/$/, '')}/uploads/${folder}/${localFileName}`;

      try {
        const streamUpload = (buffer, options) =>
          new Promise((resolve, reject) => {
            const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
              if (result) resolve(result);
              else reject(error || new Error('Cloudinary upload failed'));
            });
            const readable = new Readable();
            readable._read = () => {};
            readable.push(buffer);
            readable.push(null);
            readable.pipe(stream);
          });

        const uploaded = await streamUpload(req.file.buffer, {
          folder: `company_assets/${key}`,
          resource_type: 'image',
          public_id: publicId,
        });
        if (uploaded?.secure_url || uploaded?.url) {
          fileUrl = uploaded.secure_url || uploaded.url;
        }
      } catch (cloudErr) {
        console.error(
          'Cloudinary company asset upload failed, using local file:',
          cloudErr?.message || cloudErr
        );
      }

      const doc = await ensureCompanySeed(key);
      doc[targetField] = fileUrl;
      doc.updatedBy = req.user?._id || req.user?.userId || null;
      await doc.save();

      const companies = await getAllCompanyDocs();
      return res.json({
        message: `${assetType} uploaded successfully`,
        companyKey: key,
        assetType,
        url: fileUrl,
        settings: doc.toObject(),
        companies,
      });
    } catch (error) {
      console.error('uploadCompanyAsset:', error);
      return res
        .status(error.status || 500)
        .json({ error: error.message || 'Failed to upload company asset' });
    }
  },

  /**
   * GET /api/admin/company-settings/asset-proxy?url=...
   * Admin-only safe image proxy so browser pdf-lib can embed Cloudinary / local uploads without CORS issues.
   */
  proxyCompanyAsset: async (req, res) => {
    try {
      const rawUrl = safeStr(req.query.url);
      if (!isAllowedProxyUrl(rawUrl)) {
        return res.status(400).json({ error: 'Invalid or disallowed asset URL' });
      }

      // Local upload path shortcut
      if (rawUrl.startsWith('/uploads/company-assets/')) {
        const safeRel = path.normalize(rawUrl).replace(/^(\.\.[/\\])+/, '');
        const absPath = path.join(__dirname, '..', safeRel);
        const rootUploads = path.join(__dirname, '..', 'uploads', 'company-assets');
        if (!absPath.startsWith(rootUploads) || !fs.existsSync(absPath)) {
          return res.status(404).json({ error: 'Asset not found' });
        }
        const ext = path.extname(absPath).toLowerCase();
        res.setHeader('Content-Type', ext === '.png' ? 'image/png' : 'image/jpeg');
        res.setHeader('Cache-Control', 'private, max-age=300');
        return fs.createReadStream(absPath).pipe(res);
      }

      const upstream = await axios.get(rawUrl, {
        responseType: 'arraybuffer',
        timeout: 15000,
        maxContentLength: 5 * 1024 * 1024,
      });
      const ct = String(upstream.headers['content-type'] || 'image/png');
      if (!ct.startsWith('image/')) {
        return res.status(400).json({ error: 'Asset is not a valid image' });
      }
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'private, max-age=300');
      return res.send(Buffer.from(upstream.data));
    } catch (error) {
      console.error('proxyCompanyAsset:', error?.message || error);
      return res.status(502).json({ error: 'Could not fetch asset image' });
    }
  },
};

module.exports = companySettingsController;
