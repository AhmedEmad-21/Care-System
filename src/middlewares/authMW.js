const { verifyToken } = require('../services/tokenService');
const { UnauthorizedError } = require('../errors/appErrors');
const User = require('../models/userModel');

// Authenticate requests by verifying JWT once and attaching user to req
module.exports = async function authMW(req, res, next) {
  try {
    const authHeader = req.headers['authorization'] || req.headers['Authorization'];
    if (!authHeader) {
      return next(new UnauthorizedError('Unauthorized: Missing Authorization header'));
    }

    const [scheme, token] = String(authHeader).split(' ');
    if (!token || !/^Bearer$/i.test(scheme)) {
      return next(new UnauthorizedError('Unauthorized: Invalid Authorization format'));
    }

      const verified = await verifyToken(token);
      if (verified?.tokenType && verified.tokenType !== 'access') {
        return next(new UnauthorizedError('Unauthorized: access token required'));
      }
    // الحساب المحذوف ما يكملش بجلسة قديمة: التوكن لازم يشاور على مستخدم موجود
    const tokenUserId = verified && (verified.id || verified._id);
    if (tokenUserId) {
      let accountStatus = null;
      let exists = true;
      try {
        const dbUser = await User.findById(tokenUserId).select('accountStatus').lean();
        exists = !!dbUser;
        accountStatus = dbUser ? dbUser.accountStatus : null;
      } catch (e) { exists = true; }
      if (!exists) return next(new UnauthorizedError('Unauthorized: account no longer exists'));
      if (accountStatus === 'deleted') return next(new UnauthorizedError('Unauthorized: account deleted'));
    }
    req.user = verified;
    if (req.user) {
      if (req.user.id && !req.user._id) req.user._id = req.user.id;
      if (req.user._id && !req.user.id) req.user.id = req.user._id;
    }
    return next();
  } catch (err) {
    if (err?.name === 'TokenExpiredError' || err?.name === 'JsonWebTokenError' || err?.status === 401) {
      return next(new UnauthorizedError('Unauthorized: invalid or expired token'));
    }

    return next(err);
  }
}
