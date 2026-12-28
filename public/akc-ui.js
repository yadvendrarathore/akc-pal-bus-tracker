/* ============================================================
   AKC PAL BUS TRACKER — OTP, GPS Health & Delay UI Module
   ============================================================
   Wires Student OTP, Driver OTP + Journey/Delay controls, and
   GPS Health badges into public/index.html WITHOUT modifying
   or breaking the existing live map, SSE stream, or APIs.
   ============================================================ */

(function () {
  // Inject compact mobile-responsive styles (iPhone Safari safe)
  const style = document.createElement('style');
  style.textContent = `
    .akc-card {
      background: var(--surface, #0f172a);
      border: 1px solid var(--border, rgba(148, 163, 184, 0.22));
      border-radius: 14px;
      padding: 18px;
      margin-bottom: 16px;
      color: var(--text, #e2e8f0);
    }
    .akc-card h2 { margin: 0 0 6px; font-size: 1.18rem; color: #38bdf8; }
    .akc-card p { margin: 0 0 12px; font-size: 0.88rem; color: var(--muted, #94a3b8); }
    .akc-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
    .akc-field label { display: block; font-size: 0.8rem; font-weight: 600; margin-bottom: 5px; color: var(--text, #cbd5e1); }
    .akc-field input, .akc-field select {
      width: 100%; box-sizing: border-box; padding: 11px 12px;
      border-radius: 10px; border: 1px solid rgba(56, 189, 248, 0.28);
      background: rgba(15, 23, 42, 0.72); color: #f8fafc; font-size: 16px;
    }
    .akc-btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; }
    .akc-btn {
      padding: 10px 14px; border: none; border-radius: 10px; font-weight: 700;
      font-size: 0.9rem; cursor: pointer; background: #0284c7; color: #fff;
      touch-action: manipulation;
    }
    .akc-btn.teal { background: #0d9488; }
    .akc-btn.warn { background: #d97706; }
    .akc-btn.danger { background: #dc2626; }
    .akc-btn.ghost { background: rgba(148, 163, 184, 0.16); color: #e2e8f0; border: 1px solid rgba(148, 163, 184, 0.3); }
    .akc-msg {
      margin-top: 12px; padding: 10px 12px; border-radius: 10px;
      font-size: 0.88rem; background: rgba(2, 132, 199, 0.14);
      border: 1px solid rgba(56, 189, 248, 0.28); color: #e0f2fe;
    }
    .akc-msg.err { background: rgba(220, 38, 38, 0.15); border-color: rgba(248, 113, 113, 0.4); color: #fecaca; }
    .akc-msg.ok { background: rgba(13, 148, 136, 0.18); border-color: rgba(45, 212, 191, 0.4); color: #ccfbf1; }
    .akc-badge {
      display: inline-flex; align-items: center; gap: 5px;
      padding: 4px 10px; border-radius: 999px; font-size: 0.78rem; font-weight: 700;
    }
    .akc-badge.connected { background: rgba(16, 185, 129, 0.2); color: #6ee7b7; }
    .akc-badge.weak_signal { background: rgba(245, 158, 11, 0.2); color: #fcd34d; }
    .akc-badge.connection_lost { background: rgba(239, 68, 68, 0.2); color: #fca5a5; }
    .akc-stat-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
      gap: 10px; margin-top: 12px;
    }
    .akc-stat {
      background: rgba(15, 23, 42, 0.55); border: 1px solid rgba(148, 163, 184, 0.2);
      border-radius: 10px; padding: 10px 12px;
    }
    .akc-stat span { display: block; font-size: 0.74rem; color: #94a3b8; }
    .akc-stat strong { font-size: 0.98rem; color: #f8fafc; }
    @media (max-width: 768px) {
      .role-tabs { overflow-x: auto; -webkit-overflow-scrolling: touch; flex-wrap: nowrap; }
      .role-tab { flex: 0 0 auto; }
      .akc-btn { flex: 1 1 auto; }
    }
  `;
  document.head.appendChild(style);

  async function api(method, path, body, token) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    const res = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  function formatStatusLabel(status) {
    const map = { on_route: 'On Time', delayed: 'Delayed', boarding: 'Boarding', idle: 'Not Started', emergency: 'SOS' };
    return map[status] || status || 'Unknown';
  }

  function formatAge(iso) {
    if (!iso) return 'No updates yet';
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 10) return 'Just now';
    if (sec < 60) return `${sec} seconds ago`;
    const min = Math.floor(sec / 60);
    return min === 1 ? '1 minute ago' : `${min} minutes ago`;
  }

  function healthFromAge(iso) {
    if (!iso) return { state: 'connection_lost', label: 'Lost' };
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec >= 60) return { state: 'connection_lost', label: 'Lost' };
    if (sec >= 20) return { state: 'weak_signal', label: 'Weak' };
    return { state: 'connected', label: 'Connected' };
  }

  /* ---------- 1. STUDENT OTP UI ---------- */
  let studentToken = sessionStorage.getItem('akc_student_token') || null;
  let studentPollTimer = null;

  function renderStudentPanel() {
    const host = document.getElementById('studentContainer');
    if (!host) return;

    if (!studentToken) {
      host.innerHTML = `
        <div class="akc-card">
          <h2>Student Verification</h2>
          <p>Sign in with your registered mobile number and OTP to track your assigned bus only.</p>
          <div class="akc-row">
            <div class="akc-field">
              <label for="akcStuMobile">Registered Mobile Number</label>
              <input id="akcStuMobile" type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit mobile (demo: 9900000001)" />
            </div>
            <div class="akc-field">
              <label for="akcStuOtp">6-Digit OTP</label>
              <input id="akcStuOtp" type="text" inputmode="numeric" maxlength="6" placeholder="Enter OTP" />
            </div>
          </div>
          <div class="akc-btn-row">
            <button class="akc-btn" id="akcStuReqOtpBtn">Send OTP</button>
            <button class="akc-btn teal" id="akcStuVerOtpBtn">Verify &amp; Track My Bus</button>
          </div>
          <div id="akcStuMsg" class="akc-msg" style="display:none;"></div>
        </div>
      `;

      const msgEl = document.getElementById('akcStuMsg');
      const showMsg = (txt, type) => {
        msgEl.style.display = 'block';
        msgEl.className = 'akc-msg ' + (type || '');
        msgEl.textContent = txt;
      };

      document.getElementById('akcStuReqOtpBtn').onclick = async () => {
        const mobile = document.getElementById('akcStuMobile').value.trim();
        const r = await api('POST', '/api/student/otp/request', { mobile });
        if (!r.ok) return showMsg(r.data.error || 'Could not send OTP.', 'err');
        if (r.data.devOtp) {
          document.getElementById('akcStuOtp').value = r.data.devOtp;
          showMsg(`Demo OTP generated: ${r.data.devOtp}. Tap "Verify & Track My Bus".`, 'ok');
        } else {
          showMsg('OTP sent to your registered mobile number.', 'ok');
        }
      };

      document.getElementById('akcStuVerOtpBtn').onclick = async () => {
        const mobile = document.getElementById('akcStuMobile').value.trim();
        const otp = document.getElementById('akcStuOtp').value.trim();
        const r = await api('POST', '/api/student/otp/verify', { mobile, otp });
        if (!r.ok) return showMsg(r.data.error || 'Invalid OTP.', 'err');
        studentToken = r.data.token;
        sessionStorage.setItem('akc_student_token', studentToken);
        renderStudentPanel();
      };
      return;
    }

    host.innerHTML = `
      <div class="akc-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <h2>My Assigned Bus</h2>
            <p style="margin-bottom:0;">Only your assigned bus is authorized for your account.</p>
          </div>
          <button class="akc-btn ghost" id="akcStuLogoutBtn">Logout</button>
        </div>
        <div id="akcStuTrackBody" style="margin-top:12px;">Loading your assigned bus...</div>
      </div>
    `;

    document.getElementById('akcStuLogoutBtn').onclick = () => {
      studentToken = null;
      sessionStorage.removeItem('akc_student_token');
      if (studentPollTimer) clearInterval(studentPollTimer);
      renderStudentPanel();
    };

    loadStudentTrack();
    if (studentPollTimer) clearInterval(studentPollTimer);
    studentPollTimer = setInterval(loadStudentTrack, 5000);
  }

  async function loadStudentTrack() {
    const body = document.getElementById('akcStuTrackBody');
    if (!body || !studentToken) return;
    const r = await api('GET', '/api/student/track', null, studentToken);
    if (r.status === 401) {
      studentToken = null;
      sessionStorage.removeItem('akc_student_token');
      renderStudentPanel();
      return;
    }
    if (!r.ok) {
      body.innerHTML = `<div class="akc-msg err">${r.data.error || 'Unable to load tracking data.'}</div>`;
      return;
    }
    const { bus } = r.data;
    const health = healthFromAge(bus.lastUpdated);
    const delayTxt = bus.delayMin > 0 ? `${bus.delayMin} min delay` : 'No delay';
    body.innerHTML = `
      <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
        <div style="font-size:1.1rem; font-weight:700; color:#f8fafc;">${bus.id}${bus.label ? ' — ' + bus.label : ''}</div>
        <span class="akc-badge ${health.state}">GPS: ${health.label}</span>
      </div>
      <div class="akc-stat-grid">
        <div class="akc-stat"><span>Bus Status</span><strong>${formatStatusLabel(bus.status)}</strong></div>
        <div class="akc-stat"><span>Delay</span><strong>${delayTxt}</strong></div>
        <div class="akc-stat"><span>Speed</span><strong>${bus.speedKmh || 0} km/h</strong></div>
        <div class="akc-stat"><span>Last Updated</span><strong>${formatAge(bus.lastUpdated)}</strong></div>
      </div>
      ${health.state === 'connection_lost' ? '<div class="akc-msg err">GPS signal lost. Showing last known status only.</div>' : ''}
      <div class="akc-btn-row">
        <button class="akc-btn teal" id="akcStuOpenMapBtn">View on Live Map</button>
      </div>
    `;
    const openMapBtn = document.getElementById('akcStuOpenMapBtn');
    if (openMapBtn) {
      openMapBtn.onclick = () => {
        const liveTab = document.querySelector('.role-tab[data-view="live"]');
        if (liveTab) liveTab.click();
        const search = document.getElementById('searchInput');
        if (search) {
          search.value = bus.id;
          search.dispatchEvent(new Event('input', { bubbles: true }));
        }
      };
    }
  }

  /* ---------- 2. DRIVER OTP & DELAY PANEL ---------- */
  let driverOtpToken = sessionStorage.getItem('akc_driver_otp_token') || null;

  function mountDriverOtpPanel() {
    const view = document.getElementById('view-driver');
    const container = document.getElementById('driverContainer');
    if (!view || !container || document.getElementById('akcDriverOtpHost')) return;

    const host = document.createElement('div');
    host.id = 'akcDriverOtpHost';
    container.parentNode.insertBefore(host, container);
    renderDriverOtpPanel();
  }

  async function renderDriverOtpPanel() {
    const host = document.getElementById('akcDriverOtpHost');
    if (!host) return;

    if (!driverOtpToken) {
      host.innerHTML = `
        <div class="page-container narrow" style="padding-bottom:0;">
          <div class="akc-card">
            <h2>Driver OTP Login &amp; Delay Controls</h2>
            <p>Login with registered mobile number and OTP. No password needed.</p>
            <div class="akc-row">
              <div class="akc-field">
                <label for="akcDrvMobile">Driver Mobile Number</label>
                <input id="akcDrvMobile" type="tel" inputmode="numeric" maxlength="10" placeholder="10-digit mobile (demo: 9800000001)" />
              </div>
              <div class="akc-field">
                <label for="akcDrvOtp">6-Digit OTP</label>
                <input id="akcDrvOtp" type="text" inputmode="numeric" maxlength="6" placeholder="Enter OTP" />
              </div>
            </div>
            <div class="akc-btn-row">
              <button class="akc-btn" id="akcDrvReqOtpBtn">Send OTP</button>
              <button class="akc-btn teal" id="akcDrvVerOtpBtn">Verify Driver</button>
            </div>
            <div id="akcDrvMsg" class="akc-msg" style="display:none;"></div>
          </div>
        </div>
      `;

      const msgEl = document.getElementById('akcDrvMsg');
      const showMsg = (txt, type) => {
        msgEl.style.display = 'block';
        msgEl.className = 'akc-msg ' + (type || '');
        msgEl.textContent = txt;
      };

      document.getElementById('akcDrvReqOtpBtn').onclick = async () => {
        const mobile = document.getElementById('akcDrvMobile').value.trim();
        const r = await api('POST', '/api/driver/otp/request', { mobile });
        if (!r.ok) return showMsg(r.data.error || 'Could not send OTP.', 'err');
        if (r.data.devOtp) {
          document.getElementById('akcDrvOtp').value = r.data.devOtp;
          showMsg(`Demo OTP generated: ${r.data.devOtp}. Tap "Verify Driver".`, 'ok');
        } else {
          showMsg('OTP sent to your registered mobile number.', 'ok');
        }
      };

      document.getElementById('akcDrvVerOtpBtn').onclick = async () => {
        const mobile = document.getElementById('akcDrvMobile').value.trim();
        const otp = document.getElementById('akcDrvOtp').value.trim();
        const r = await api('POST', '/api/driver/otp/verify', { mobile, otp });
        if (!r.ok) return showMsg(r.data.error || 'Invalid OTP.', 'err');
        driverOtpToken = r.data.token;
        sessionStorage.setItem('akc_driver_otp_token', driverOtpToken);
        renderDriverOtpPanel();
      };
      return;
    }

    const busesRes = await api('GET', '/api/buses');
    const busOptions = (busesRes.data || [])
      .map((b) => `<option value="${b.id}">${b.id} — ${b.label || ''}</option>`)
      .join('');

    host.innerHTML = `
      <div class="page-container narrow" style="padding-bottom:0;">
        <div class="akc-card">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
            <h2>Driver Journey &amp; Delay Controls</h2>
            <button class="akc-btn ghost" id="akcDrvLogoutBtn">Logout</button>
          </div>
          <div class="akc-msg" style="margin-top:8px;">Keep this page open and screen on during the trip so students receive live location updates.</div>
          <div class="akc-field" style="margin-top:10px;">
            <label for="akcDrvBusSelect">Select Current Bus</label>
            <select id="akcDrvBusSelect">${busOptions}</select>
          </div>
          <div class="akc-btn-row">
            <button class="akc-btn teal" id="akcStartJourneyBtn">Start Journey</button>
            <button class="akc-btn danger" id="akcStopJourneyBtn">End Journey</button>
          </div>
          <div style="margin-top:14px;">
            <label style="font-size:0.8rem; font-weight:600; color:#cbd5e1; display:block; margin-bottom:6px;">Report Status &amp; Delay</label>
            <div class="akc-btn-row" style="margin-top:0;">
              <button class="akc-btn teal" data-delay="0">On Time</button>
              <button class="akc-btn warn" data-delay="5">+5 min</button>
              <button class="akc-btn warn" data-delay="10">+10 min</button>
              <button class="akc-btn warn" data-delay="15">+15 min</button>
              <button class="akc-btn warn" data-delay="20">+20 min</button>
              <button class="akc-btn warn" data-delay="30">+30 min</button>
            </div>
          </div>
          <div id="akcDrvStatusMsg" class="akc-msg" style="display:none;"></div>
        </div>
      </div>
    `;

    const msgEl = document.getElementById('akcDrvStatusMsg');
    const showStatus = (txt, type) => {
      msgEl.style.display = 'block';
      msgEl.className = 'akc-msg ' + (type || '');
      msgEl.textContent = txt;
    };

    let wakeLock = null;
    let watchId = null;
    let heartbeatTimer = null;
    let activeTripBusId = null;
    let lastCoords = null;

    async function requestWakeLock() {
      try {
        if ('wakeLock' in navigator) {
          wakeLock = await navigator.wakeLock.request('screen');
        }
      } catch {}
    }

    function releaseWakeLock() {
      if (wakeLock) {
        wakeLock.release().catch(() => {});
        wakeLock = null;
      }
    }

    async function pushHeartbeat() {
      if (!activeTripBusId || !driverOtpToken) return;
      const payload = { busId: activeTripBusId };
      if (lastCoords) {
        payload.lat = lastCoords.lat;
        payload.lng = lastCoords.lng;
      }
      await api('POST', '/api/driver/location', payload, driverOtpToken).catch(() => {});
    }

    function startGpsWatch() {
      if (!navigator.geolocation) return;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          lastCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          pushHeartbeat();
        },
        () => {
          // Auto-restart GPS watch after short delay if interrupted
          if (activeTripBusId) {
            setTimeout(() => { if (activeTripBusId) startGpsWatch(); }, 5000);
          }
        },
        { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
      );
    }

    function stopGpsTracking() {
      activeTripBusId = null;
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
      }
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      releaseWakeLock();
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && activeTripBusId) {
        requestWakeLock();
        pushHeartbeat();
      }
    });

    window.addEventListener('online', () => {
      if (activeTripBusId) {
        showStatus('Network reconnected. Resuming live GPS updates...', 'ok');
        startGpsWatch();
        pushHeartbeat();
      }
    });

    document.getElementById('akcDrvLogoutBtn').onclick = () => {
      stopGpsTracking();
      driverOtpToken = null;
      sessionStorage.removeItem('akc_driver_otp_token');
      renderDriverOtpPanel();
    };

    document.getElementById('akcStartJourneyBtn').onclick = async () => {
      const busId = document.getElementById('akcDrvBusSelect').value;
      const r = await api('POST', '/api/driver/journey/start', { busId }, driverOtpToken);
      if (!r.ok) return showStatus(r.data.error || 'Could not start journey.', 'err');
      activeTripBusId = busId;
      await requestWakeLock();
      startGpsWatch();
      if (heartbeatTimer) clearInterval(heartbeatTimer);
      heartbeatTimer = setInterval(pushHeartbeat, 10000);
      showStatus(`Journey started for ${busId}. Screen Wake Lock & 10s heartbeat active.`, 'ok');
    };

    document.getElementById('akcStopJourneyBtn').onclick = async () => {
      const busId = document.getElementById('akcDrvBusSelect').value;
      stopGpsTracking();
      const r = await api('POST', '/api/driver/journey/stop', { busId }, driverOtpToken);
      if (!r.ok) return showStatus(r.data.error || 'Could not end journey.', 'err');
      showStatus(`Journey ended for ${busId}.`, 'ok');
    };

    host.querySelectorAll('[data-delay]').forEach((btn) => {
      btn.onclick = async () => {
        const busId = document.getElementById('akcDrvBusSelect').value;
        const delayMin = Number(btn.getAttribute('data-delay'));
        const status = delayMin > 0 ? 'delayed' : 'on_route';
        const r = await api('POST', '/api/driver/status', { busId, status, delayMin }, driverOtpToken);
        if (!r.ok) return showStatus(r.data.error || 'Could not update status.', 'err');
        const label = delayMin > 0 ? `Delayed (+${delayMin} min)` : 'On Time';
        showStatus(`${busId} updated to ${label}.`, 'ok');
      };
    });
  }

  // Boot safely after app.js initializes
  document.addEventListener('DOMContentLoaded', () => {
    renderStudentPanel();
    mountDriverOtpPanel();
  });
})();
