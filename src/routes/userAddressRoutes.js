const express = require('express');
const authMW = require('../middlewares/authMW');
const validateAjvMW = require('../middlewares/validateAjvMW');
const ctrl = require('../controllers/userAddressController');

const router = express.Router();

const addAddressSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['text'],
  properties: {
    label: { type: 'string', maxLength: 40 },
    text: { type: 'string', minLength: 3, maxLength: 300 },
    makePrimary: { type: 'boolean' },
    governorateId: { type: 'string', minLength: 1 },
    location: {
      type: 'object',
      additionalProperties: false,
      required: ['type', 'coordinates'],
      properties: {
        type: { const: 'Point' },
        coordinates: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'number' } },
      },
    },
  },
};

router.get('/addresses', authMW, ctrl.list);
router.post('/addresses', authMW, validateAjvMW(addAddressSchema), ctrl.add);
router.patch('/addresses/:id/primary', authMW, ctrl.setPrimary);
router.patch('/addresses/:id/governorate', authMW, validateAjvMW({ type: 'object', additionalProperties: false, required: ['governorateId'], properties: { governorateId: { type: 'string', minLength: 1 } } }), ctrl.setGovernorate);
router.delete('/addresses/:id', authMW, ctrl.remove);

module.exports = router;
