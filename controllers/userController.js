// -----------------------------
// 📁 controllers/userController.js
// -----------------------------
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const Schedule = require('../models/Schedule');
const Attendance = require('../models/Attendance');
const LeaveRequest = require('../models/LeaveRequest');
const CompOffRequest = require('../models/CompOffRequest');
const Task = require('../models/Task');
const Payslip = require('../models/Payslip');
const PendingUser = require('../models/PendingUser');
const {
  clearIncompleteTrackingIfComplete,
  unlockIfProfileComplete,
  getMissingProfileFields,
} = require('../utils/profileCompletion');
const {
  maskSensitiveUserFields,
  maskSensitiveUserList,
} = require('../utils/sensitiveUserFields');
const { releaseLockIfCheckedInToday } = require('../services/missedAttendanceLockService');

const withProfileCompletion = (user) => {
  const obj = typeof user.toObject === 'function' ? user.toObject() : { ...user };
  const missingFields = getMissingProfileFields(user);
  obj.profileIncomplete = missingFields.length > 0;
  obj.missingFields = missingFields;
  return obj;
};

const applyBankDetailsToUpdate = (updateData, bankDetails) => {
  if (!bankDetails || typeof bankDetails !== 'object') return;
  Object.entries(bankDetails).forEach(([key, value]) => {
    if (value !== undefined && value !== null) {
      updateData[`bankDetails.${key}`] = value;
    }
  });
};

