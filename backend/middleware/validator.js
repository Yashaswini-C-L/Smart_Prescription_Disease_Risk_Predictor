/**
 * Server-Side Input Validation & Sanitization Middleware
 * Enforces strict typing, field allowlists, length bounds, and formats.
 */

const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const ALLOWED_RELATIONSHIPS = ['self', 'spouse', 'son', 'daughter', 'parent', 'sibling', 'other'];
const ALLOWED_GENDERS = ['male', 'female', 'other'];
const ALLOWED_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];
const ALLOWED_PATIENT_FIELDS = new Set([
  'name',
  'relationship',
  'dateOfBirth',
  'age',
  'gender',
  'bloodGroup',
  'contactNumber',
  'address',
  'allergies',
  'chronicConditions'
]);

const isPlainObject = (val) => Boolean(val && typeof val === 'object' && !Array.isArray(val));

const parseHealthStringList = (value, { pluralLabel, singularLabel }) => {
  let arr = value;
  if (typeof arr === 'string') {
    arr = arr.split(',').map((s) => s.trim()).filter(Boolean);
  }
  if (!Array.isArray(arr)) {
    return { errorMessage: `${pluralLabel} must be a list or comma-separated string` };
  }
  if (arr.length > 30) {
    return { errorMessage: `${pluralLabel} list cannot exceed 30 items` };
  }
  const sanitizedArr = [];
  for (const item of arr) {
    if (typeof item !== 'string' || item.trim().length > 60) {
      return { errorMessage: `Each ${singularLabel} item must be text under 60 characters` };
    }
    if (item.trim()) sanitizedArr.push(item.trim());
  }
  return { value: sanitizedArr };
};

const validateCommonPatientFields = (body, { requireName = false } = {}) => {
  const {
    name,
    age,
    gender,
    bloodGroup,
    contactNumber,
    address,
    allergies,
    chronicConditions
  } = body;

  const sanitized = {};

  if (requireName && name === undefined) {
    return { errorMessage: 'Patient name is required' };
  }

  if (name !== undefined) {
    if (typeof name !== 'string') {
      return { errorMessage: 'Name must be a string' };
    }
    const trimmed = name.trim();
    if (trimmed.length < 2 || trimmed.length > 70) {
      return { errorMessage: 'Name must be between 2 and 70 characters' };
    }
    sanitized.name = trimmed;
  }

  if (age !== undefined && age !== null && age !== '') {
    if (typeof age !== 'number' && (typeof age !== 'string' || age.trim() === '')) {
      return { errorMessage: 'Age must be an integer between 0 and 125' };
    }
    const numAge = Number(age);
    if (!Number.isInteger(numAge) || numAge < 0 || numAge > 125) {
      return { errorMessage: 'Age must be an integer between 0 and 125' };
    }
    sanitized.age = numAge;
  }

  if (gender !== undefined && gender !== '') {
    if (typeof gender !== 'string' || !ALLOWED_GENDERS.includes(gender.toLowerCase())) {
      return { errorMessage: `Gender must be one of: ${ALLOWED_GENDERS.join(', ')}` };
    }
    sanitized.gender = gender.toLowerCase();
  }

  if (bloodGroup !== undefined && bloodGroup !== '') {
    if (typeof bloodGroup !== 'string' || !ALLOWED_BLOOD_GROUPS.includes(bloodGroup.toUpperCase())) {
      return { errorMessage: `Blood group must be one of: ${ALLOWED_BLOOD_GROUPS.join(', ')}` };
    }
    sanitized.bloodGroup = bloodGroup.toUpperCase();
  }

  if (contactNumber !== undefined) {
    if (typeof contactNumber !== 'string') {
      return { errorMessage: 'Contact number must be a string' };
    }
    const trimmed = contactNumber.trim();
    if (trimmed.length > 25) {
      return { errorMessage: 'Contact number cannot exceed 25 characters' };
    }
    sanitized.contactNumber = trimmed;
  }

  if (address !== undefined) {
    if (typeof address !== 'string') {
      return { errorMessage: 'Address must be a string' };
    }
    const trimmed = address.trim();
    if (trimmed.length > 200) {
      return { errorMessage: 'Address cannot exceed 200 characters' };
    }
    sanitized.address = trimmed;
  }

  if (allergies !== undefined) {
    const parsedAllergies = parseHealthStringList(allergies, {
      pluralLabel: 'Allergies',
      singularLabel: 'allergy'
    });
    if (parsedAllergies.errorMessage) {
      return { errorMessage: parsedAllergies.errorMessage };
    }
    sanitized.allergies = parsedAllergies.value;
  }

  if (chronicConditions !== undefined) {
    const parsedConditions = parseHealthStringList(chronicConditions, {
      pluralLabel: 'Chronic conditions',
      singularLabel: 'chronic condition'
    });
    if (parsedConditions.errorMessage) {
      return { errorMessage: parsedConditions.errorMessage };
    }
    sanitized.chronicConditions = parsedConditions.value;
  }

  return { sanitized };
};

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

  // Protect against forbidden field modifications
  const forbiddenFields = ['_id', 'id', 'role', 'password', 'email', 'createdAt', 'updatedAt', '__v'];
  for (const field of forbiddenFields) {
    if (req.body[field] !== undefined) {
      delete req.body[field]; // Strip unauthorized fields
    }
  }

  const { errorMessage, sanitized } = validateCommonPatientFields(req.body);
  if (errorMessage) {
    return res.status(400).json({
      success: false,
      message: errorMessage
    });
  }

  req.sanitizedProfile = sanitized;
  next();
};

