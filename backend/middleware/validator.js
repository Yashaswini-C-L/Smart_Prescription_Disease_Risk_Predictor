/**
 * Server-Side Input Validation & Sanitization Middleware
 * Enforces strict typing, field allowlists, length bounds, and formats.
 */

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const ALLOWED_GENDERS = ['male', 'female', 'other'];
const ALLOWED_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const isPlainObject = (val) => Boolean(val && typeof val === 'object' && !Array.isArray(val));

/**
 * Validates registration payload
 */
const validateRegistration = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  const { name, email, password } = req.body;

  if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Invalid input format. Name, email, and password must be text strings.'
    });
  }

  const trimmedName = name.trim();
  const trimmedEmail = email.trim();

  if (!trimmedName || !trimmedEmail || !password) {
    return res.status(400).json({
      success: false,
      message: 'Please provide name, email, and password'
    });
  }

  if (trimmedName.length < 2 || trimmedName.length > 70) {
    return res.status(400).json({
      success: false,
      message: 'Name must be between 2 and 70 characters'
    });
  }

  if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Please provide a valid email address'
    });
  }

  // Healthcare-grade password complexity (min 8 chars, max 72 UTF-8 bytes for bcrypt compatibility, letter + digit)
  if (password.length < 8) {
    return res.status(400).json({
      success: false,
      message: 'Password must be at least 8 characters long'
    });
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return res.status(400).json({
      success: false,
      message: 'Password must contain at least one letter and one number'
    });
  }

  // Store sanitized values for controller use
  req.body.name = trimmedName;
  req.body.email = trimmedEmail.toLowerCase();
  next();
};

/**
 * Validates login payload
 */
const validateLogin = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  const { email, password } = req.body;

  if (typeof email !== 'string' || typeof password !== 'string') {
    return res.status(400).json({
      success: false,
      message: 'Invalid input format. Email and password must be text strings.'
    });
  }

  const trimmedEmail = email.trim();

  if (!trimmedEmail || !password) {
    return res.status(400).json({
      success: false,
      message: 'Please provide email and password'
    });
  }

  if (Buffer.byteLength(password, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  if (trimmedEmail.length > 254 || !EMAIL_REGEX.test(trimmedEmail)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid email or password'
    });
  }

  req.body.email = trimmedEmail.toLowerCase();
  next();
};

/**
 * Validates and sanitizes patient profile updates
 */
const validateProfileUpdate = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  const {
    name,
    age,
    gender,
    bloodGroup,
    contactNumber,
    address,
    allergies,
    chronicConditions
  } = req.body;

  // Protect against forbidden field modifications
  const forbiddenFields = ['_id', 'id', 'role', 'password', 'email', 'createdAt', 'updatedAt', '__v'];
  for (const field of forbiddenFields) {
    if (req.body[field] !== undefined) {
      delete req.body[field]; // Strip unauthorized fields
    }
  }

  const sanitized = {};

  // Validate Name
  if (name !== undefined) {
    if (typeof name !== 'string') {
      return res.status(400).json({ success: false, message: 'Name must be a string' });
    }
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 70) {
      return res.status(400).json({ success: false, message: 'Name must be between 2 and 70 characters' });
    }
    sanitized.name = trimmed;
  }

  // Validate Age (reject booleans, arrays, objects)
  if (age !== undefined && age !== null && age !== '') {
    if (typeof age !== 'number' && (typeof age !== 'string' || age.trim() === '')) {
      return res.status(400).json({ success: false, message: 'Age must be an integer between 0 and 125' });
    }
    const numAge = Number(age);
    if (!Number.isInteger(numAge) || numAge < 0 || numAge > 125) {
      return res.status(400).json({ success: false, message: 'Age must be an integer between 0 and 125' });
    }
    sanitized.age = numAge;
  }

  // Validate Gender
  if (gender !== undefined && gender !== '') {
    if (typeof gender !== 'string' || !ALLOWED_GENDERS.includes(gender.toLowerCase())) {
      return res.status(400).json({
        success: false,
        message: `Gender must be one of: ${ALLOWED_GENDERS.join(', ')}`
      });
    }
    sanitized.gender = gender.toLowerCase();
  }

  // Validate Blood Group
  if (bloodGroup !== undefined && bloodGroup !== '') {
    if (typeof bloodGroup !== 'string' || !ALLOWED_BLOOD_GROUPS.includes(bloodGroup.toUpperCase())) {
      return res.status(400).json({
        success: false,
        message: `Blood group must be one of: ${ALLOWED_BLOOD_GROUPS.join(', ')}`
      });
    }
    sanitized.bloodGroup = bloodGroup.toUpperCase();
  }

  // Validate Contact Number
  if (contactNumber !== undefined) {
    if (typeof contactNumber !== 'string') {
      return res.status(400).json({ success: false, message: 'Contact number must be a string' });
    }
    const trimmed = contactNumber.trim();
    if (trimmed.length > 25) {
      return res.status(400).json({ success: false, message: 'Contact number cannot exceed 25 characters' });
    }
    sanitized.contactNumber = trimmed;
  }

  // Validate Address
  if (address !== undefined) {
    if (typeof address !== 'string') {
      return res.status(400).json({ success: false, message: 'Address must be a string' });
    }
    const trimmed = address.trim();
    if (trimmed.length > 200) {
      return res.status(400).json({ success: false, message: 'Address cannot exceed 200 characters' });
    }
    sanitized.address = trimmed;
  }

  // Validate Allergies array
  if (allergies !== undefined) {
    let arr = allergies;
    if (typeof arr === 'string') {
      arr = arr.split(',').map(s => s.trim()).filter(Boolean);
    }
    if (!Array.isArray(arr)) {
      return res.status(400).json({ success: false, message: 'Allergies must be a list or comma-separated string' });
    }
    if (arr.length > 30) {
      return res.status(400).json({ success: false, message: 'Allergies list cannot exceed 30 items' });
    }
    const sanitizedArr = [];
    for (const item of arr) {
      if (typeof item !== 'string' || item.trim().length > 60) {
        return res.status(400).json({ success: false, message: 'Each allergy item must be text under 60 characters' });
      }
      if (item.trim()) sanitizedArr.push(item.trim());
    }
    sanitized.allergies = sanitizedArr;
  }

  // Validate Chronic Conditions array
  if (chronicConditions !== undefined) {
    let arr = chronicConditions;
    if (typeof arr === 'string') {
      arr = arr.split(',').map(s => s.trim()).filter(Boolean);
    }
    if (!Array.isArray(arr)) {
      return res.status(400).json({ success: false, message: 'Chronic conditions must be a list or comma-separated string' });
    }
    if (arr.length > 30) {
      return res.status(400).json({ success: false, message: 'Chronic conditions list cannot exceed 30 items' });
    }
    const sanitizedArr = [];
    for (const item of arr) {
      if (typeof item !== 'string' || item.trim().length > 60) {
        return res.status(400).json({ success: false, message: 'Each chronic condition item must be text under 60 characters' });
      }
      if (item.trim()) sanitizedArr.push(item.trim());
    }
    sanitized.chronicConditions = sanitizedArr;
  }

  req.sanitizedProfile = sanitized;
  next();
};

module.exports = {
  validateRegistration,
  validateLogin,
  validateProfileUpdate
};
