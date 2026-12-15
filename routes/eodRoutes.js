const express = require('express');
const auth = require('../middleware/auth');
const eodController = require('../controllers/eodController');

const router = express.Router();

router.post('/', auth, eodController.submitEod);
router.get('/history', auth, eodController.getEodHistory);
router.get('/:date', auth, eodController.getEodByDate);

module.exports = router;
