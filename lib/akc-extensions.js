const crypto = require('crypto');

const DEFAULT_SETTINGS = {
  collegeName: 'AKC PAL BUS TRACKER',
  gpsWeakSec: 20,
  gpsLostSec: 60,
  otpExpirySec: 300,
  otpMaxAttempts: 5,
  otpResendLimitSec: 30,
  sessionExpiryHours: 12,
  demoMode: process.env.NODE_ENV !== 'production',
  stopGeofenceKm: 0.35
};

function normalizeMobile(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 10) return digits;
  return '';
}

function hashOtp(code, salt) {
  const useSalt = salt || crypto.randomBytes(12).toString('hex');
  const digest = crypto.createHash('sha256').update(`${useSalt}:${code}`).digest('hex');
  return `${useSalt}:${digest}`;
}

function verifyOtpHash(code, stored) {
  if (!code || !stored || !stored.includes(':')) return false;
  const [salt, keyHex] = stored.split(':');
  const digest = crypto.createHash('sha256').update(`${salt}:${String(code).trim()}`).digest('hex');
  const a = Buffer.from(digest, 'hex');
  const b = Buffer.from(keyHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Safely migrates store.json to include all AKC PAL BUS TRACKER tables
 * and clearly labelled DEMO records for development/testing only.
 */
function ensureSchema(store) {
  let changed = false;

  if (!store.settings || typeof store.settings !== 'object') {
    store.settings = { ...DEFAULT_SETTINGS };
    changed = true;
  } else {
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      if (store.settings[k] === undefined) {
        store.settings[k] = v;
        changed = true;
      }
    }
  }

  const arrays = [
    'students',
    'otpRecords',
    'driverSessions',
    'journeys',
    'delayReports',
    'trackingExpiry',
    'auditLogs',
    'locationHistory'
  ];
  for (const key of arrays) {
    if (!Array.isArray(store[key])) {
      store[key] = [];
      changed = true;
    }
  }

  // Ensure existing drivers have a DEMO mobile number and active flag
  if (Array.isArray(store.drivers)) {
    store.drivers.forEach((d, idx) => {
      if (!d.mobile) {
        d.mobile = `98000000${String(idx + 1).padStart(2, '0')}`; // DEMO only
        d.isDemo = true;
        changed = true;
      }
      if (typeof d.active !== 'boolean') {
        d.active = true;
        changed = true;
      }
    });
  }

  // Seed clearly labelled DEMO students if none exist
  if (store.students.length === 0 && Array.isArray(store.buses) && store.buses.length > 0) {
    const firstBus = store.buses[0];
    const secondBus = store.buses[1] || store.buses[0];
    const r1 = (store.routes || []).find((r) => r.id === firstBus.routeId);
    const r2 = (store.routes || []).find((r) => r.id === secondBus.routeId);
    const stop1 = (r1 && r1.stopIds && r1.stopIds[1]) || (store.stops[0] && store.stops[0].id) || '';
    const stop2 = (r2 && r2.stopIds && r2.stopIds[1]) || (store.stops[1] && store.stops[1].id) || '';
    const now = new Date().toISOString();

    store.students.push(
      {
        id: 'STU-DEMO-001',
        studentId: 'DEMO-2026-001',
        name: 'DEMO Student 1',
        mobile: '9900000001',
        assignedBusId: firstBus.id,
        assignedStopId: stop1,
        active: true,
        isDemo: true,
        createdAt: now,
        updatedAt: now
      },
      {
        id: 'STU-DEMO-002',
        studentId: 'DEMO-2026-002',
        name: 'DEMO Student 2',
        mobile: '9900000002',
        assignedBusId: secondBus.id,
        assignedStopId: stop2,
        active: true,
        isDemo: true,
        createdAt: now,
        updatedAt: now
      }
    );
    changed = true;
  }

  return changed;
}

/**
 * Append-only admin/system audit log entry.
 */
function logAudit(store, entry) {
  if (!Array.isArray(store.auditLogs)) store.auditLogs = [];
  const record = {
    id: `AUD-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    actor: entry.actor || 'system',
    actorRole: entry.actorRole || 'system',
    action: entry.action || 'unknown',
    entityType: entry.entityType || '',
    entityId: entry.entityId || '',
    prevValue: entry.prevValue ?? null,
    newValue: entry.newValue ?? null,
    timestamp: new Date().toISOString()
  };
  store.auditLogs.unshift(record);
  if (store.auditLogs.length > 500) store.auditLogs.length = 500;
  return record;
}

/**
 * GPS health classification using configurable heartbeat thresholds.
 */
function computeGpsHealth(lastUpdatedIso, settings = DEFAULT_SETTINGS) {
  if (!lastUpdatedIso) {
    return { state: 'connection_lost', ageSec: null, label: 'Connection Lost' };
  }
  const ageSec = Math.max(0, Math.floor((Date.now() - new Date(lastUpdatedIso).getTime()) / 1000));
  const weak = Number(settings.gpsWeakSec) || 20;
  const lost = Number(settings.gpsLostSec) || 60;

  if (ageSec >= lost) {
    return { state: 'connection_lost', ageSec, label: 'Connection Lost' };
  }
  if (ageSec >= weak) {
    return { state: 'weak_signal', ageSec, label: 'Weak Signal' };
  }
  return { state: 'connected', ageSec, label: 'Connected' };
}

/**
 * Creates a single-use OTP record with expiry, resend limit, and attempt cap.
 * Returns { ok, record, devOtp } or { ok: false, status, error }.
 */
function createOtpRecord(store, mobile, role) {
  const now = Date.now();
  const settings = store.settings || DEFAULT_SETTINGS;
  const cooldownMs = (Number(settings.otpResendLimitSec) || 30) * 1000;
  const expiryMs = (Number(settings.otpExpirySec) || 300) * 1000;
  const maxAttempts = Number(settings.otpMaxAttempts) || 5;

  const recent = store.otpRecords.find(
    (r) => r.mobile === mobile && r.role === role && !r.used && now - new Date(r.sentAt).getTime() < cooldownMs
  );
  if (recent) {
    const waitSec = Math.ceil((cooldownMs - (now - new Date(recent.sentAt).getTime())) / 1000);
    return { ok: false, status: 429, error: `Please wait ${waitSec}s before requesting another OTP.` };
  }

  // Invalidate older unused OTPs for same mobile + role
  for (const r of store.otpRecords) {
    if (r.mobile === mobile && r.role === role && !r.used) r.used = true;
  }

  const code = String(crypto.randomInt(100000, 1000000));
  const record = {
    id: `OTP-${now}-${crypto.randomInt(100, 999)}`,
    mobile,
    role,
    codeHash: hashOtp(code),
    expiresAt: new Date(now + expiryMs).toISOString(),
    attempts: 0,
    maxAttempts,
    sentAt: new Date(now).toISOString(),
    used: false
  };
  store.otpRecords.unshift(record);
  if (store.otpRecords.length > 300) store.otpRecords.length = 300;

  return {
    ok: true,
    record,
    devOtp: settings.demoMode ? code : undefined
  };
}

/**
 * Verifies an OTP record strictly enforcing expiry, max attempts, and single use.
 */
function verifyOtpRecord(store, mobile, role, code) {
  const now = Date.now();
  const rec = store.otpRecords.find((r) => r.mobile === mobile && r.role === role && !r.used);
  if (!rec) {
    return { ok: false, status: 400, error: 'No active OTP found. Please request a new OTP.' };
  }
  if (now > new Date(rec.expiresAt).getTime()) {
    rec.used = true;
    return { ok: false, status: 400, error: 'OTP has expired. Please request a new OTP.' };
  }
  if (rec.attempts >= rec.maxAttempts) {
    rec.used = true;
    return { ok: false, status: 429, error: 'Maximum OTP attempts exceeded. Please request a new OTP.' };
  }
  rec.attempts += 1;
  if (!verifyOtpHash(code, rec.codeHash)) {
    const remaining = Math.max(0, rec.maxAttempts - rec.attempts);
    return { ok: false, status: 401, error: `Invalid OTP. ${remaining} attempt(s) remaining.` };
  }
  rec.used = true;
  return { ok: true, record: rec };
}

function getActiveJourneyForBus(store, busId) {
  return (store.journeys || []).find((j) => j.busId === busId && !j.endedAt) || null;
}

function isStudentTrackingExpired(store, student, journeyId) {
  if (!student || !journeyId) return false;
  return (store.trackingExpiry || []).some(
    (e) => e.studentId === student.id && e.journeyId === journeyId && e.expired
  );
}

module.exports = {
  DEFAULT_SETTINGS,
  normalizeMobile,
  ensureSchema,
  logAudit,
  computeGpsHealth,
  createOtpRecord,
  verifyOtpRecord,
  getActiveJourneyForBus,
  isStudentTrackingExpired
};
