module.exports = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'basePrice'],
  properties: {
    name: { type: 'string', minLength: 1 },
    description: { type: 'string' },
    basePrice: { type: 'number', minimum: 0 },
    discountType: { type: ['string', 'null'], enum: ['percent', 'amount', '', null] },
    discountValue: { type: 'number', minimum: 0 },
    imageUrl: { type: ['string', 'null'] },
    sortOrder: { type: 'number' },
    isActive: { type: 'boolean' },
  },
};