const validatePatientPayload = (req, res, next, { isCreate = false } = {}) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (key === 'accountOwnerId') {
      return res.status(400).json({
        success: false,
        message: 'accountOwnerId cannot be supplied in the request body'
      });
    }
    if (!ALLOWED_PATIENT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { errorMessage, sanitized } = validateCommonPatientFields(req.body, {
    requireName: isCreate
  });
  if (errorMessage) {
    return res.status(400).json({
      success: false,
      message: errorMessage
    });
  }

  const { relationship, dateOfBirth } = req.body;

  if (relationship !== undefined) {
    if (
      typeof relationship !== 'string' ||
      !ALLOWED_RELATIONSHIPS.includes(relationship.trim().toLowerCase())
    ) {
      return res.status(400).json({
        success: false,
        message: `Relationship must be one of: ${ALLOWED_RELATIONSHIPS.join(', ')}`
      });
    }
    sanitized.relationship = relationship.trim().toLowerCase();
  }

  if (dateOfBirth !== undefined) {
    if (dateOfBirth === null || dateOfBirth === '') {
      if (!isCreate) {
        sanitized.dateOfBirth = null;
      }
    } else if (typeof dateOfBirth !== 'string' && !(dateOfBirth instanceof Date)) {
      return res.status(400).json({
        success: false,
        message: 'Date of birth must be a valid date string'
      });
    } else {
      const dateInput = typeof dateOfBirth === 'string' ? dateOfBirth.trim() : dateOfBirth;
      const parsedDate = new Date(dateInput);
      const now = new Date();
      const oldestAllowed = new Date(now);
      oldestAllowed.setFullYear(oldestAllowed.getFullYear() - 125);

      if (Number.isNaN(parsedDate.getTime()) || parsedDate > now || parsedDate < oldestAllowed) {
        return res.status(400).json({
          success: false,
          message: 'Date of birth must be a valid past date within the last 125 years'
        });
      }
      sanitized.dateOfBirth = parsedDate;
    }
  }

  if (!isCreate && Object.keys(sanitized).length === 0) {
    return res.status(400).json({
      success: false,
      message: 'Please provide at least one valid field to update'
    });
  }

  req.sanitizedPatient = sanitized;
  next();
};

const validateCreatePatient = (req, res, next) =>
  validatePatientPayload(req, res, next, { isCreate: true });

const validateUpdatePatient = (req, res, next) =>
  validatePatientPayload(req, res, next, { isCreate: false });

const validateObjectIdParam = (paramName = 'id') => (req, res, next) => {
  const idValue = req.params?.[paramName];
  if (typeof idValue !== 'string' || !OBJECT_ID_HEX_REGEX.test(idValue)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid patient profile ID'
    });
  }
  next();
};

const validatePatientIdParam = validateObjectIdParam('id');

const ALLOWED_DELETE_ACCOUNT_FIELDS = new Set(['currentPassword', 'confirmation']);

/**
 * Validates permanent account deletion payload.
 * Requires exact case-sensitive DELETE confirmation and current password within bcrypt limits,
 * rejecting any unexpected fields.
 */
const validateDeleteAccount = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (!ALLOWED_DELETE_ACCOUNT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { currentPassword, confirmation } = req.body;

  if (typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({
      success: false,
      message: 'Current password is required to delete your account'
    });
  }

  if (Buffer.byteLength(currentPassword, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  if (typeof confirmation !== 'string' || confirmation !== 'DELETE') {
    return res.status(400).json({
      success: false,
      message: 'Please type DELETE in uppercase to confirm permanent account deletion'
    });
  }

  req.sanitizedDeleteAccount = {
    currentPassword,
    confirmation
  };
  next();
};

const ALLOWED_ARCHIVE_ACCOUNT_FIELDS = new Set(['currentPassword']);

/**
 * Validates archive-account payload: requires only currentPassword (<= 72 UTF-8 bytes)
 */
const validateArchiveAccount = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (!ALLOWED_ARCHIVE_ACCOUNT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
  }

  const { currentPassword } = req.body;

  if (typeof currentPassword !== 'string' || !currentPassword) {
    return res.status(400).json({
      success: false,
      message: 'Current password is required to archive your account'
    });
  }

  if (Buffer.byteLength(currentPassword, 'utf8') > 72) {
    return res.status(400).json({
      success: false,
      message: 'Password cannot exceed 72 bytes in UTF-8 encoding'
    });
  }

  req.sanitizedArchiveAccount = {
    currentPassword
  };
  next();
};

const ALLOWED_REACTIVATE_ACCOUNT_FIELDS = new Set(['email', 'password']);

/**
 * Validates account self-reactivation payload: email + password only
 */
const validateReactivateAccount = (req, res, next) => {
  if (!isPlainObject(req.body)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid request body format.'
    });
  }

  for (const key of Object.keys(req.body)) {
    if (!ALLOWED_REACTIVATE_ACCOUNT_FIELDS.has(key)) {
      return res.status(400).json({
        success: false,
        message: `Invalid field in request payload: ${key}`
      });
    }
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

  const normalizedEmail = trimmedEmail.toLowerCase();
  req.body.email = normalizedEmail;
  req.sanitizedReactivateAccount = {
    email: normalizedEmail,
    password
  };
  next();
};

module.exports = {
  validateRegistration,
  validateLogin,
  validateProfileUpdate,
  validateCreatePatient,
  validateUpdatePatient,
  validateObjectIdParam,
  validatePatientIdParam,
  validateDeleteAccount,
  validateArchiveAccount,
  validateReactivateAccount
};
