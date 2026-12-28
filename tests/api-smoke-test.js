/*
 * AKC PAL BUS TRACKER - Automated API Security & Functional Test Suite
 * Run: node tests/api-smoke-test.js (expects server running on http://localhost:3000)
 */
const BASE = process.env.TEST_BASE_URL || 'http://localhost:3000';

async function req(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
  console.log(`PASS: ${msg}`);
}

async function run() {
  // 1. Health check
  const health = await req('GET', '/api/health');
  assert(health.status === 200, 'GET /api/health returns 200');

  // 2. Unauthenticated access to protected student track endpoint must fail
  const unauthTrack = await req('GET', '/api/student/track');
  assert(unauthTrack.status === 401, 'Unauthenticated GET /api/student/track blocked with 401');

  // 3. Unauthenticated access to admin audit logs must fail
  const unauthAdmin = await req('GET', '/api/admin/audit-logs');
  assert(unauthAdmin.status === 401, 'Unauthenticated GET /api/admin/audit-logs blocked with 401');

  // 4. Student OTP login (DEMO Student 1: 9900000001)
  const stuOtpReq = await req('POST', '/api/student/otp/request', { mobile: '9900000001' });
  assert(stuOtpReq.status === 200 && stuOtpReq.data && stuOtpReq.data.devOtp, 'Student OTP requested (devOtp available in demoMode)');

  const stuOtpVer = await req('POST', '/api/student/otp/verify', { mobile: '9900000001', otp: stuOtpReq.data.devOtp });
  assert(stuOtpVer.status === 200 && stuOtpVer.data.token, 'Student OTP verified and session token issued');
  const stuToken = stuOtpVer.data.token;
  const assignedBusId = stuOtpVer.data.student.assignedBusId;

  // 5. Student can track their assigned bus
  const ownTrack = await req('GET', `/api/student/track?busId=${encodeURIComponent(assignedBusId)}`, null, stuToken);
  assert(ownTrack.status === 200 && ownTrack.data.bus.id === assignedBusId, 'Student can track assigned bus');

  // 6. Student attempting to track another bus MUST be blocked (403)
  const otherTrack = await req('GET', '/api/student/track?busId=NON-ASSIGNED-BUS', null, stuToken);
  assert(otherTrack.status === 403, 'Student blocked (403) from tracking a different bus');

  // 7. Student attempting to call admin API MUST be blocked (403)
  const stuAdmin = await req('GET', '/api/admin/students', null, stuToken);
  assert(stuAdmin.status === 403, 'Student blocked (403) from calling admin API');

  // 8. Driver OTP login (DEMO Driver 1: 9800000001)
  const drvOtpReq = await req('POST', '/api/driver/otp/request', { mobile: '9800000001' });
  assert(drvOtpReq.status === 200 && drvOtpReq.data && drvOtpReq.data.devOtp, 'Driver OTP requested');

  const drvOtpVer = await req('POST', '/api/driver/otp/verify', { mobile: '9800000001', otp: drvOtpReq.data.devOtp });
  assert(drvOtpVer.status === 200 && drvOtpVer.data.token, 'Driver OTP verified and session token issued');
  const drvToken = drvOtpVer.data.token;

  // 9. Driver starts journey on assigned bus
  const startJ = await req('POST', '/api/driver/journey/start', { busId: assignedBusId }, drvToken);
  assert(startJ.status === 200 && startJ.data.journey && startJ.data.journey.id, 'Driver started journey and reset delay');

  // 10. Delay reporting fix: setting delayed + 15m persists and returns gpsHealth
  const delayRes = await req('POST', '/api/driver/status', { busId: assignedBusId, status: 'delayed', delayMin: 15, note: 'Traffic test' }, drvToken);
  assert(delayRes.status === 200 && delayRes.data.status === 'delayed' && delayRes.data.delayMin === 15, 'Delay report saved (status=delayed, delayMin=15)');
  assert(delayRes.data.gpsHealth && delayRes.data.gpsHealth.state, 'GPS health returned on status update');

  // 11. Invalid delay value rejected (400)
  const badDelay = await req('POST', '/api/driver/status', { busId: assignedBusId, delayMin: 999 }, drvToken);
  assert(badDelay.status === 400, 'Invalid delayMin (999) rejected with 400');

  // 12. Driver resets status to on_route -> delayMin auto-resets to 0
  const clearDelay = await req('POST', '/api/driver/status', { busId: assignedBusId, status: 'on_route' }, drvToken);
  assert(clearDelay.status === 200 && clearDelay.data.status === 'on_route' && clearDelay.data.delayMin === 0, 'Setting status to on_route resets delayMin to 0');

  // 13. Driver stops journey
  const stopJ = await req('POST', '/api/driver/journey/stop', { busId: assignedBusId }, drvToken);
  assert(stopJ.status === 200, 'Driver stopped journey cleanly');

  console.log('\nALL 13 SECURITY & FUNCTIONAL TESTS PASSED.');
}

run().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
