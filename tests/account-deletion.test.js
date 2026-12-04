const path = require('path').resolve(__dirname, '..') + '/';
const { MongoMemoryServer } = require('mongodb-memory-server');
const { spawn } = require('child_process');
const results = [];
const T = (n, ok, d = '') => { results.push({ n, ok }); console.log((ok ? 'PASS ' : 'FAIL ') + n + (d ? '  -> ' + d : '')); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const mongo = await MongoMemoryServer.create();
  const uri = mongo.getUri() + 'cs_test';
  const env = { ...process.env, NODE_ENV: 'test', PORT: '4110', MONGO_URI: uri, JWT_SECRET: 't'.repeat(40), JWT_REFRESH_SECRET: 'r'.repeat(40), JWT_ISSUER: 'test', JWT_AUDIENCE: 'test', RATE_LIMIT_MAX: '100000' };
  Object.assign(process.env, env);
  const srv = spawn('node', ['src/app.js'], { cwd: path, env });
  let log = '';
  srv.stdout.on('data', (d) => log += d);
  srv.stderr.on('data', (d) => log += d);
  for (let i = 0; i < 40; i++) { await sleep(500); if (/Server running/.test(log)) break; }

  const mongoose = require(path + 'node_modules/mongoose');
  await mongoose.connect(uri);
  const User = require(path + 'src/models/userModel');
  const Nurse = require(path + 'src/models/nurseModel');
  const Svc = require(path + 'src/models/nursingServiceModel');
  const NB = require(path + 'src/models/nursingBookingModel');
  const Booking = require(path + 'src/models/bookingModel');
  const DeviceToken = require(path + 'src/models/userDeviceTokenModel');
  const AuditLog = require(path + 'src/models/auditLogModel');
  const { issueToken } = require(path + 'src/services/tokenService');

  const base = 'http://localhost:4110';
  const call = async (m, u, tok, body) => {
    const r = await fetch(base + u, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j = {}; const tx = await r.text();
    try { j = JSON.parse(tx); } catch (e) { j = { raw: tx.slice(0, 300) }; }
    return { s: r.status, j };
  };
  const tokOf = (u) => issueToken({ id: String(u._id), role: u.role, email: u.email, tokenType: 'access' });
  const LAT = 29.3088, LNG = 30.8419;
  const pt = () => ({ type: 'Point', coordinates: [LNG, LAT] });
  const mkUser = async (role, i, extra = {}) => User.create({
    role, name: role + i, email: role + i + '@t.test', passwordHash: 'Passw0rd!x',
    phoneNumber: '0100000' + String(i).padStart(4, '0'), address: 'test', location: pt(),
    addresses: [{ text: 'home', isPrimary: true, location: pt() }], ...extra,
  });

  const svc = await Svc.create({ name: 'حقنة', basePrice: 100, isActive: true });
  const nurseUser = await mkUser('Nurse', 11);
  const nurse = await Nurse.create({ name: 'nurseR', userId: nurseUser._id, phoneNumber: '01110001', location: pt(), rating: 0, workingHours: { start: '00:00', end: '23:59' }, isAvailable: true, commissionRate: 10 });
  const patient = await mkUser('Patient', 21);
  const P = tokOf(patient);
  const mkBooking = (status) => NB.create({ patientId: patient._id, nurseId: nurse._id, serviceId: svc._id, requestLocation: pt(), status, mode: 'now', requestedDate: '2026-01-01', totalCost: 130 });
  const bPending = await mkBooking('pending');
  const bDone = await mkBooking('completed');
  const legacyActive = await Booking.create({ patientId: patient._id, nurseId: nurse._id, serviceId: svc._id, requestLocation: pt(), status: 'confirmed', appointmentTime: new Date(Date.now() + 86400000), totalCost: 130 });
  await DeviceToken.create({ userId: patient._id, fcmToken: 'tok-' + Date.now(), deviceType: 'android' });

  // guards
  let r = await call('DELETE', '/api/auth/me', null, { password: 'Passw0rd!x' });
  T('login required to delete', r.s === 401, 's=' + r.s);
  r = await call('DELETE', '/api/auth/me', P, {});
  T('password required', r.s === 400, 's=' + r.s + ' ' + (r.j.message || ''));
  r = await call('DELETE', '/api/auth/me', P, { password: 'wrong-password' });
  T('wrong password rejected', r.s === 401, 's=' + r.s + ' ' + (r.j.message || ''));
  T('account still active after failed attempts', (await User.findById(patient._id).lean()).accountStatus === 'active');

  // real deletion
  r = await call('DELETE', '/api/auth/me', P, { password: 'Passw0rd!x' });
  T('deletion accepted', r.s === 200 && r.j.success === true, 's=' + r.s + ' ' + JSON.stringify(r.j.data || r.j.message || ''));
  const after = await User.findById(patient._id).lean();
  T('personal data scrubbed', after.name === 'مستخدم محذوف' && after.email.startsWith('deleted+') && after.phoneNumber.startsWith('deleted-') && after.address === 'محذوف' && after.profileImage === null && after.location === null, JSON.stringify({ name: after.name, email: after.email, phone: after.phoneNumber }));
  T('addresses cleared', Array.isArray(after.addresses) && after.addresses.length === 0);
  T('status deleted + deletedAt set', after.accountStatus === 'deleted' && !!after.deletedAt);
  T('password no longer works (hash rotated)', !(await (await User.findById(patient._id)).comparePassword('Passw0rd!x')));

  // bookings
  const b1 = await NB.findById(bPending._id).lean();
  const b2 = await Booking.findById(legacyActive._id).lean();
  const b3 = await NB.findById(bDone._id).lean();
  T('active nursing booking cancelled', b1.status === 'cancelled', b1.status);
  T('active legacy booking cancelled', b2.status === 'cancelled', b2.status);
  T('completed booking untouched', b3.status === 'completed', b3.status);
  T('financial record kept (booking still exists with its cost)', b3.totalCost === 130 && b1.totalCost === 130);

  // sessions
  T('device tokens removed', (await DeviceToken.countDocuments({ userId: patient._id })) === 0);
  r = await call('GET', '/api/auth/me', P);
  T('old access token rejected', r.s === 401, 's=' + r.s);
  r = await call('POST', '/api/auth/login', null, { email: 'Patient21@t.test', password: 'Passw0rd!x' });
  T('cannot log in after deletion', r.s === 401, 's=' + r.s);
  r = await call('DELETE', '/api/auth/me', P, { password: 'Passw0rd!x' });
  T('second deletion refused', r.s === 401 || r.s === 400, 's=' + r.s);
  T('audit log written', (await AuditLog.countDocuments({ action: 'account_deleted' })) === 1);

  // protected accounts
  const seedUser = await mkUser('Patient', 31, { isSeed: true });
  r = await call('DELETE', '/api/auth/me', tokOf(seedUser), { password: 'Passw0rd!x' });
  T('seed account cannot be deleted', r.s === 403, 's=' + r.s + ' ' + (r.j.message || ''));
  T('seed account still active', (await User.findById(seedUser._id).lean()).accountStatus === 'active');
  const admin = await mkUser('Admin', 41, { email: 'admin2@t.test' });
  r = await call('DELETE', '/api/auth/me', tokOf(admin), { password: 'Passw0rd!x' });
  T('admin account cannot be deleted from app', r.s === 403, 's=' + r.s);

  // nurse account deletion keeps clinical record but stops availability
  const N = tokOf(nurseUser);
  r = await call('DELETE', '/api/auth/me', N, { password: 'Passw0rd!x' });
  T('nurse can delete own account', r.s === 200, 's=' + r.s);
  T('nurse doc kept but unavailable', (await Nurse.findById(nurse._id).lean()).isAvailable === false);

  const failed = results.filter((x) => !x.ok);
  console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed');
  if (failed.length) console.log('FAILED: ' + failed.map((f) => f.n).join(' | '));
  srv.kill('SIGKILL');
  await mongoose.disconnect();
  await mongo.stop();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error('TEST CRASH', e); process.exit(1); });
