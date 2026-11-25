const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const validator = require('validator');
const QRCode = require('qrcode');
const User = require('../../../database/models/User');
const Document = require('../../../database/models/Document');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/apiResponse');
const { sendEmergencyLinkEmail } = require('../services/emailService');
const { dispatchNotification } = require('../services/notificationService');
const {
  fetchPdfBufferFromCloudinary,
  uploadQrPngToCloudinary,
  deleteImageFromCloudinary,
} = require('../services/storageService');

const ALLOWED_BLOOD_GROUPS = ['', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

function getEmergencySecret() {
  return process.env.JWT_SECRET || 'doccare-emergency-fallback-secret';
}

function hashShareToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

function hashEmergencyPin(userId, pin) {
  return crypto
    .createHmac('sha256', getEmergencySecret())
    .update(`emergency-pin:${String(userId)}:${String(pin).trim()}`)
    .digest('hex');
}

function verifyEmergencyPinHash(userId, candidatePin, storedHash) {
  if (!storedHash || !candidatePin) return false;
  const candidateHash = hashEmergencyPin(userId, candidatePin);
  const a = Buffer.from(storedHash, 'hex');
  const b = Buffer.from(candidateHash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function resolvePublicOrigin(req) {
  const originHeader = req.headers.origin;
  if (originHeader && /^https?:\/\/[^/\s]+$/i.test(originHeader)) {
    return originHeader.replace(/\/$/, '');
  }
  const host = req.get('host');
  if (host) {
    const proto = req.headers['x-forwarded-proto']
      ? String(req.headers['x-forwarded-proto']).split(',')[0].trim()
      : req.protocol || 'http';
    return `${proto}://${host}`;
  }
  return (process.env.FRONTEND_URL || 'http://localhost:5000').split(',')[0].trim().replace(/\/$/, '');
}

function computeExpiryDate(expiryOption) {
  const now = Date.now();
  switch (String(expiryOption || 'never')) {
    case '1h':
      return new Date(now + 60 * 60 * 1000);
    case '24h':
      return new Date(now + 24 * 60 * 60 * 1000);
    case '7d':
      return new Date(now + 7 * 24 * 60 * 60 * 1000);
    case 'never':
    default:
      return null; // Active Until Revoked
  }
}

async function findActiveEmergencyOwnerByToken(rawToken) {
  if (!rawToken || typeof rawToken !== 'string' || rawToken.trim().length < 16) {
    throw new AppError('Invalid or missing emergency access link.', 404, 'EMERGENCY_LINK_INVALID');
  }

  const tokenHash = hashShareToken(rawToken.trim());
  const user = await User.findOne({
    'emergencyVault.shareTokenHash': tokenHash,
    'emergencyVault.shareTokenActive': true,
  }).select('+emergencyVault.pinHash +emergencyVault.shareTokenHash');

  if (!user) {
    throw new AppError(
      'This emergency vault link is invalid or has been revoked by the owner.',
      404,
      'EMERGENCY_LINK_REVOKED'
    );
  }

  if (user.emergencyVault?.shareExpiresAt && new Date(user.emergencyVault.shareExpiresAt) <= new Date()) {
    throw new AppError(
      'This emergency vault link has expired. Please ask the owner for a new link.',
      410,
      'EMERGENCY_LINK_EXPIRED'
    );
  }

  return { user, tokenHash };
}

/**
 * GET /api/emergency
 * Owner view: returns medical info, active link status, pinned emergency documents, and all user documents.
 */
async function getEmergencyVault(req, res, next) {
  try {
    const [emergencyDocuments, allDocuments] = await Promise.all([
      Document.find({ userId: req.user._id, isEmergency: true }).sort({ createdAt: -1 }),
      Document.find({ userId: req.user._id })
        .select('documentName category fileName fileSize status expiryDate issueDate isEmergency createdAt')
        .sort({ createdAt: -1 }),
    ]);

    const safeUser = req.user.toSafeObject();
    const ev = safeUser.emergencyVault || {};
    const isExpired = Boolean(ev.shareExpiresAt && new Date(ev.shareExpiresAt) <= new Date());

    return sendSuccess(res, {
      message: 'Emergency Vault loaded successfully.',
      data: {
        emergencyVault: {
          ...ev,
          shareTokenActive: Boolean(ev.shareTokenActive && !isExpired),
          isExpired,
        },
        emergencyDocuments,
        allDocuments,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PUT /api/emergency/medical-info
 * Owner saves/updates Blood Group, Allergies, Medical Conditions & Emergency Contact details.
 */
async function updateMedicalInfo(req, res, next) {
  try {
    const bloodGroup = String(req.body.bloodGroup || '').trim().toUpperCase();
    if (!ALLOWED_BLOOD_GROUPS.includes(bloodGroup)) {
      throw new AppError('Please choose a valid blood group (A+, A-, B+, B-, AB+, AB-, O+, O-).', 400, 'VALIDATION_ERROR');
    }

    const allergies = String(req.body.allergies || '').trim().slice(0, 500);
    const medicalNotes = String(req.body.medicalNotes || '').trim().slice(0, 1000);
    const trustedContactName = String(req.body.trustedContactName || '').trim().slice(0, 100);
    const trustedContactRelation = String(req.body.trustedContactRelation || '').trim().slice(0, 60);
    const trustedContactPhone = String(req.body.trustedContactPhone || '').trim().slice(0, 30);

    const user = await User.findById(req.user._id);
    user.emergencyVault = user.emergencyVault || {};
    user.emergencyVault.bloodGroup = bloodGroup;
    user.emergencyVault.allergies = allergies;
    user.emergencyVault.medicalNotes = medicalNotes;
    if (req.body.trustedContactName !== undefined) user.emergencyVault.trustedContactName = trustedContactName;
    if (req.body.trustedContactRelation !== undefined) user.emergencyVault.trustedContactRelation = trustedContactRelation;
    if (req.body.trustedContactPhone !== undefined) user.emergencyVault.trustedContactPhone = trustedContactPhone;

    await user.save();

    return sendSuccess(res, {
      message: 'Emergency medical card updated successfully.',
      data: { emergencyVault: user.toSafeObject().emergencyVault },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * PATCH /api/emergency/documents/:id/toggle
 * Pins or unpins a document in the user's Emergency Vault (document stays in normal Documents list too!).
 */
async function toggleDocumentEmergency(req, res, next) {
  try {
    const doc = await Document.findOne({ _id: req.params.id, userId: req.user._id });
    if (!doc) {
      throw new AppError('Document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    const nextValue =
      req.body && req.body.isEmergency !== undefined
        ? req.body.isEmergency === true || String(req.body.isEmergency).toLowerCase() === 'true'
        : !doc.isEmergency;

    doc.isEmergency = nextValue;
    await doc.save();

    return sendSuccess(res, {
      message: nextValue
        ? `"${doc.documentName}" added to your Emergency Vault.`
        : `"${doc.documentName}" removed from your Emergency Vault.`,
      data: { document: doc },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/emergency/setup-access (also handles Resetting a Leaked PIN!)
 * Sets (or resets) a secret 4-6 digit Family PIN + Trusted Member Email, generates a fresh secure token
 * (invalidating any old link), and emails ONLY the secret link — NEVER the PIN!
 */
async function setupOrResetEmergencyAccess(req, res, next) {
  try {
    const pin = String(req.body.pin || '').trim();
    const trustedEmail = String(req.body.trustedEmail || '').trim().toLowerCase();
    const trustedName = String(req.body.trustedName || '').trim().slice(0, 100);
    const trustedRelation = String(req.body.trustedRelation || '').trim().slice(0, 60);
    const trustedPhone = String(req.body.trustedPhone || '').trim().slice(0, 30);
    const expiryOption = String(req.body.expiryOption || 'never').trim();

    if (!/^\d{4,6}$/.test(pin)) {
      throw new AppError('Family Access PIN must be 4 to 6 numeric digits (e.g. 2026).', 400, 'VALIDATION_ERROR');
    }

    if (!trustedEmail || !validator.isEmail(trustedEmail)) {
      throw new AppError('Please enter a valid email address for your trusted family member.', 400, 'VALIDATION_ERROR');
    }

    const user = await User.findById(req.user._id).select(
      '+emergencyVault.pinHash +emergencyVault.shareTokenHash +emergencyVault.qrPublicId'
    );
    const wasAlreadyActive = Boolean(user.emergencyVault?.shareTokenActive);
    const previousQrPublicId = user.emergencyVault?.qrPublicId || null;

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashShareToken(rawToken);
    const pinHash = hashEmergencyPin(user._id, pin);
    const shareExpiresAt = computeExpiryDate(expiryOption);
    const now = new Date();

    const origin = resolvePublicOrigin(req);
    const shareUrl = `${origin}/pages/emergency-view.html?token=${encodeURIComponent(rawToken)}`;

    // Generate a crisp PNG QR code encoding the exact Emergency Vault link for the email
    let qrImageUrl = `${origin}/api/emergency/shared/${encodeURIComponent(rawToken)}/qr.png`;
    let uploadedQrPublicId = null;
    try {
      const qrPngBuffer = await QRCode.toBuffer(shareUrl, {
        type: 'png',
        width: 260,
        margin: 2,
        errorCorrectionLevel: 'M',
        color: { dark: '#0F172A', light: '#FFFFFF' },
      });
      const uploadedQr = await uploadQrPngToCloudinary(qrPngBuffer, {
        userId: user._id,
        tokenSuffix: tokenHash.slice(0, 12),
      });
      if (uploadedQr?.url) {
        qrImageUrl = uploadedQr.url;
        uploadedQrPublicId = uploadedQr.publicId;
      }
    } catch (qrErr) {
      if (process.env.NODE_ENV !== 'test') {
        console.warn('Emergency QR generation warning:', qrErr.message);
      }
    }

    if (previousQrPublicId && previousQrPublicId !== uploadedQrPublicId) {
      await deleteImageFromCloudinary(previousQrPublicId);
    }

    user.emergencyVault = user.emergencyVault || {};
    user.emergencyVault.trustedContactEmail = trustedEmail;
    if (trustedName) user.emergencyVault.trustedContactName = trustedName;
    if (trustedRelation) user.emergencyVault.trustedContactRelation = trustedRelation;
    if (trustedPhone) user.emergencyVault.trustedContactPhone = trustedPhone;
    user.emergencyVault.pinHash = pinHash;
    user.emergencyVault.shareTokenHash = tokenHash;
    user.emergencyVault.shareTokenActive = true;
    user.emergencyVault.shareExpiresAt = shareExpiresAt;
    user.emergencyVault.shareCreatedAt = now;
    user.emergencyVault.pinUpdatedAt = now;
    user.emergencyVault.qrPublicId = uploadedQrPublicId;

    await user.save();

    // Email ONLY the secure link + scannable QR code (NEVER the PIN!)
    const emailDelivery = await sendEmergencyLinkEmail({
      to: trustedEmail,
      trustedName: user.emergencyVault.trustedContactName || trustedName || 'Trusted Contact',
      ownerName: user.username,
      shareUrl,
      qrImageUrl,
      isReset: wasAlreadyActive,
      expiresAt: shareExpiresAt,
    });

    await dispatchNotification({
      user,
      title: wasAlreadyActive ? 'Emergency PIN Reset & New Link + QR Sent' : 'Emergency Vault Link & QR Shared',
      message: wasAlreadyActive
        ? `Your previous Emergency Vault link and PIN were invalidated. A new link & QR code (without PIN) were sent to ${trustedEmail}.`
        : `An Emergency Vault access link & QR code (without PIN) were sent to ${trustedEmail}. Share your secret PIN with them directly.`,
      notificationType: 'security',
      channel: 'inApp',
    });

    const message = emailDelivery.delivered
      ? wasAlreadyActive
        ? `PIN reset! Old link deactivated and a new Emergency Vault link + QR code (without PIN) were emailed to ${trustedEmail}.`
        : `Emergency Vault active! Secure link + QR code (without PIN) were emailed to ${trustedEmail}. Share the PIN with them directly.`
      : wasAlreadyActive
        ? `PIN reset and new link + QR generated (old link deactivated). Email delivery is not configured, so copy the link below manually.`
        : `Emergency Vault link + QR generated. Email delivery is not configured, so copy the link below manually.`;

    return sendSuccess(res, {
      message,
      data: {
        shareUrl,
        qrImageUrl,
        trustedEmail,
        shareExpiresAt,
        isReset: wasAlreadyActive,
        emailDelivery,
        emergencyVault: user.toSafeObject().emergencyVault,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * DELETE /api/emergency/revoke
 * Immediately revokes the active Emergency Vault share link and clears token/PIN hashes.
 */
async function revokeEmergencyAccess(req, res, next) {
  try {
    const user = await User.findById(req.user._id).select(
      '+emergencyVault.pinHash +emergencyVault.shareTokenHash +emergencyVault.qrPublicId'
    );
    const oldQrPublicId = user.emergencyVault?.qrPublicId || null;

    user.emergencyVault = user.emergencyVault || {};
    user.emergencyVault.shareTokenHash = null;
    user.emergencyVault.pinHash = null;
    user.emergencyVault.shareTokenActive = false;
    user.emergencyVault.shareExpiresAt = null;
    user.emergencyVault.qrPublicId = null;
    await user.save();

    if (oldQrPublicId) {
      await deleteImageFromCloudinary(oldQrPublicId);
    }

    await dispatchNotification({
      user,
      title: 'Emergency Vault Access Revoked',
      message: 'Your Emergency Vault share link has been revoked and can no longer be accessed.',
      notificationType: 'security',
      channel: 'inApp',
    });

    return sendSuccess(res, {
      message: 'Emergency Vault link revoked immediately. Any old links can no longer open your documents.',
      data: { emergencyVault: user.toSafeObject().emergencyVault },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/emergency/shared/:token/qr.png  (PUBLIC — Active token only)
 * Returns a crisp PNG QR code image encoding the Emergency Vault link (fallback & direct QR image endpoint).
 */
async function getSharedEmergencyQrPng(req, res, next) {
  try {
    await findActiveEmergencyOwnerByToken(req.params.token);
    const origin = resolvePublicOrigin(req);
    const shareUrl = `${origin}/pages/emergency-view.html?token=${encodeURIComponent(req.params.token.trim())}`;
    const pngBuffer = await QRCode.toBuffer(shareUrl, {
      type: 'png',
      width: 260,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0F172A', light: '#FFFFFF' },
    });

    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(pngBuffer);
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/emergency/shared/:token/status  (PUBLIC — No Login Needed)
 * Confirms the link is active without leaking any medical data or documents before PIN entry.
 */
async function getSharedEmergencyStatus(req, res, next) {
  try {
    const { user } = await findActiveEmergencyOwnerByToken(req.params.token);

    return sendSuccess(res, {
      message: 'Emergency vault link is active. Enter the secret Family PIN to unlock.',
      data: {
        valid: true,
        requiresPin: true,
        ownerName: user.username,
        trustedContactName: user.emergencyVault?.trustedContactName || '',
        shareExpiresAt: user.emergencyVault?.shareExpiresAt || null,
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * POST /api/emergency/shared/:token/unlock  (PUBLIC — No Login Needed)
 * Verifies the Family PIN and returns the live, always-up-to-date Medical ID Card + pinned Emergency PDFs ONLY.
 */
async function unlockSharedEmergencyVault(req, res, next) {
  try {
    const pin = String(req.body.pin || '').trim();
    if (!/^\d{4,6}$/.test(pin)) {
      throw new AppError('Please enter a valid 4 to 6 digit Family PIN.', 400, 'VALIDATION_ERROR');
    }

    const { user, tokenHash } = await findActiveEmergencyOwnerByToken(req.params.token);

    const pinValid = verifyEmergencyPinHash(user._id, pin, user.emergencyVault?.pinHash);
    if (!pinValid) {
      throw new AppError('Incorrect Family PIN. Please double-check with the vault owner.', 401, 'INVALID_EMERGENCY_PIN');
    }

    // Live query: always includes newly pinned emergency documents automatically!
    const emergencyDocs = await Document.find({
      userId: user._id,
      isEmergency: true,
    })
      .select('documentName category description issueDate expiryDate status fileName fileSize fileUrl publicId uploadDate')
      .sort({ createdAt: -1 });

    const viewToken = jwt.sign(
      {
        scope: 'emergency_view',
        ownerId: String(user._id),
        tokenHash,
      },
      getEmergencySecret(),
      { expiresIn: '2h' }
    );

    const ev = user.emergencyVault || {};

    return sendSuccess(res, {
      message: 'Emergency Vault unlocked successfully.',
      data: {
        ownerName: user.username,
        ownerPhone: user.phoneNumber,
        shareExpiresAt: ev.shareExpiresAt || null,
        viewToken,
        medicalInfo: {
          bloodGroup: ev.bloodGroup || '',
          allergies: ev.allergies || '',
          medicalNotes: ev.medicalNotes || '',
          trustedContactName: ev.trustedContactName || '',
          trustedContactRelation: ev.trustedContactRelation || '',
          trustedContactPhone: ev.trustedContactPhone || '',
        },
        documents: emergencyDocs.map((d) => ({
          _id: d._id,
          documentName: d.documentName,
          category: d.category,
          description: d.description,
          issueDate: d.issueDate,
          expiryDate: d.expiryDate,
          status: d.status,
          fileName: d.fileName,
          fileSize: d.fileSize,
          uploadDate: d.uploadDate,
        })),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * GET /api/emergency/shared/:token/documents/:docId/file  (PUBLIC with scoped viewToken)
 * Streams or downloads ONLY a document marked `isEmergency: true` for this active shared vault.
 */
async function getSharedEmergencyDocumentFile(req, res, next) {
  try {
    const viewToken = String(req.query.viewToken || '').trim();
    if (!viewToken) {
      throw new AppError('Please unlock the Emergency Vault with the Family PIN first.', 401, 'EMERGENCY_VIEW_AUTH_REQUIRED');
    }

    let decoded;
    try {
      decoded = jwt.verify(viewToken, getEmergencySecret());
    } catch {
      throw new AppError('Your emergency viewing session expired. Please re-enter the Family PIN.', 401, 'EMERGENCY_VIEW_EXPIRED');
    }

    if (decoded.scope !== 'emergency_view') {
      throw new AppError('Invalid emergency view token.', 401, 'INVALID_TOKEN');
    }

    const { user, tokenHash } = await findActiveEmergencyOwnerByToken(req.params.token);
    if (String(user._id) !== String(decoded.ownerId) || tokenHash !== decoded.tokenHash) {
      throw new AppError('Emergency link has been changed or revoked.', 401, 'EMERGENCY_LINK_REVOKED');
    }

    // Strictly enforce isEmergency: true — private non-emergency docs are NEVER accessible!
    const doc = await Document.findOne({
      _id: req.params.docId,
      userId: user._id,
      isEmergency: true,
    });
    if (!doc) {
      throw new AppError('Emergency document not found.', 404, 'DOCUMENT_NOT_FOUND');
    }

    const isDownload = req.query.download === '1' || req.query.download === 'true';
    const cleanedName = String(doc.fileName || `${doc.documentName || 'document'}.pdf`).replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeFileName = cleanedName.toLowerCase().endsWith('.pdf') ? cleanedName : `${cleanedName}.pdf`;

    // Stream exact PDF bytes via authenticated Cloudinary API so inline preview & download ALWAYS work cleanly
    if (doc.fileUrl && /^https?:\/\//i.test(doc.fileUrl)) {
      const { buffer } = await fetchPdfBufferFromCloudinary({
        fileUrl: doc.fileUrl,
        publicId: doc.publicId,
      });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isDownload ? 'attachment' : 'inline'}; filename="${safeFileName}"`
      );
      res.setHeader('Cache-Control', 'private, max-age=60');
      return res.send(buffer);
    }

    return sendSuccess(res, {
      message: 'Emergency document reference retrieved.',
      data: {
        documentId: doc._id,
        documentName: doc.documentName,
        fileName: doc.fileName,
        fileUrl: doc.fileUrl,
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getEmergencyVault,
  updateMedicalInfo,
  toggleDocumentEmergency,
  setupOrResetEmergencyAccess,
  revokeEmergencyAccess,
  getSharedEmergencyQrPng,
  getSharedEmergencyStatus,
  unlockSharedEmergencyVault,
  getSharedEmergencyDocumentFile,
};
