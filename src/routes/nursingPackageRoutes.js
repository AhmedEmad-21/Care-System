const express = require('express');
const nursingPackageController = require('../controllers/nursingPackageController');

const router = express.Router();

router.get('/', nursingPackageController.list);
router.get('/:id', nursingPackageController.detail);

module.exports = router;
