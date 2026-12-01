const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { ROLES } = require('../constants/roles');

const refreshTokenSchema = new mongoose.Schema({
  sid: String,
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
  createdAt: { type: Date, default: Date.now },
  userAgent: String,
  ipAddress: String,
}, { _id: false });

const userSchema = new mongoose.Schema(
  {
    tenantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tenant', default: null, index: true },
    name: { type: String, required: true, trim: true },
    email: { type: String, required: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: Object.values(ROLES), required: true, index: true },
    isActive: { type: Boolean, default: true },
    lastLogin: { type: Date },
    avatar: { type: String, default: null },
    phone: { type: String, trim: true },
    refreshTokens: { type: [refreshTokenSchema], default: [] },
    permissions: { type: [String], default: [] },
  },
  { timestamps: true }
);

// Compound unique: email per tenant (null tenantId for super_admin is allowed once)
userSchema.index({ tenantId: 1, email: 1 }, { unique: true });

userSchema.methods.comparePassword = async function (plain) {
  return bcrypt.compare(plain, this.passwordHash);
};

module.exports = mongoose.model('User', userSchema);