const asyncHandler = require('../utils/asyncHandler');
const NursingPackage = require('../models/nursingPackageModel');
const { withPackagePriceFields } = require('../utils/nursingPackagePricing');

const list = asyncHandler(async (req, res) => {
  const packages = await NursingPackage.find({ isActive: true })
    .sort({ sortOrder: 1, name: 1 })
    .populate('serviceIds')
    .lean();
  return res.json({
    success: true,
    data: packages.map((p) => withPackagePriceFields(p, p.serviceIds)),
  });
});

const detail = asyncHandler(async (req, res) => {
  const pkg = await NursingPackage.findById(req.params.id).populate('serviceIds').lean();
  if (!pkg) return res.status(404).json({ success: false, message: 'الباقة غير موجودة' });
  return res.json({ success: true, data: withPackagePriceFields(pkg, pkg.serviceIds) });
});

module.exports = { list, detail };