const userController = {
  getAllUsers: async (req, res) => {
    try {
  const users = await User.find( { name: { $ne: "Admin" } },{
         
        name: 1,
        email: 1,
        role: 1,
        phone: 1,
  dateOfBirth: 1,
        position: 1,
        company: 1,
        salary: 1,
        department: 1,
        branch: 1,
        works: 1,
        qualification: 1,
        dateOfJoining: 1,
    dateOfRelieving: 1,
  address: 1,
  bloodGroup:  1,
        isActive: 1,
        activationStatus: 1,
        pendingRegistrationId: 1,
        offerLetter: 1,
        previousCompany: 1,
        previousWorkExperience: 1,
        previousJobRole: 1,
        totalYearsOfExperience: 1,
        isFresher: 1,
        workExperience: 1,
    profilePic: 1,
    letterCopies: 1,
        skills: 1,
        rolesAndResponsibility: 1,
        bankDetails: 1,
        pan: 1,
        uan: 1,
        esiNumber: 1,
        empGrade: 1,
        aadharNumber: 1,
        aadharCard: 1,
        adminComments: 1,
        employeeId: 1,
        attendanceLocked: 1,
        profileIncompleteSince: 1,
        attendanceLockedAt: 1,
        inoutBlocked: 1,
        inoutBlockedAt: 1,
        inoutBlockedForDate: 1,
        inoutLockWaivedForDate: 1,
        skipAttendanceReminders: 1,
        compOffEnabled: 1,
        createdAt: 1,
        updatedAt: 1
      }).sort({name: 1});

      await Promise.all(users.map((user) => unlockIfProfileComplete(user)));

      res.json(maskSensitiveUserList(users, req.user));
    } catch (error) {
      console.error('Error fetching users:', error);
      res.status(500).json({ error: 'Failed to fetch users' });
    }
  },

  getSingleUser: async (req, res) => {
    try {
      const user = await User.findById(req.params.id).select('-password');

      if (!user) {
        return res.status(404).json({ error: 'User not found' });
      }

      await unlockIfProfileComplete(user);

      res.json(user);
    } catch (error) {
      console.error('Error fetching user:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  },
  getProfile: async (req, res) => {
    try {
      // auth middleware sets req.user
      const userId = (req.user && req.user._id) || null;

      if (!userId) return res.status(401).json({ message: 'Unauthorized' });

      const user = await User.findById(userId).select('-password');

      if (!user) return res.status(404).json({ message: 'User not found' });

      await releaseLockIfCheckedInToday(user);
      await unlockIfProfileComplete(user);

      res.json(maskSensitiveUserFields(withProfileCompletion(user), req.user));
    } catch (error) {
      res.status(500).json({ message: error.message });
    }
  },

  updateProfile: async (req, res) => {
    try {
      const userId = (req.user && req.user._id) || null;
      if (!userId) return res.status(401).json({ message: 'Unauthorized' });

      if (
        'salary' in req.body ||
        'isActive' in req.body ||
        'empGrade' in req.body ||
        'compOffEnabled' in req.body
      ) {
        return res.status(403).json({
          message: 'Salary, active status, employee grade, and Comp Off access can only be updated by an admin',
        });
      }

      const isAdminSelf = req.user && req.user.role === 'admin';

      // Admins are not employees — only allow account basics on self-update
      if (isAdminSelf) {
        const { name, email, password, phone, profilePic } = req.body;
        const updateData = {};
        if (name) updateData.name = name;
        if (email) updateData.email = email;
        if (phone !== undefined) updateData.phone = phone;
        if (profilePic !== undefined) updateData.profilePic = profilePic;
        if (password) updateData.password = await bcrypt.hash(password, 10);

        const updated = await User.findByIdAndUpdate(userId, { $set: updateData }, { new: true }).select('-password');
        if (!updated) return res.status(404).json({ message: 'User not found' });
        return res.json(maskSensitiveUserFields(withProfileCompletion(updated), req.user));
      }

      // Only allow a whitelist of updatable fields to avoid mass assignment
      const {
        name,
        email,
        password,
        phone,
        position,
        company,
        address,
        bloodGroup,
        department,
        qualification,
        dateOfJoining,
        dateOfBirth,
        dateOfRelieving,
        skills,
        rolesAndResponsibility,
        profilePic,
        bankDetails,
        branch,
        works,
        pan,
        uan,
        esiNumber,
        aadharNumber,
      } = req.body;

      const updateData = {};
      if (name) updateData.name = name;
      if (email) updateData.email = email;
      if (phone) updateData.phone = phone;
      if (position) updateData.position = position;
      if (company) updateData.company = company;
      if (address) updateData.address = address;
      if (bloodGroup) updateData.bloodGroup = bloodGroup;
      if (department) updateData.department = department;
      if (qualification) updateData.qualification = qualification;
      if (profilePic !== undefined) updateData.profilePic = profilePic;
      if (Array.isArray(skills)) updateData.skills = skills;
      if (Array.isArray(rolesAndResponsibility)) updateData.rolesAndResponsibility = rolesAndResponsibility;
      applyBankDetailsToUpdate(updateData, bankDetails);
      if (branch !== undefined) updateData.branch = branch;
      if (Array.isArray(works)) updateData.works = works;
      if (pan !== undefined) updateData.pan = pan;
      if (uan !== undefined) updateData.uan = uan;
      if (esiNumber !== undefined) updateData.esiNumber = esiNumber;
      if (aadharNumber !== undefined) updateData.aadharNumber = aadharNumber;
    if (dateOfJoining) updateData.dateOfJoining = new Date(dateOfJoining);
    if (dateOfBirth) updateData.dateOfBirth = new Date(dateOfBirth);
    if (dateOfRelieving) updateData.dateOfRelieving = new Date(dateOfRelieving);
      if (password) updateData.password = await bcrypt.hash(password, 10);

      const updated = await User.findByIdAndUpdate(userId, { $set: updateData }, { new: true }).select('-password');

      if (!updated) return res.status(404).json({ message: 'User not found' });

      await clearIncompleteTrackingIfComplete(updated);

      res.json(maskSensitiveUserFields(withProfileCompletion(updated), req.user));
    } catch (error) {
      console.error('Error in updateProfile:', error);
      res.status(500).json({ message: error.message });
    }
  },

  getLoggedInUser: async (req, res) => {
    try {
      const user = await User.findById(req.user._id).select('-password');
      if (!user) return res.status(404).json({ error: 'User not found' });
      await releaseLockIfCheckedInToday(user);
      await unlockIfProfileComplete(user);
      res.json(maskSensitiveUserFields(withProfileCompletion(user), req.user));
    } catch (error) {
      console.error('Error fetching user:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  acknowledgeInoutUnlockNotice: async (req, res) => {
    try {
      const user = await User.findById(req.user._id);
      if (!user) return res.status(404).json({ error: 'User not found' });
      user.inoutUnlockNoticePending = false;
      await user.save();
      res.json({ inoutUnlockNoticePending: false });
    } catch (error) {
      console.error('Error clearing In-Out unlock notice:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  updateUser: async (req, res) => {
  try {
    console.log("Entering update user");
    const userId = req.params.id;
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({ error: 'Invalid user ID.' });
    }
    const {
      name,
      email,
      password,
      phone,
      position,
      company,
      salary,
      address,
      bloodGroup,
      department,
      qualification,
      dateOfJoining,
      dateOfBirth,
      dateOfRelieving,
      skills,
      rolesAndResponsibility,
      profilePic,
      bankDetails,
      isActive,
      employeeId,
      adminComments,
      skipAttendanceReminders,
      compOffEnabled,
      branch,
      works,
      pan,
      uan,
      esiNumber,
      empGrade,
      aadharNumber,
      employmentType,
      schedule,
    } = req.body;

    const parseOptionalDate = (value, fieldLabel) => {
      if (value === undefined) return { skip: true };
      if (value === null || value === '') return { value: null };
      const parsed = new Date(value);
      if (Number.isNaN(parsed.getTime())) {
        const err = new Error(`Invalid ${fieldLabel}. Use a valid date.`);
        err.status = 400;
        throw err;
      }
      return { value: parsed };
    };

    const updateData = {};
    const unsetData = {};
    if (name !== undefined) updateData.name = name;

    if (email !== undefined) {
      const emailNorm = String(email || '').trim().toLowerCase();
      if (!emailNorm || !emailNorm.includes('@')) {
        return res.status(400).json({ error: 'Valid email is required.' });
      }
      const emailTaken = await User.findOne({
        email: emailNorm,
        _id: { $ne: userId },
      }).select('_id');
      if (emailTaken) {
        return res.status(400).json({
          error: 'This email ID already exists. Please use a different email.',
          code: 'EMAIL_EXISTS',
        });
      }
      updateData.email = emailNorm;
    }

    if (phone !== undefined) updateData.phone = phone;
    if (position !== undefined) updateData.position = position;
    if (company !== undefined) updateData.company = company;
    if (salary !== undefined && salary !== null && salary !== '') updateData.salary = Number(salary);
    if (department !== undefined) updateData.department = department;
    if (qualification !== undefined) updateData.qualification = qualification;
    if (profilePic !== undefined) updateData.profilePic = profilePic;
    if (address !== undefined) updateData.address = address;
    if (bloodGroup !== undefined) updateData.bloodGroup = bloodGroup;
    if (Array.isArray(skills)) updateData.skills = skills;
    if (Array.isArray(rolesAndResponsibility)) updateData.rolesAndResponsibility = rolesAndResponsibility;
    applyBankDetailsToUpdate(updateData, bankDetails);

    const joining = parseOptionalDate(dateOfJoining, 'date of joining');
    if (!joining.skip && joining.value) updateData.dateOfJoining = joining.value;

    const dob = parseOptionalDate(dateOfBirth, 'date of birth');
    if (!dob.skip) updateData.dateOfBirth = dob.value;

    const relieving = parseOptionalDate(dateOfRelieving, 'date of relieving');
    if (!relieving.skip) updateData.dateOfRelieving = relieving.value;

    if (password) updateData.password = await bcrypt.hash(password, 10);

    if (isActive !== undefined) updateData.isActive = isActive;
    if (employeeId !== undefined) {
      const empId = String(employeeId || '').trim();
      if (empId) {
        const empTaken = await User.findOne({
          employeeId: empId,
          _id: { $ne: userId },
        }).select('_id');
        if (empTaken) {
          return res.status(400).json({
            error: 'This Employee ID already exists. Please use a different ID.',
            code: 'EMPLOYEE_ID_EXISTS',
          });
        }
        updateData.employeeId = empId;
      } else {
        // '' collides on sparse unique index — clear instead of storing empty string
        unsetData.employeeId = 1;
      }
    }
    if (adminComments !== undefined) updateData.adminComments = adminComments;
    if (skipAttendanceReminders !== undefined) {
      updateData.skipAttendanceReminders = Boolean(skipAttendanceReminders);
    }
    if (compOffEnabled !== undefined) {
      const targetUser = await User.findById(userId).select('_id role').lean();
      if (!targetUser) {
        return res.status(404).json({ error: 'User not found' });
      }
      if (targetUser.role !== 'employee') {
        if (Boolean(compOffEnabled)) {
          return res.status(400).json({
            error: 'Comp Off access can only be enabled for employee accounts.',
          });
        }
      } else {
        updateData.compOffEnabled = Boolean(compOffEnabled);
      }
    }
    if (branch !== undefined) updateData.branch = branch;
    if (Array.isArray(works)) updateData.works = works;
    if (pan !== undefined) updateData.pan = pan;
    if (uan !== undefined) updateData.uan = uan;
    if (esiNumber !== undefined) updateData.esiNumber = esiNumber;
    if (empGrade !== undefined) updateData.empGrade = empGrade;
    if (aadharNumber !== undefined) updateData.aadharNumber = aadharNumber;
    if (employmentType !== undefined) {
      updateData.employmentType =
        String(employmentType).trim() === 'Part-Time' ? 'Part-Time' : 'Full-Time';
    }

    const mongoUpdate = { $set: updateData };
    if (Object.keys(unsetData).length) mongoUpdate.$unset = unsetData;

    const updatedUser = await User.findByIdAndUpdate(
      userId,
      mongoUpdate,
      { new: true, runValidators: true }
    ).select('-password');

    if (!updatedUser) return res.status(404).json({ error: 'User not found' });

    // Sync schedule collection when admin edits weekly hours from Edit User
    if (schedule && typeof schedule === 'object') {
      const schedulePayload = {
        weeklySchedule: schedule,
        user: updatedUser._id,
      };
      if (updateData.employmentType) {
        schedulePayload.employmentType = updateData.employmentType;
      }
      await Schedule.findOneAndUpdate(
        { user: updatedUser._id },
        { $set: schedulePayload },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
    } else if (updateData.employmentType) {
      await Schedule.findOneAndUpdate(
        { user: updatedUser._id },
        { $set: { employmentType: updateData.employmentType } }
      );
    }

    await clearIncompleteTrackingIfComplete(updatedUser);

    res.json({ message: 'User updated successfully', user: updatedUser });
  } catch (err) {
    console.error('Error updating user:', err);
    if (err?.status === 400) {
      return res.status(400).json({ error: err.message });
    }
    if (err?.name === 'ValidationError') {
      const first = Object.values(err.errors || {})[0];
      return res.status(400).json({
        error: first?.message || 'Invalid user data.',
        code: 'VALIDATION_ERROR',
      });
    }
    if (err?.name === 'CastError') {
      return res.status(400).json({
        error: `Invalid value for ${err.path || 'field'}.`,
        code: 'CAST_ERROR',
      });
    }
    // Mongo duplicate key (email / employeeId unique indexes)
    if (err?.code === 11000) {
      const key = Object.keys(err.keyPattern || err.keyValue || {})[0] || '';
      if (key === 'email') {
        return res.status(400).json({
          error: 'This email ID already exists. Please use a different email.',
          code: 'EMAIL_EXISTS',
        });
      }
      if (key === 'employeeId') {
        return res.status(400).json({
          error: 'This Employee ID already exists. Please use a different ID.',
          code: 'EMPLOYEE_ID_EXISTS',
        });
      }
      return res.status(400).json({
        error: 'A record with this value already exists.',
        code: 'DUPLICATE_KEY',
      });
    }
    res.status(500).json({ error: 'Internal server error' });
  }
},

  updateCompOffAccess: async (req, res) => {
    try {
      if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
        return res.status(400).json({ error: 'Invalid user ID.' });
      }

      const enabled =
        typeof req.body?.compOffEnabled === 'boolean'
          ? req.body.compOffEnabled
          : typeof req.body?.enabled === 'boolean'
            ? req.body.enabled
            : null;

      if (enabled === null) {
        return res.status(400).json({
          error: 'compOffEnabled (boolean) is required.',
        });
      }

      const target = await User.findById(req.params.id).select('_id role name email employeeId compOffEnabled');
      if (!target) {
        return res.status(404).json({ error: 'User not found' });
      }
      if (target.role !== 'employee') {
        return res.status(400).json({
          error: 'Comp Off access can only be configured for employee accounts.',
        });
      }

      // Independent per-employee permission: updating this employee never alters any other employee.
      const updatedUser = await User.findByIdAndUpdate(
        target._id,
        { $set: { compOffEnabled: enabled } },
        { new: true }
      ).select('-password');

      return res.json({
        message: `Comp Off access ${enabled ? 'enabled' : 'disabled'} for ${updatedUser.name}.`,
        compOffEnabled: updatedUser.compOffEnabled === true,
        user: updatedUser,
      });
    } catch (error) {
      console.error('Error updating Comp Off access:', error);
      return res.status(500).json({ error: 'Internal server error' });
    }
  },

  updateSalary: async (req, res) => {
    try {
      const { salary } = req.body;
      if (!salary || isNaN(salary)) return res.status(400).json({ error: 'Invalid salary value' });

      const updatedUser = await User.findByIdAndUpdate(
        req.params.id,
        { salary },
        { new: true }
      ).select('-password');

      if (!updatedUser) return res.status(404).json({ error: 'User not found' });

      res.json({ message: 'Salary updated successfully', user: updatedUser });
    } catch (error) {
      console.error('Error updating salary:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  getEmployeesForAttendance: async (req, res) => {
    try {
      const users = await User.find({ role: 'employee' }, '_id name email role employeeId');
      res.json(users);
    } catch (err) {
      console.error('Error fetching users:', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  },

  // Upload profile picture and save URL to user.profilePic
  uploadProfilePic: async (req, res) => {
    try {
      const userId = (req.user && req.user._id) || null;
      if (!userId) return res.status(401).json({ message: 'Unauthorized' });

      // multer-storage-cloudinary sets file.path to the uploaded image URL
      const imageUrl = req.file && (req.file.path || req.file.location || req.file.url);
      if (!imageUrl) return res.status(400).json({ message: 'No image uploaded' });

      const updated = await User.findByIdAndUpdate(userId, { profilePic: imageUrl }, { new: true }).select('-password');
      if (!updated) return res.status(404).json({ message: 'User not found' });

      res.json(maskSensitiveUserFields(updated, req.user));
    } catch (error) {
      console.error('Error uploading profile picture:', error);
      res.status(500).json({ message: error.message });
    }
  },

  // Upload Aadhar card image or document and save to user.aadharCard
  uploadAadharCard: async (req, res) => {
    try {
      const isAdmin = req.user?.role === 'admin';
      // Employees can only upload for themselves; admins may pass userId
      const userId = isAdmin
        ? (req.body.userId || (req.user && req.user._id) || null)
        : ((req.user && req.user._id) || null);
      if (!userId) return res.status(401).json({ message: 'Unauthorized' });

      const file = req.file;
      if (!file) return res.status(400).json({ message: 'No file uploaded' });

      // One-time upload for employees — only admin can replace an existing card
      const existing = await User.findById(userId).select('aadharCard aadharNumber');
      if (!existing) return res.status(404).json({ message: 'User not found' });
      if (!isAdmin && existing.aadharCard?.url) {
        return res.status(403).json({
          message: 'Aadhaar Card is already uploaded and cannot be changed. Contact admin if you need an update.',
        });
      }

      // Employees: OCR check so random docs (PAN, DL, selfies, etc.) are rejected.
      // Soft on infra/timeout so proxy cuts never surface as Axios "Network Error".
      if (!isAdmin) {
        const { verifyAadhaarDocument } = require('../utils/verifyAadhaarDocument');
        const verification = await verifyAadhaarDocument(file, {
          expectedAadhaarNumber: existing.aadharNumber,
          timeoutMs: 12000,
          softOnInfraError: true,
        });
        if (!verification.ok) {
          return res.status(400).json({
            message: verification.message,
            code: 'NOT_AADHAAR_DOCUMENT',
          });
        }
        if (verification.skipped) {
          console.warn('Aadhaar OCR skipped for user', String(userId), verification.message);
        }
      }

      const fs = require('fs');
      const path = require('path');
      const PUBLIC_API = (process.env.PUBLIC_API_URL || 'https://api.inout.urbancode.tech').replace(/\/$/, '');

      const saveLocalAadhar = (buffer, originalName) => {
        const uploadsDir = path.join(__dirname, '../uploads/aadhar_cards');
        if (!fs.existsSync(uploadsDir)) {
          fs.mkdirSync(uploadsDir, { recursive: true });
        }
        const ext = path.extname(originalName || '') || (
          (file.mimetype === 'application/pdf') ? '.pdf' : '.png'
        );
        const fileName = `aadhar-${userId}-${Date.now()}${ext}`;
        fs.writeFileSync(path.join(uploadsDir, fileName), buffer);
        return `${PUBLIC_API}/uploads/aadhar_cards/${fileName}`;
      };

      let fileUrl = '';
      if (file.buffer) {
        // Local-first: respond from disk URL. Cloudinary is best-effort in background
        // so slow CDN uploads cannot trip nginx/proxy timeouts ("Network Error").
        try {
          fileUrl = saveLocalAadhar(file.buffer, file.originalname);
          console.log('Saved Aadhaar card locally:', fileUrl);
        } catch (localErr) {
          console.error('Local Aadhaar save failed:', localErr?.message || localErr);
        }
      } else {
        fileUrl = file.path || file.location || file.url;
      }

      if (!fileUrl) return res.status(400).json({ message: 'Failed to process file upload' });

      const aadharCardObj = {
        url: fileUrl,
        filename: file.originalname || 'aadhar_card',
        uploadedAt: new Date(),
      };

      const updated = await User.findByIdAndUpdate(
        userId,
        { aadharCard: aadharCardObj },
        { new: true }
      ).select('-password');

      if (!updated) return res.status(404).json({ message: 'User not found' });

      await clearIncompleteTrackingIfComplete(updated);

      res.json({
        message: 'Aadhar card uploaded successfully',
        aadharCard: updated.aadharCard,
        user: maskSensitiveUserFields(withProfileCompletion(updated), req.user),
      });

      // Background Cloudinary mirror — never block the HTTP response
      if (file.buffer) {
        const bufferCopy = Buffer.from(file.buffer);
        const originalName = file.originalname || 'aadhar_card';
        const mime = file.mimetype || '';
        setImmediate(async () => {
          try {
            const cloudinary = require('../config/cloudinary');
            const { Readable } = require('stream');
            const withTimeout = (promise, ms, label) =>
              Promise.race([
                promise,
                new Promise((_, reject) =>
                  setTimeout(() => reject(new Error(label || 'upload timed out')), ms)
                ),
              ]);
            const streamUpload = (buffer, options) => new Promise((resolve, reject) => {
              const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
                if (result) resolve(result);
                else reject(error || new Error('Cloudinary upload returned no result'));
              });
              const readable = new Readable();
              readable._read = () => {};
              readable.push(buffer);
              readable.push(null);
              readable.pipe(stream);
            });

            const isPdf =
              mime === 'application/pdf' ||
              String(originalName).toLowerCase().endsWith('.pdf');
            const baseName = String(originalName).replace(/[^a-zA-Z0-9_-]/g, '_');
            const result = await withTimeout(
              streamUpload(bufferCopy, {
                folder: `aadhar_cards/${userId}`,
                resource_type: isPdf ? 'raw' : 'image',
                public_id: `${baseName}_${Date.now()}`,
              }),
              15000,
              'Cloudinary Aadhaar upload timed out'
            );
            const cloudUrl = result.secure_url || result.url;
            if (!cloudUrl) return;
            await User.findByIdAndUpdate(userId, {
              'aadharCard.url': cloudUrl,
              'aadharCard.filename': originalName,
            });
            console.log('Aadhaar card mirrored to Cloudinary:', cloudUrl);
          } catch (cloudErr) {
            console.error('Cloudinary Aadhaar background upload skipped:', cloudErr?.message || cloudErr);
          }
        });
      }
    } catch (error) {
      console.error('Error uploading Aadhar card:', error);
      res.status(500).json({ message: error.message || 'Failed to upload Aadhaar Card' });
    }
  },

  // Upload a generated letter PDF and attach it to the candidate's user record
  uploadLetter: async (req, res) => {
    try {
      const uploaderId = (req.user && req.user._id) || null;
      if (!uploaderId) return res.status(401).json({ message: 'Unauthorized' });

      // multer memory storage puts file buffer in req.file.buffer
      const file = req.file;
      if (!file || !file.buffer) return res.status(400).json({ message: 'No file uploaded' });

      let candidateId = req.body.candidateId;
      // if caller doesn't provide a candidateId, attach to uploader's own record
      if (!candidateId) candidateId = uploaderId;
      if (!candidateId) return res.status(400).json({ message: 'candidateId is required' });

      const candidateName = String(req.body.candidateName || '').trim();
      const letterName = String(req.body.letterName || '').trim();
      const letterType = String(req.body.letterType || '').trim();

      const fs = require('fs');
      const path = require('path');
      const cloudinary = require('../config/cloudinary');
      const {
        sanitizeFilename,
        toDownloadUrl,
        ensurePdfFilename,
      } = require('../utils/letterStorage');

      const PUBLIC_API = (
        process.env.PUBLIC_API_URL || 'https://api.inout.urbancode.tech'
      ).replace(/\/$/, '');

      const folder = `letter_copies/${candidateId}`;
      // Prefer letter title for storage name so admin table shows the generated letter type
      const preferredName =
        letterName ||
        file.originalname ||
        'letter';
      const baseName = sanitizeFilename(preferredName);
      const typePrefix = sanitizeFilename(letterType || 'letter');
      const stamp = Date.now();
      const publicId = `${typePrefix}_${baseName}_${stamp}`;

      // Always keep a local copy so All Letters works even if Cloudinary rejects the signature
      const localDir = path.join(__dirname, '../uploads', folder);
      if (!fs.existsSync(localDir)) {
        fs.mkdirSync(localDir, { recursive: true });
      }
      const localFileName = `${publicId}.pdf`;
      fs.writeFileSync(path.join(localDir, localFileName), file.buffer);
      let fileUrl = `${PUBLIC_API}/uploads/${folder}/${localFileName}`;

      try {
        // PDFs as raw (no format/type) — matches working aadhaar/register uploads
        const streamUpload = (buffer, options) =>
          new Promise((resolve, reject) => {
            const stream = cloudinary.uploader.upload_stream(options, (error, result) => {
              if (result) resolve(result);
              else reject(error || new Error('Cloudinary upload returned no result'));
            });
            const { Readable } = require('stream');
            const readable = new Readable();
            readable._read = () => {};
            readable.push(buffer);
            readable.push(null);
            readable.pipe(stream);
          });

        const result = await streamUpload(file.buffer, {
          folder,
          resource_type: 'raw',
          public_id: publicId,
        });
        const cloudUrl = result.secure_url || result.url;
        if (cloudUrl) fileUrl = cloudUrl;
      } catch (cloudErr) {
        console.error(
          'Cloudinary letter upload failed, using local file:',
          cloudErr?.message || cloudErr
        );
      }

      const filename = ensurePdfFilename(
        letterName || file.originalname || `${baseName}.pdf`
      );
      const downloadUrl = toDownloadUrl(fileUrl, filename);

      // push metadata into candidate's record (store viewable PDF URL)
      const updated = await User.findByIdAndUpdate(
        candidateId,
        {
          $push: {
            letterCopies: {
              url: fileUrl,
              filename,
              candidateName,
              letterName: letterName || filename.replace(/\.pdf$/i, ''),
              letterType,
              uploadedBy: uploaderId,
              uploadedAt: new Date(),
            },
          },
        },
        { new: true }
      ).select('-password');
      if (!updated) return res.status(404).json({ message: 'Candidate not found' });

      res.json({
        message: 'Uploaded',
        url: fileUrl,
        downloadUrl,
        filename,
        candidateName,
        letterName: letterName || filename.replace(/\.pdf$/i, ''),
        letterType,
        user: maskSensitiveUserFields(updated, req.user),
      });
    } catch (error) {
      console.error('Error uploading letter:', error);
      res.status(500).json({ message: error.message });
    }
  },

  /**
   * Hard-delete a user and related records (admin only).
   * Blocks deleting yourself or the shared "Admin" system account.
   */
  deleteUser: async (req, res) => {
    try {
      const { id } = req.params;
      const user = await User.findById(id);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }

      if (String(user.name || '').trim() === 'Admin') {
        return res.status(403).json({ message: 'Cannot delete the system Admin account' });
      }

      if (req.user && String(req.user._id) === String(user._id)) {
        return res.status(403).json({ message: 'Cannot delete your own account' });
      }

      const userId = user._id;

      await Promise.all([
        Schedule.deleteMany({ user: userId }),
        Attendance.deleteMany({ user: userId }),
        LeaveRequest.deleteMany({ user: userId }),
        // Preserve Comp Off history & audit records; snapshot identity and flag employeeDeleted
        CompOffRequest.updateMany(
          { user: userId },
          {
            $set: {
              employeeDeleted: true,
              'employeeSnapshot.name': user.name || '',
              'employeeSnapshot.email': user.email || '',
              'employeeSnapshot.employeeId': user.employeeId || '',
            },
          }
        ),
        Task.deleteMany({ user: userId }),
        Payslip.deleteMany({ userId }),
        PendingUser.deleteMany({ linkedUserId: userId }),
      ]);

      await User.findByIdAndDelete(userId);

      res.json({
        message: 'User deleted successfully',
        id: String(userId),
        name: user.name,
        employeeId: user.employeeId || '',
      });
    } catch (error) {
      console.error('Error deleting user:', error);
      res.status(500).json({ message: 'Error deleting user', error: error.message });
    }
  },

};

module.exports = userController;
