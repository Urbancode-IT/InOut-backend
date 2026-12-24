const User = require('../models/User');

/**
 * Enforce per-employee Comp Off permission against live DB state.
 * Must run after `auth` middleware.
 * Never trusts client flags or stale JWT claims.
 */
async function requireCompOffAccess(req, res, next) {
  try {
    const userId = req.user && req.user._id;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const user = await User.findById(userId)
      .select('_id role isActive compOffEnabled name email employeeId')
      .lean();

    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        error: 'Account is inactive. Please contact admin.',
        code: 'ACCOUNT_INACTIVE',
      });
    }

    if (user.role !== 'employee' || user.compOffEnabled !== true) {
      return res.status(403).json({
        error: 'Comp Off access is not enabled for your account.',
        code: 'COMP_OFF_DISABLED',
      });
    }

    req.compOffUser = user;
    return next();
  } catch (err) {
    console.error('Comp Off access check error:', err);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

module.exports = { requireCompOffAccess };
