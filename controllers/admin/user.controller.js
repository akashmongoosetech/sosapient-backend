const bcrypt = require('bcryptjs');
const User = require('../../models/User');

const PERMITTED_ROLES = ['USER', 'ADMIN', 'MANAGER'];

const bcryptRounds = process.env.NODE_ENV === 'production' ? 12 : 10;

function isValidMobile(value) {
  const v = String(value || '').trim().replace(/[\s-]/g, '');
  if (/^\+[1-9]\d{7,14}$/.test(v)) return true;
  if (/^[6-9]\d{9}$/.test(v)) return true;
  return false;
}

function normalizeMobile(value) {
  return String(value || '').trim().replace(/[\s-]/g, '');
}

function safeUser(user) {
  return {
    id: String(user._id),
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    email: user.email,
    mobile: user.mobile,
    profilePic: user.profilePic || '',
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

// GET /api/admin/users — list users with search, role/status filter, pagination
async function listUsers(req, res) {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '10', 10)));
    const search = String(req.query.search || '').trim();
    const role = String(req.query.role || '').trim();
    const status = String(req.query.status || '').trim();

    const filter = {};
    if (search) {
      filter.$or = [
        { firstName: { $regex: search, $options: 'i' } },
        { lastName: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { username: { $regex: search, $options: 'i' } }
      ];
    }
    if (role && PERMITTED_ROLES.includes(role)) {
      filter.role = role;
    }

    const [items, total] = await Promise.all([
      User.find(filter)
        .select('-passwordHash -refreshTokens')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      User.countDocuments(filter)
    ]);

    return res.json({
      success: true,
      data: items.map(safeUser),
      pagination: { page, limit, totalItems: total, totalPages: Math.ceil(total / limit) }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Error loading users' : (error.message || 'Error loading users') });
  }
}

// GET /api/admin/users/:id — single user details
async function getUser(req, res) {
  try {
    const user = await User.findById(req.params.id).select('-passwordHash -refreshTokens').lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    return res.json({ success: true, data: safeUser(user) });
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    return res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Error loading user' : (error.message || 'Error loading user') });
  }
}

// POST /api/admin/users — create user
async function createUser(req, res) {
  try {
    const { firstName, lastName, username, email, mobile, profilePic, password, confirmPassword, role } = req.body || {};

    if (!firstName || !String(firstName).trim() || String(firstName).trim().length < 2 || String(firstName).trim().length > 50) {
      return res.status(400).json({ success: false, message: 'First name is required (2-50 characters)' });
    }
    if (!lastName || !String(lastName).trim() || String(lastName).trim().length < 2 || String(lastName).trim().length > 50) {
      return res.status(400).json({ success: false, message: 'Last name is required (2-50 characters)' });
    }
    const uname = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9_.]{3,30}$/.test(uname)) {
      return res.status(400).json({ success: false, message: 'Username is required (3-30 chars: letters, numbers, dot, underscore)' });
    }
    const mail = String(email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) || mail.length > 160) {
      return res.status(400).json({ success: false, message: 'A valid email address is required' });
    }
    const mob = normalizeMobile(mobile);
    if (!isValidMobile(mob)) {
      return res.status(400).json({ success: false, message: 'A valid mobile number is required' });
    }
    if (!password || String(password).length < 8 || String(password).length > 128) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }
    if (password !== confirmPassword) {
      return res.status(400).json({ success: false, message: 'Passwords do not match' });
    }
    if (!role || !PERMITTED_ROLES.includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role. Allowed roles: USER, ADMIN, MANAGER' });
    }

    const existingEmail = await User.findOne({ email: mail });
    if (existingEmail) {
      return res.status(409).json({ success: false, message: 'Email already exists' });
    }
    const existingUsername = await User.findOne({ username: uname });
    if (existingUsername) {
      return res.status(409).json({ success: false, message: 'Username already exists' });
    }
    const existingMobile = await User.findOne({ mobile: mob });
    if (existingMobile) {
      return res.status(409).json({ success: false, message: 'Mobile number already exists' });
    }

    const passwordHash = await bcrypt.hash(String(password), bcryptRounds);
    const user = new User({
      firstName: String(firstName).trim(),
      lastName: String(lastName).trim(),
      username: uname,
      email: mail,
      mobile: mob,
      profilePic: profilePic ? String(profilePic).trim() : '',
      passwordHash,
      role
    });
    await user.save();

    return res.status(201).json({ success: true, message: 'User created successfully', data: safeUser(user) });
  } catch (error) {
    if (error && error.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0] || 'field';
      return res.status(409).json({ success: false, message: `${field} already exists` });
    }
    if (error && error.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: 'Validation failed' });
    }
    return res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Error creating user' : (error.message || 'Error creating user') });
  }
}

