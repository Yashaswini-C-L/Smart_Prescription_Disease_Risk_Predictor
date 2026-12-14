const { connectLocal } = require('./ddiLocal');
const mongoose = require('mongoose');
const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getJwtSecret, JWT_CONFIG } = require('../config/jwtConfig');

async function createLocalToken() {
  const secret = getJwtSecret();
  await connectLocal();
  const email = 'member3-ddi-local@example.invalid';
  const password = process.env.DDI_DEV_PASSWORD || randomBytes(32).toString('hex');
  if (password.length < 8 || Buffer.byteLength(password, 'utf8') > 72) throw new Error('Invalid development password length.');
  let user = await User.findOne({ email }).select('+password');
  if (user && user.name !== 'Member 3 local DDI test') throw new Error('Development fixture identity conflict.');
  if (!user) user = new User({ email, name: 'Member 3 local DDI test', activePatientCount: 0 });
  user.password = await bcrypt.hash(password, 12);
  user.isActive = true;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();
  return jwt.sign({ tokenVersion: user.tokenVersion }, secret, {
    algorithm: JWT_CONFIG.algorithm, issuer: JWT_CONFIG.issuer,
    subject: user._id.toString(), expiresIn: '1h'
  });
}

if (require.main === module) createLocalToken()
  .then(token => process.stdout.write(token + '\n'))
  .catch(() => { console.error('Local token creation failed. Check the local database and development environment.'); process.exitCode = 1; })
  .finally(() => mongoose.disconnect());

module.exports = { createLocalToken };
