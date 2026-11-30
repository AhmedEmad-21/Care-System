module.exports = {
  type: 'object',
  additionalProperties: false,
  required: ['name'],
  properties: {
    name: { type: 'string', minLength: 1 },
    description: { type: ['string', 'null'] },
    icon: { type: ['string', 'null'] },
    serviceIds: { type: 'array', items: { type: 'string' } },
    discountType: { type: ['string', 'null'], enum: ['percent', 'amount', '', null] },
    discountValue: { type: 'number', minimum: 0 },
    sortOrder: { type: 'number' },
    isActive: { type: 'boolean' },
  },
};