// PUT /api/admin/users/:id — update user
async function updateUser(req, res) {
  try {
    const user = await User.findById(req.params.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Prevent self-role escalation / self-demotion via API manipulation
    const actingAdminId = String(req.user && req.user._id);
    const targetId = String(user._id);
    if (actingAdminId === targetId) {
      return res.status(400).json({ success: false, message: 'You cannot modify your own account through this endpoint' });
    }

    const body = req.body || {};
    const updatableFields = ['firstName', 'lastName', 'username', 'email', 'mobile', 'profilePic', 'role', 'password'];

    if (body.firstName !== undefined) {
      const v = String(body.firstName).trim();
      if (v.length < 2 || v.length > 50) {
        return res.status(400).json({ success: false, message: 'First name is required (2-50 characters)' });
      }
      user.firstName = v;
    }
    if (body.lastName !== undefined) {
      const v = String(body.lastName).trim();
      if (v.length < 2 || v.length > 50) {
        return res.status(400).json({ success: false, message: 'Last name is required (2-50 characters)' });
      }
      user.lastName = v;
    }
    if (body.username !== undefined) {
      const v = String(body.username).trim().toLowerCase();
      if (!/^[a-z0-9_.]{3,30}$/.test(v)) {
        return res.status(400).json({ success: false, message: 'Username is required (3-30 chars: letters, numbers, dot, underscore)' });
      }
      user.username = v;
    }
    if (body.email !== undefined) {
      const v = String(body.email).trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) || v.length > 160) {
        return res.status(400).json({ success: false, message: 'A valid email address is required' });
      }
      const existing = await User.findOne({ email: v, _id: { $ne: user._id } });
      if (existing) {
        return res.status(409).json({ success: false, message: 'Email already exists' });
      }
      user.email = v;
    }
    if (body.mobile !== undefined) {
      const v = normalizeMobile(body.mobile);
      if (!isValidMobile(v)) {
        return res.status(400).json({ success: false, message: 'A valid mobile number is required' });
      }
      const existing = await User.findOne({ mobile: v, _id: { $ne: user._id } });
      if (existing) {
        return res.status(409).json({ success: false, message: 'Mobile number already exists' });
      }
      user.mobile = v;
    }
    if (body.profilePic !== undefined) {
      const v = String(body.profilePic).trim();
      user.profilePic = v;
    }
    if (body.role !== undefined) {
      if (!PERMITTED_ROLES.includes(body.role)) {
        return res.status(400).json({ success: false, message: 'Invalid role. Allowed roles: USER, ADMIN, MANAGER' });
      }
      user.role = body.role;
    }
    if (body.password !== undefined && String(body.password).trim() !== '') {
      const pw = String(body.password);
      if (pw.length < 8 || pw.length > 128) {
        return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
      }
      user.passwordHash = await bcrypt.hash(pw, bcryptRounds);
      user.tokenVersion = (user.tokenVersion || 0) + 1;
      user.refreshTokens = [];
    }

    await user.save();
    return res.json({ success: true, message: 'User updated successfully', data: safeUser(user) });
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if (error && error.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0] || 'field';
      return res.status(409).json({ success: false, message: `${field} already exists` });
    }
    if (error && error.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: 'Validation failed' });
    }
    return res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Error updating user' : (error.message || 'Error updating user') });
  }
}

// DELETE /api/admin/users/:id — delete user
async function deleteUser(req, res) {
  try {
    const targetId = req.params.id;
    const actingAdminId = String(req.user && req.user._id);

    if (actingAdminId === targetId) {
      return res.status(400).json({ success: false, message: 'Cannot delete your own account' });
    }

    const user = await User.findById(targetId);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Prevent deletion of the last active Admin
    if (user.role === 'ADMIN') {
      const adminCount = await User.countDocuments({ role: 'ADMIN' });
      if (adminCount <= 1) {
        return res.status(400).json({ success: false, message: 'Cannot delete the last active Admin' });
      }
    }

    await User.deleteOne({ _id: targetId });
    return res.json({ success: true, message: 'User deleted successfully' });
  } catch (error) {
    if (error.name === 'CastError') {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    return res.status(500).json({ success: false, message: process.env.NODE_ENV === 'production' ? 'Error deleting user' : (error.message || 'Error deleting user') });
  }
}

module.exports = { listUsers, getUser, createUser, updateUser, deleteUser };
