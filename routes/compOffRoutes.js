const express = require('express');
const router = express.Router();
const auth = require('../middleware/auth');
const role = require('../middleware/role');
const { requireCompOffAccess } = require('../middleware/compOffAccess');
const compOffController = require('../controllers/compOffController');

// Employee endpoints — strictly gated by each employee's own live `compOffEnabled` flag
router.post('/', auth, requireCompOffAccess, compOffController.submitCompOff);
router.get('/me', auth, requireCompOffAccess, compOffController.getMyCompOffRequests);

// Admin endpoints — review, approve/reject, or delete requests
router.get('/all', auth, role('admin'), compOffController.getAllCompOffRequests);
router.patch('/:id', auth, role('admin'), compOffController.updateCompOffStatus);
router.delete('/:id', auth, role('admin'), compOffController.deleteCompOffRequest);

module.exports = router;
