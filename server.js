const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createSeedData, DATASET_VERSION, GEO_REF } = require('./data/seed');
const {
  normalizeMobile,
  ensureSchema,
  logAudit,
  computeGpsHealth,
  createOtpRecord,
  verifyOtpRecord,
  getActiveJourneyForBus,
  isStudentTrackingExpired
} = require('./lib/akc-extensions');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(24).toString('hex');

// --- Coordinate Projection & Geo Helpers (Kolhapur District -> SAACE Pal 416209) ---

function xyToLatLng(x, y) {
  const lat = GEO_REF.maxLat - (Math.max(0, Math.min(640, y)) / 640) * (GEO_REF.maxLat - GEO_REF.minLat);
  const lng = GEO_REF.minLng + (Math.max(0, Math.min(1000, x)) / 1000) * (GEO_REF.maxLng - GEO_REF.minLng);
  return { lat: +lat.toFixed(6), lng: +lng.toFixed(6) };
}

function latLngToXy(lat, lng) {
  const x = ((lng - GEO_REF.minLng) / (GEO_REF.maxLng - GEO_REF.minLng)) * 1000;
  const y = ((GEO_REF.maxLat - lat) / (GEO_REF.maxLat - GEO_REF.minLat)) * 640;
  return {
    x: +Math.max(30, Math.min(970, x)).toFixed(1),
    y: +Math.max(30, Math.min(610, y)).toFixed(1)
  };
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function bearingDeg(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return Math.round(((Math.atan2(y, x) * 180) / Math.PI + 360) % 360);
}

// Ensure older store.json files seamlessly receive real lat/lng coordinates
// and automatically migrate away from the old placeholder city demo dataset
function migrateGeoCoords(data) {
  let changed = false;
  for (const s of data.stops || []) {
    if (typeof s.lat !== 'number' || typeof s.lng !== 'number') {
      const ll = xyToLatLng(s.x ?? 520, s.y ?? 315);
      s.lat = ll.lat;
      s.lng = ll.lng;
      changed = true;
    }
  }
  for (const b of data.buses || []) {
    if (typeof b.lat !== 'number' || typeof b.lng !== 'number') {
      const ll = xyToLatLng(b.x ?? 520, b.y ?? 315);
      b.lat = ll.lat;
      b.lng = ll.lng;
      changed = true;
    }
    if (!b.gpsSource) {
      b.gpsSource = b.manualOverride ? 'manual' : 'sim';
    }
  }
  return changed;
}

function isOldPlaceholderStore(data) {
  return data.datasetVersion !== DATASET_VERSION;
}

// --- Persistence ---
function loadStore() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      if (parsed && Array.isArray(parsed.buses) && Array.isArray(parsed.routes) && Array.isArray(parsed.stops)) {
        if (isOldPlaceholderStore(parsed)) {
          const fresh = createSeedData();
          saveStore(fresh);
          return fresh;
        }
        if (migrateGeoCoords(parsed)) saveStore(parsed);
        return parsed;
      }
    } catch (err) {
      console.warn('Could not read store.json, reseeding:', err.message);
    }
  }
  const seed = createSeedData();
  migrateGeoCoords(seed);
  saveStore(seed);
  return seed;
}

let persistTimer = null;
function scheduleSave() {
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    saveStore(store);
  }, 800);
}

function saveStore(data) {
  try {
    fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('Failed to persist store:', err.message);
  }
}

const store = loadStore();
if (ensureSchema(store)) saveStore(store);

// --- Auth Helpers ---
function verifyPassword(plain, storedHash) {
  if (!plain || !storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(plain), salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function signToken(payload) {
  const hours = (store.settings && Number(store.settings.sessionExpiryHours)) || 12;
  const now = Date.now();
  const body = Buffer.from(
    JSON.stringify({ ...payload, iat: now, exp: now + hours * 60 * 60 * 1000 })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function getAuthSession(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) {
    return verifyToken(auth.slice(7).trim());
  }
  return null;
}

// --- Domain Helpers ---
function getStopById(id) {
  return store.stops.find((s) => s.id === id);
}

function getRouteById(id) {
  return store.routes.find((r) => r.id === id);
}

function getDriverById(id) {
  return store.drivers.find((d) => d.id === id);
}

function sanitizeDriver(d) {
  if (!d) return null;
  const { pin, ...safe } = d;
  return safe;
}

function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

function headingDeg(ax, ay, bx, by) {
  return Math.round((Math.atan2(by - ay, bx - ax) * 180) / Math.PI);
}

// Compute upcoming stop ETAs for a bus along its route in current direction
function computeBusEtas(bus) {
  const route = getRouteById(bus.routeId);
  if (!route || !route.stopIds.length) return { nextStopId: null, nextStopName: null, nextEtaMin: null, upcomingStops: [] };

  const stopIds = route.stopIds;
  const lastIdx = stopIds.length - 1;
  const pxPerMin = Math.max(42, (bus.speedKmh > 6 ? bus.speedKmh : 28) * 2.2); // map scale factor

  const upcomingStops = [];
  const hasGeo = typeof bus.lat === 'number' && typeof bus.lng === 'number';
  const kmPerMin = Math.max(0.28, (bus.speedKmh > 6 ? bus.speedKmh : 28) / 60);

  let cumulativeKm = 0;
  let cumulativeDist = 0;

  if (bus.direction >= 0) {
    const startIdx = Math.min(bus.segmentIndex + 1, lastIdx);
    const firstTarget = getStopById(stopIds[startIdx]);
    if (firstTarget) {
      let baseEta;
      if (hasGeo && typeof firstTarget.lat === 'number') {
        cumulativeKm += haversineKm(bus.lat, bus.lng, firstTarget.lat, firstTarget.lng);
        baseEta = bus.status === 'boarding' && bus.segmentProgress === 0 ? 0 : cumulativeKm / kmPerMin;
      } else {
        cumulativeDist += dist(bus.x, bus.y, firstTarget.x, firstTarget.y);
        baseEta = bus.status === 'boarding' && bus.segmentProgress === 0 ? 0 : cumulativeDist / pxPerMin;
      }
      upcomingStops.push({
        stopId: firstTarget.id,
        name: firstTarget.name,
        code: firstTarget.code,
        distanceKm: hasGeo && typeof firstTarget.lat === 'number' ? +cumulativeKm.toFixed(2) : null,
        etaMin: Math.max(0, Math.round(baseEta + (bus.delayMin || 0)))
      });
    }
    for (let i = startIdx + 1; i <= lastIdx; i++) {
      const a = getStopById(stopIds[i - 1]);
      const b = getStopById(stopIds[i]);
      if (!a || !b) continue;
      let eta;
      if (hasGeo && typeof a.lat === 'number' && typeof b.lat === 'number') {
        cumulativeKm += haversineKm(a.lat, a.lng, b.lat, b.lng);
        eta = cumulativeKm / kmPerMin + (i - startIdx) * 0.6;
      } else {
        cumulativeDist += dist(a.x, a.y, b.x, b.y) + 22;
        eta = cumulativeDist / pxPerMin;
      }
      upcomingStops.push({
        stopId: b.id,
        name: b.name,
        code: b.code,
        distanceKm: hasGeo && typeof b.lat === 'number' ? +cumulativeKm.toFixed(2) : null,
        etaMin: Math.max(1, Math.round(eta + (bus.delayMin || 0)))
      });
    }
  } else {
    const startIdx = Math.max(0, Math.min(bus.segmentIndex, lastIdx));
    const firstTarget = getStopById(stopIds[startIdx]);
    if (firstTarget) {
      let baseEta;
      if (hasGeo && typeof firstTarget.lat === 'number') {
        cumulativeKm += haversineKm(bus.lat, bus.lng, firstTarget.lat, firstTarget.lng);
        baseEta = bus.status === 'boarding' && bus.segmentProgress === 0 ? 0 : cumulativeKm / kmPerMin;
      } else {
        cumulativeDist += dist(bus.x, bus.y, firstTarget.x, firstTarget.y);
        baseEta = bus.status === 'boarding' && bus.segmentProgress === 0 ? 0 : cumulativeDist / pxPerMin;
      }
      upcomingStops.push({
        stopId: firstTarget.id,
        name: firstTarget.name,
        code: firstTarget.code,
        distanceKm: hasGeo && typeof firstTarget.lat === 'number' ? +cumulativeKm.toFixed(2) : null,
        etaMin: Math.max(0, Math.round(baseEta + (bus.delayMin || 0)))
      });
    }
    for (let i = startIdx - 1; i >= 0; i--) {
      const a = getStopById(stopIds[i + 1]);
      const b = getStopById(stopIds[i]);
      if (!a || !b) continue;
      let eta;
      if (hasGeo && typeof a.lat === 'number' && typeof b.lat === 'number') {
        cumulativeKm += haversineKm(a.lat, a.lng, b.lat, b.lng);
        eta = cumulativeKm / kmPerMin + (startIdx - i) * 0.6;
      } else {
        cumulativeDist += dist(a.x, a.y, b.x, b.y) + 22;
        eta = cumulativeDist / pxPerMin;
      }
      upcomingStops.push({
        stopId: b.id,
        name: b.name,
        code: b.code,
        distanceKm: hasGeo && typeof b.lat === 'number' ? +cumulativeKm.toFixed(2) : null,
        etaMin: Math.max(1, Math.round(eta + (bus.delayMin || 0)))
      });
    }
  }

  const next = upcomingStops[0] || null;
  return {
    nextStopId: next ? next.stopId : null,
    nextStopName: next ? next.name : null,
    nextEtaMin: next ? next.etaMin : null,
    upcomingStops
  };
}

function enrichBus(bus) {
  const route = getRouteById(bus.routeId);
  const driver = sanitizeDriver(getDriverById(bus.driverId));
  const etaInfo = computeBusEtas(bus);
  return {
    ...bus,
    routeCode: route ? route.code : '?',
    routeName: route ? route.name : 'Unassigned',
    routeColor: route ? route.color : '#64748b',
    driverName: driver ? driver.name : 'Unassigned',
    driverPhone: driver ? driver.phone : '',
    ...etaInfo
  };
}

function addEventLog(type, message) {
  store.eventLogs.unshift({
    id: `LOG-${Date.now()}-${Math.floor(Math.random() * 100)}`,
    time: new Date().toISOString(),
    type,
    message
  });
  if (store.eventLogs.length > 60) store.eventLogs.length = 60;
}

function buildPublicSnapshot() {
  const enrichedBuses = store.buses.map(enrichBus);
  return {
    stops: store.stops,
    routes: store.routes,
    drivers: store.drivers.map(sanitizeDriver),
    buses: enrichedBuses,
    alerts: store.alerts,
    eventLogs: store.eventLogs.slice(0, 20),
    sim: store.sim,
    serverTime: new Date().toISOString()
  };
}

function computeAnalytics() {
  const buses = store.buses.map(enrichBus);
  const total = buses.length;
  const active = buses.filter((b) => b.status !== 'idle').length;
  const onTime = buses.filter((b) => b.status === 'on_route' || b.status === 'boarding').length;
  const delayed = buses.filter((b) => b.status === 'delayed').length;
  const emergency = buses.filter((b) => b.status === 'emergency').length;
  const totalPassengers = buses.reduce((acc, b) => acc + (b.occupancy || 0), 0);
  const totalCapacity = buses.reduce((acc, b) => acc + (b.capacity || 0), 0);
  const moving = buses.filter((b) => b.speedKmh > 0);
  const avgSpeed = moving.length ? Math.round(moving.reduce((a, b) => a + b.speedKmh, 0) / moving.length) : 0;
  const avgDelay = total ? +(buses.reduce((a, b) => a + (b.delayMin || 0), 0) / total).toFixed(1) : 0;

  const byRoute = store.routes.map((r) => {
    const rb = buses.filter((b) => b.routeId === r.id);
    const occ = rb.reduce((a, b) => a + (b.occupancy || 0), 0);
    const cap = rb.reduce((a, b) => a + (b.capacity || 0), 0);
    return {
      routeId: r.id,
      code: r.code,
      name: r.name,
      color: r.color,
      busCount: rb.length,
      occupancy: occ,
      capacity: cap,
      loadPercent: cap ? Math.round((occ / cap) * 100) : 0,
      delayedCount: rb.filter((b) => b.status === 'delayed').length
    };
  });

  return {
    totalBuses: total,
    activeBuses: active,
    onTimeBuses: onTime,
    delayedBuses: delayed,
    emergencyBuses: emergency,
    onTimeRate: active ? Math.round((onTime / active) * 100) : 100,
    totalPassengers,
    totalCapacity,
    loadPercent: totalCapacity ? Math.round((totalPassengers / totalCapacity) * 100) : 0,
    avgSpeedKmh: avgSpeed,
    avgDelayMin: avgDelay,
    activeAlerts: store.alerts.length,
    byRoute,
    recentLogs: store.eventLogs.slice(0, 15)
  };
}

// --- Server-Sent Events (SSE) ---
const sseClients = new Set();

function broadcast(eventName, payload) {
  if (!sseClients.size) return;
  const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

// --- Live Bus Movement Simulator (Road-Following when OSRM roadPath is available) ---
function stepSimulation() {
  if (!store.sim.running) return;
  const speedMul = Math.max(0.5, Math.min(6, Number(store.sim.speedMultiplier) || 1));
  store.sim.tickCount += 1;

  for (const bus of store.buses) {
    if (bus.manualOverride || bus.status === 'idle' || bus.status === 'emergency') continue;
    const route = getRouteById(bus.routeId);
    if (!route || route.stopIds.length < 2) continue;

    // 1. REAL ROAD-FOLLOWING MODE (uses OSRM road polyline vertices)
    if (Array.isArray(route.roadPath) && route.roadPath.length >= 2) {
      const rp = route.roadPath;
      const lastPtIdx = rp.length - 1;
      bus.roadIndex = typeof bus.roadIndex === 'number'
        ? Math.max(0, Math.min(lastPtIdx - 1, bus.roadIndex))
        : Math.floor(Math.random() * Math.max(1, lastPtIdx - 1));
      bus.roadProgress = typeof bus.roadProgress === 'number' ? bus.roadProgress : 0;

      if (bus.dwellTicks > 0) {
        bus.dwellTicks -= 1;
        bus.speedKmh = 0;
        if (bus.dwellTicks === 0 && !bus.manualStatusLock) bus.status = bus.delayMin > 0 ? 'delayed' : 'on_route';
        bus.lastUpdated = new Date().toISOString();
        continue;
      }

      // Move realistic km per 1.5s tick (boosted slightly so motion is easy to see on screen)
      const kmTarget = (bus.status === 'delayed' ? 0.14 : 0.28) * speedMul;
      let remaining = kmTarget;
      let dir = bus.direction >= 0 ? 1 : -1;
      let idx = bus.roadIndex;
      let prog = bus.roadProgress;
      const prevLat = bus.lat;
      const prevLng = bus.lng;

      let guard = 0;
      while (remaining > 0 && guard++ < 80) {
        const a = rp[idx];
        const b = rp[idx + 1];
        const segKm = Math.max(0.005, haversineKm(a[0], a[1], b[0], b[1]));
        if (dir > 0) {
          const leftInSeg = segKm * (1 - prog);
          if (remaining < leftInSeg) {
            prog += remaining / segKm;
            remaining = 0;
          } else {
            remaining -= leftInSeg;
            if (idx >= lastPtIdx - 1) {
              dir = -1;
              prog = 1;
              bus.status = 'boarding';
              bus.dwellTicks = 2;
              break;
            }
            idx += 1;
            prog = 0;
          }
        } else {
          const leftInSeg = segKm * prog;
          if (remaining < leftInSeg) {
            prog -= remaining / segKm;
            remaining = 0;
          } else {
            remaining -= leftInSeg;
            if (idx <= 0) {
              dir = 1;
              prog = 0;
              bus.status = 'boarding';
              bus.dwellTicks = 2;
              break;
            }
            idx -= 1;
            prog = 1;
          }
        }
      }

      const pA = rp[idx];
      const pB = rp[Math.min(lastPtIdx, idx + 1)];
      const nLat = pA[0] + (pB[0] - pA[0]) * prog;
      const nLng = pA[1] + (pB[1] - pA[1]) * prog;
      if (typeof prevLat === 'number' && typeof prevLng === 'number' && haversineKm(prevLat, prevLng, nLat, nLng) > 0.002) {
        bus.bearing = bearingDeg(prevLat, prevLng, nLat, nLng);
      }
      bus.roadIndex = idx;
      bus.roadProgress = +prog.toFixed(4);
      bus.direction = dir;
      bus.lat = +nLat.toFixed(6);
      bus.lng = +nLng.toFixed(6);
      const proj = latLngToXy(bus.lat, bus.lng);
      bus.heading = headingDeg(bus.x, bus.y, proj.x, proj.y);
      bus.x = proj.x;
      bus.y = proj.y;

      // Sync nearest stop segment index so ETAs stay accurate
      const ratio = (idx + prog) / Math.max(1, lastPtIdx);
      const approxSeg = Math.floor(ratio * Math.max(1, route.stopIds.length - 1));
      bus.segmentIndex = Math.max(0, Math.min(route.stopIds.length - 2, approxSeg));
      bus.segmentProgress = +((ratio * (route.stopIds.length - 1)) - bus.segmentIndex).toFixed(3);
      bus.gpsSource = 'sim';
      if (bus.dwellTicks === 0) {
        const jitter = Math.floor(Math.random() * 5) - 2;
        bus.speedKmh = Math.max(14, Math.min(50, (bus.status === 'delayed' ? 20 : 36) + jitter));
      } else {
        bus.speedKmh = 0;
      }
      bus.lastUpdated = new Date().toISOString();
      continue;
    }

    // 2. Fallback: stop-to-stop interpolation while road geometry loads / offline

    const maxSeg = route.stopIds.length - 2;
    bus.segmentIndex = Math.max(0, Math.min(maxSeg, bus.segmentIndex || 0));

    // Handle boarding dwell time at stop
    if (bus.dwellTicks > 0) {
      bus.dwellTicks -= 1;
      bus.speedKmh = 0;
      if (bus.dwellTicks === 0) {
        if (!bus.manualStatusLock) bus.status = bus.delayMin > 0 ? 'delayed' : 'on_route';
        // Subtle realistic passenger boarding/alighting
        const delta = Math.floor(Math.random() * 7) - 3;
        bus.occupancy = Math.max(4, Math.min(bus.capacity, bus.occupancy + delta));
      }
      bus.lastUpdated = new Date().toISOString();
      continue;
    }

    const fromStop = getStopById(route.stopIds[bus.segmentIndex]);
    const toStop = getStopById(route.stopIds[bus.segmentIndex + 1]);
    if (!fromStop || !toStop) continue;

    const segLen = Math.max(1, dist(fromStop.x, fromStop.y, toStop.x, toStop.y));
    const baseSpeedPx = bus.status === 'delayed' ? 4.8 : 8.5;
    const stepFrac = (baseSpeedPx * speedMul) / segLen;

    bus.segmentProgress = (bus.segmentProgress || 0) + (bus.direction >= 0 ? stepFrac : -stepFrac);

    if (bus.segmentProgress >= 1) {
      bus.segmentProgress = 1;
      const arrivedStop = toStop;
      bus.x = arrivedStop.x;
      bus.y = arrivedStop.y;
      if (typeof arrivedStop.lat === 'number') { bus.lat = arrivedStop.lat; bus.lng = arrivedStop.lng; }
      bus.status = 'boarding';
      bus.speedKmh = 0;
      bus.dwellTicks = 2;
      if (bus.segmentIndex >= maxSeg) {
        bus.direction = -1;
        addEventLog('trip', `${bus.id} reached terminus ${arrivedStop.name}, turning around.`);
      } else {
        bus.segmentIndex += 1;
        bus.segmentProgress = 0;
      }
    } else if (bus.segmentProgress <= 0) {
      bus.segmentProgress = 0;
      const arrivedStop = fromStop;
      bus.x = arrivedStop.x;
      bus.y = arrivedStop.y;
      if (typeof arrivedStop.lat === 'number') { bus.lat = arrivedStop.lat; bus.lng = arrivedStop.lng; }
      bus.status = 'boarding';
      bus.speedKmh = 0;
      bus.dwellTicks = 2;
      if (bus.segmentIndex <= 0) {
        bus.direction = 1;
        addEventLog('trip', `${bus.id} reached ${arrivedStop.name}, starting outbound run.`);
      } else {
        bus.segmentIndex -= 1;
        bus.segmentProgress = 1;
      }
    } else {
      const p = bus.segmentProgress;
      const nx = fromStop.x + (toStop.x - fromStop.x) * p;
      const ny = fromStop.y + (toStop.y - fromStop.y) * p;
      bus.heading = headingDeg(bus.x, bus.y, nx, ny);
      bus.x = +nx.toFixed(1);
      bus.y = +ny.toFixed(1);
      if (typeof fromStop.lat === 'number' && typeof toStop.lat === 'number') {
        const nLat = fromStop.lat + (toStop.lat - fromStop.lat) * p;
        const nLng = fromStop.lng + (toStop.lng - fromStop.lng) * p;
        if (typeof bus.lat === 'number' && typeof bus.lng === 'number') {
          bus.bearing = bearingDeg(bus.lat, bus.lng, nLat, nLng);
        }
        bus.lat = +nLat.toFixed(6);
        bus.lng = +nLng.toFixed(6);
      }
      bus.gpsSource = 'sim';
      const jitter = Math.floor(Math.random() * 5) - 2;
      bus.speedKmh = Math.max(12, Math.min(48, (bus.status === 'delayed' ? 18 : 34) + jitter));
    }

    bus.lastUpdated = new Date().toISOString();
  }

  broadcast('tick', {
    buses: store.buses.map(enrichBus),
    sim: store.sim,
    serverTime: new Date().toISOString()
  });

  if (store.sim.tickCount % 8 === 0) scheduleSave();
}

setInterval(stepSimulation, 1500);

// --- HTTP Helpers ---
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > 1e6) {
        req.destroy();
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const normalized = path.normalize(cleanPath).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(PUBLIC_DIR, normalized);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stats) => {
    if (err || !stats.isFile()) {
      // SPA fallback to index.html for unknown non-api paths
      if (!path.extname(cleanPath)) {
        filePath = path.join(PUBLIC_DIR, 'index.html');
        fs.readFile(filePath, (e2, content) => {
          if (e2) {
            res.writeHead(404);
            return res.end('Not found');
          }
          res.writeHead(200, { 'Content-Type': MIME_TYPES['.html'] });
          res.end(content);
        });
        return;
      }
      res.writeHead(404);
      return res.end('Not found');
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300'
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

function requireRole(req, res, allowedRoles) {
  const session = getAuthSession(req);
  if (!session) {
    sendJson(res, 401, { error: 'Authentication required' });
    return null;
  }
  if (!allowedRoles.includes(session.role)) {
    sendJson(res, 403, { error: 'Forbidden: insufficient role permissions' });
    return null;
  }
  return session;
}

// --- Router ---
async function handleApi(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;
  const method = req.method.toUpperCase();

  try {
    // Health
    if (pathname === '/api/health' && method === 'GET') {
      return sendJson(res, 200, { ok: true, clients: sseClients.size, buses: store.buses.length, uptime: Math.round(process.uptime()) });
    }

    // SSE real-time stream
    if (pathname === '/api/stream' && method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      res.write(`event: snapshot\ndata: ${JSON.stringify(buildPublicSnapshot())}\n\n`);
      sseClients.add(res);
      const keepAlive = setInterval(() => {
        try { res.write(': ping\n\n'); } catch { clearInterval(keepAlive); }
      }, 20000);
      req.on('close', () => {
        clearInterval(keepAlive);
        sseClients.delete(res);
      });
      return;
    }

    // Bootstrap
    if (pathname === '/api/bootstrap' && method === 'GET') {
      return sendJson(res, 200, buildPublicSnapshot());
    }

    // Analytics
    if (pathname === '/api/analytics' && method === 'GET') {
      return sendJson(res, 200, computeAnalytics());
    }

    // Auth: Driver OTP request (Phase 2)
    if (pathname === '/api/driver/otp/request' && method === 'POST') {
      const body = await parseBody(req);
      const mobile = normalizeMobile(body.mobile);
      if (!mobile) return sendJson(res, 400, { error: 'Enter a valid 10-digit mobile number' });
      const driver = store.drivers.find((d) => normalizeMobile(d.mobile) === mobile);
      if (!driver || driver.active === false) {
        return sendJson(res, 403, { error: 'Driver account is not registered or is inactive' });
      }
      const otpRes = createOtpRecord(store, mobile, 'driver');
      if (!otpRes.ok) return sendJson(res, otpRes.status, { error: otpRes.error });
      scheduleSave();
      const resp = { ok: true, message: 'OTP sent to registered mobile number', expiresAt: otpRes.record.expiresAt };
      if (otpRes.devOtp) resp.devOtp = otpRes.devOtp;
      return sendJson(res, 200, resp);
    }

    // Auth: Driver OTP verify (Phase 2)
    if (pathname === '/api/driver/otp/verify' && method === 'POST') {
      const body = await parseBody(req);
      const mobile = normalizeMobile(body.mobile);
      const driver = store.drivers.find((d) => normalizeMobile(d.mobile) === mobile);
      if (!driver || driver.active === false) {
        return sendJson(res, 403, { error: 'Driver account is not registered or is inactive' });
      }
      const ver = verifyOtpRecord(store, mobile, 'driver', body.otp);
      if (!ver.ok) {
        scheduleSave();
        return sendJson(res, ver.status, { error: ver.error });
      }
      const token = signToken({ role: 'driver', driverId: driver.id, name: driver.name, mobile });
      logAudit(store, {
        actor: driver.id,
        actorRole: 'driver',
        action: 'driver_otp_login',
        entityType: 'driver',
        entityId: driver.id
      });
      scheduleSave();
      return sendJson(res, 200, { token, driver: sanitizeDriver(driver) });
    }

    // Driver Journey Start (prevents two simultaneous active driver sessions on same bus)
    if (pathname === '/api/driver/journey/start' && method === 'POST') {
      const session = requireRole(req, res, ['driver', 'admin']);
      if (!session) return;
      const body = await parseBody(req);
      const bus = store.buses.find((b) => b.id === body.busId);
      if (!bus) return sendJson(res, 404, { error: 'Bus not found' });

      const existingSession = store.driverSessions.find((s) => s.busId === bus.id && s.active);
      if (existingSession && existingSession.driverId !== session.driverId && session.role !== 'admin') {
        return sendJson(res, 409, { error: `Bus ${bus.id} already has an active driver session (${existingSession.driverId}).` });
      }

      const now = new Date().toISOString();
      const journey = {
        id: `JRN-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        busId: bus.id,
        routeId: bus.routeId,
        driverId: session.driverId || session.username,
        status: 'on_route',
        delayMin: 0,
        delayUpdatedBy: null,
        delayUpdatedAt: null,
        startedAt: now,
        endedAt: null,
        reachedStopIds: []
      };
      store.journeys.unshift(journey);

      // Reset previous journey delay status on bus
      bus.status = 'on_route';
      bus.delayMin = 0;
      bus.manualStatusLock = false;
      bus.delayUpdatedBy = null;
      bus.delayUpdatedAt = now;
      bus.activeJourneyId = journey.id;
      bus.lastUpdated = now;

      if (existingSession) existingSession.active = false;
      store.driverSessions.unshift({
        id: `DS-${Date.now()}`,
        driverId: journey.driverId,
        busId: bus.id,
        journeyId: journey.id,
        startedAt: now,
        endedAt: null,
        active: true
      });

      logAudit(store, {
        actor: journey.driverId,
        actorRole: session.role,
        action: 'journey_started',
        entityType: 'journey',
        entityId: journey.id,
        newValue: { busId: bus.id, routeId: bus.routeId }
      });
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, { ok: true, journey, bus: enrichBus(bus) });
    }

    // Driver Journey Stop
    if (pathname === '/api/driver/journey/stop' && method === 'POST') {
      const session = requireRole(req, res, ['driver', 'admin']);
      if (!session) return;
      const body = await parseBody(req);
      const bus = store.buses.find((b) => b.id === body.busId);
      if (!bus) return sendJson(res, 404, { error: 'Bus not found' });

      const now = new Date().toISOString();
      const activeJ = getActiveJourneyForBus(store, bus.id);
      if (activeJ) activeJ.endedAt = now;

      for (const s of store.driverSessions) {
        if (s.busId === bus.id && s.active) {
          s.active = false;
          s.endedAt = now;
        }
      }
      bus.status = 'idle';
      bus.speedKmh = 0;
      bus.activeJourneyId = null;
      bus.lastUpdated = now;

      logAudit(store, {
        actor: session.driverId || session.username,
        actorRole: session.role,
        action: 'journey_stopped',
        entityType: 'bus',
        entityId: bus.id
      });
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, { ok: true, bus: enrichBus(bus) });
    }

    // Auth: Student OTP request (Phase 1)
    if (pathname === '/api/student/otp/request' && method === 'POST') {
      const body = await parseBody(req);
      const mobile = normalizeMobile(body.mobile);
      const busId = String(body.busId || '').trim();
      if (!mobile) return sendJson(res, 400, { error: 'Enter a valid 10-digit mobile number' });

      const student = store.students.find((s) => normalizeMobile(s.mobile) === mobile && s.active !== false);
      if (!student) {
        return sendJson(res, 403, { error: 'Student mobile number is not registered or is inactive' });
      }
      if (busId && student.assignedBusId !== busId) {
        return sendJson(res, 403, { error: 'Selected bus does not match your assigned bus' });
      }
      const otpRes = createOtpRecord(store, mobile, 'student');
      if (!otpRes.ok) return sendJson(res, otpRes.status, { error: otpRes.error });
      scheduleSave();
      const resp = { ok: true, message: 'OTP sent to registered mobile number', expiresAt: otpRes.record.expiresAt };
      if (otpRes.devOtp) resp.devOtp = otpRes.devOtp;
      return sendJson(res, 200, resp);
    }

    // Auth: Student OTP verify (Phase 1)
    if (pathname === '/api/student/otp/verify' && method === 'POST') {
      const body = await parseBody(req);
      const mobile = normalizeMobile(body.mobile);
      const student = store.students.find((s) => normalizeMobile(s.mobile) === mobile && s.active !== false);
      if (!student) {
        return sendJson(res, 403, { error: 'Student mobile number is not registered or is inactive' });
      }
      const ver = verifyOtpRecord(store, mobile, 'student', body.otp);
      if (!ver.ok) {
        scheduleSave();
        return sendJson(res, ver.status, { error: ver.error });
      }
      const token = signToken({
        role: 'student',
        studentId: student.id,
        name: student.name,
        assignedBusId: student.assignedBusId,
        assignedStopId: student.assignedStopId
      });
      scheduleSave();
      return sendJson(res, 200, {
        token,
        student: {
          id: student.id,
          studentId: student.studentId,
          name: student.name,
          assignedBusId: student.assignedBusId,
          assignedStopId: student.assignedStopId
        }
      });
    }

    // Protected Student Tracking Endpoint (strictly assigned bus + stop expiry)
    if (pathname === '/api/student/track' && method === 'GET') {
      const session = requireRole(req, res, ['student']);
      if (!session) return;

      const requestedBusId = parsedUrl.searchParams.get('busId');
      if (requestedBusId && requestedBusId !== session.assignedBusId) {
        return sendJson(res, 403, { error: 'Access denied: you can only track your assigned bus.' });
      }

      const student = store.students.find((s) => s.id === session.studentId && s.active !== false);
      if (!student) return sendJson(res, 403, { error: 'Student account is inactive' });

      const bus = store.buses.find((b) => b.id === student.assignedBusId);
      if (!bus) return sendJson(res, 404, { error: 'Assigned bus not found' });

      const activeJourney = getActiveJourneyForBus(store, bus.id);
      if (activeJourney && isStudentTrackingExpired(store, student, activeJourney.id)) {
        return sendJson(res, 403, {
          error: 'Tracking expired for this journey because the bus has already reached your stop.',
          expired: true
        });
      }

      const route = getRouteById(bus.routeId);
      const gpsHealth = computeGpsHealth(bus.lastUpdated, store.settings);
      return sendJson(res, 200, {
        bus: { ...enrichBus(bus), gpsHealth },
        route,
        assignedStopId: student.assignedStopId,
        gpsHealth,
        journey: activeJourney
      });
    }

    // Admin: Student CRUD & Audit Logs (Phase 7 & 8)
    if (pathname === '/api/admin/students' && method === 'GET') {
      if (!requireRole(req, res, ['admin'])) return;
      return sendJson(res, 200, store.students);
    }

    if (pathname === '/api/admin/students' && method === 'POST') {
      const session = requireRole(req, res, ['admin']);
      if (!session) return;
      const body = await parseBody(req);
      const mobile = normalizeMobile(body.mobile);
      const studentId = String(body.studentId || '').trim();
      const name = String(body.name || '').trim();
      const assignedBusId = String(body.assignedBusId || '').trim();
      const assignedStopId = String(body.assignedStopId || '').trim();

      if (!studentId || !name || !mobile || !assignedBusId) {
        return sendJson(res, 400, { error: 'studentId, name, valid 10-digit mobile, and assignedBusId are required.' });
      }
      if (store.students.some((s) => s.studentId === studentId || normalizeMobile(s.mobile) === mobile)) {
        return sendJson(res, 409, { error: 'Duplicate studentId or mobile number.' });
      }
      const now = new Date().toISOString();
      const student = {
        id: `STU-${Date.now()}`,
        studentId,
        name,
        mobile,
        assignedBusId,
        assignedStopId,
        active: body.active !== false,
        isDemo: Boolean(body.isDemo),
        createdAt: now,
        updatedAt: now
      };
      store.students.push(student);
      logAudit(store, {
        actor: session.username || 'admin',
        actorRole: 'admin',
        action: 'student_created',
        entityType: 'student',
        entityId: student.id,
        newValue: student
      });
      scheduleSave();
      return sendJson(res, 201, student);
    }

    if (pathname === '/api/admin/audit-logs' && method === 'GET') {
      if (!requireRole(req, res, ['admin'])) return;
      return sendJson(res, 200, store.auditLogs);
    }

    if (pathname === '/api/admin/settings' && method === 'GET') {
      if (!requireRole(req, res, ['admin'])) return;
      return sendJson(res, 200, store.settings);
    }

    // Admin: Student CSV/Excel Import Preview & Validation (Phase 9)
    if (pathname === '/api/admin/students/import/preview' && method === 'POST') {
      if (!requireRole(req, res, ['admin'])) return;
      const body = await parseBody(req);
      const rows = Array.isArray(body.rows) ? body.rows : [];
      const seenIds = new Set(store.students.map((s) => s.studentId));
      const seenMobiles = new Set(store.students.map((s) => normalizeMobile(s.mobile)));
      const busIds = new Set(store.buses.map((b) => b.id));
      const stopIds = new Set(store.stops.map((s) => s.id));

      const valid = [];
      const errors = [];

      rows.forEach((row, idx) => {
        const rowNum = idx + 1;
        const studentId = String(row.studentId || '').trim();
        const name = String(row.name || '').trim();
        const mobile = normalizeMobile(row.mobile);
        const assignedBusId = String(row.assignedBusId || '').trim();
        const assignedStopId = String(row.assignedStopId || '').trim();
        const rowErrors = [];

        if (!studentId) rowErrors.push('Missing studentId');
        if (!name) rowErrors.push('Missing name');
        if (!mobile) rowErrors.push('Invalid 10-digit mobile');
        if (!assignedBusId || !busIds.has(assignedBusId)) rowErrors.push(`Invalid assignedBusId (${assignedBusId})`);
        if (assignedStopId && !stopIds.has(assignedStopId)) rowErrors.push(`Invalid assignedStopId (${assignedStopId})`);
        if (studentId && seenIds.has(studentId)) rowErrors.push(`Duplicate studentId (${studentId})`);
        if (mobile && seenMobiles.has(mobile)) rowErrors.push(`Duplicate mobile (${mobile})`);

        if (rowErrors.length > 0) {
          errors.push({ row: rowNum, studentId, errors: rowErrors });
        } else {
          seenIds.add(studentId);
          seenMobiles.add(mobile);
          valid.push({ studentId, name, mobile, assignedBusId, assignedStopId, active: true, isDemo: false });
        }
      });

      return sendJson(res, 200, { total: rows.length, validCount: valid.length, errorCount: errors.length, valid, errors });
    }

    // Admin: Commit validated student import (atomic: rejects if any invalid row)
    if (pathname === '/api/admin/students/import/commit' && method === 'POST') {
      const session = requireRole(req, res, ['admin']);
      if (!session) return;
      const body = await parseBody(req);
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (rows.length === 0) return sendJson(res, 400, { error: 'No rows provided to import.' });

      const now = new Date().toISOString();
      const added = [];
      for (const r of rows) {
        const mobile = normalizeMobile(r.mobile);
        const studentId = String(r.studentId || '').trim();
        if (!studentId || !r.name || !mobile || !r.assignedBusId) {
          return sendJson(res, 400, { error: 'Import aborted: invalid row detected. Run preview first.' });
        }
        if (store.students.some((s) => s.studentId === studentId || normalizeMobile(s.mobile) === mobile)) {
          return sendJson(res, 409, { error: `Import aborted: duplicate studentId or mobile (${studentId}).` });
        }
        added.push({
          id: `STU-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
          studentId,
          name: String(r.name).trim(),
          mobile,
          assignedBusId: String(r.assignedBusId).trim(),
          assignedStopId: String(r.assignedStopId || '').trim(),
          active: true,
          isDemo: Boolean(r.isDemo),
          createdAt: now,
          updatedAt: now
        });
      }
      store.students.push(...added);
      logAudit(store, {
        actor: session.username || 'admin',
        actorRole: 'admin',
        action: 'students_bulk_imported',
        entityType: 'student',
        entityId: 'bulk',
        newValue: { count: added.length }
      });
      scheduleSave();
      return sendJson(res, 201, { ok: true, imported: added.length });
    }

    // Admin: Reports Export (Phase 7)
    if (pathname === '/api/admin/reports/export' && method === 'GET') {
      if (!requireRole(req, res, ['admin'])) return;
      const type = parsedUrl.searchParams.get('type') || 'journeys';
      const dataMap = {
        journeys: store.journeys,
        delays: store.delayReports,
        students: store.students,
        audit: store.auditLogs
      };
      const items = dataMap[type];
      if (!items) return sendJson(res, 400, { error: 'Invalid report type. Use journeys, delays, students, or audit.' });
      return sendJson(res, 200, { type, count: items.length, generatedAt: new Date().toISOString(), items });
    }

    // Auth: Driver login (legacy PIN preserved for compatibility)
    if (pathname === '/api/driver/login' && method === 'POST') {
      const body = await parseBody(req);
      const driver = store.drivers.find((d) => d.id.toUpperCase() === String(body.driverId || '').trim().toUpperCase());
      if (!driver || !verifyPassword(body.password || body.pin, driver.pin)) {
        return sendJson(res, 401, { error: 'Invalid driver ID or PIN' });
      }
      const token = signToken({ role: 'driver', driverId: driver.id, name: driver.name });
      return sendJson(res, 200, { token, driver: sanitizeDriver(driver) });
    }

    // Auth: Admin login
    if (pathname === '/api/admin/login' && method === 'POST') {
      const body = await parseBody(req);
      if (
        String(body.username || '').trim().toLowerCase() !== store.admin.username ||
        !verifyPassword(body.password, store.admin.passwordHash)
      ) {
        return sendJson(res, 401, { error: 'Invalid username or password' });
      }
      const token = signToken({ role: 'admin', username: store.admin.username, name: store.admin.name });
      return sendJson(res, 200, { token, user: { username: store.admin.username, name: store.admin.name } });
    }

    // Buses
    if (pathname === '/api/buses' && method === 'GET') {
      const routeId = parsedUrl.searchParams.get('routeId');
      let list = store.buses;
      if (routeId) list = list.filter((b) => b.routeId === routeId);
      return sendJson(res, 200, list.map(enrichBus));
    }

    if (pathname.startsWith('/api/buses/') && method === 'GET') {
      const id = pathname.split('/')[3];
      const bus = store.buses.find((b) => b.id === id);
      if (!bus) return sendJson(res, 404, { error: 'Bus not found' });
      return sendJson(res, 200, enrichBus(bus));
    }

    if (pathname === '/api/buses' && method === 'POST') {
      if (!requireRole(req, res, ['admin'])) return;
      const body = await parseBody(req);
      const route = getRouteById(body.routeId);
      if (!route) return sendJson(res, 400, { error: 'Valid routeId is required' });
      const firstStop = getStopById(route.stopIds[0]) || { x: 520, y: 315, lat: 16.308487, lng: 74.176828 };
      const nextNum = store.buses.length + 1;
      const id = body.id ? String(body.id).toUpperCase().trim() : `BUS-${String(nextNum).padStart(2, '0')}`;
      if (store.buses.some((b) => b.id === id)) {
        return sendJson(res, 409, { error: `Bus ${id} already exists` });
      }
      const newBus = {
        id,
        plate: String(body.plate || `CT-12-NEW-${100 + nextNum}`).trim(),
        label: String(body.label || `${route.name} ${nextNum}`).trim(),
        routeId: route.id,
        driverId: body.driverId || store.drivers[0]?.id || '',
        capacity: Math.max(12, Math.min(80, Number(body.capacity) || 44)),
        occupancy: Math.max(0, Number(body.occupancy) || 0),
        status: ['on_route', 'boarding', 'delayed', 'idle', 'emergency'].includes(body.status) ? body.status : 'on_route',
        delayMin: Math.max(0, Number(body.delayMin) || 0),
        speedKmh: 28,
        heading: 0,
        bearing: 0,
        direction: 1,
        segmentIndex: 0,
        segmentProgress: 0,
        x: firstStop.x,
        y: firstStop.y,
        lat: firstStop.lat ?? 16.308487,
        lng: firstStop.lng ?? 74.176828,
        gpsSource: 'sim',
        dwellTicks: 0,
        manualOverride: false,
        acEnabled: Boolean(body.acEnabled ?? true),
        wheelchairAccessible: Boolean(body.wheelchairAccessible ?? true),
        fuelPercent: 100,
        lastUpdated: new Date().toISOString(),
        note: String(body.note || 'Newly added to fleet').trim()
      };
      store.buses.push(newBus);
      addEventLog('admin', `Added bus ${newBus.id} (${newBus.label}) to ${route.name}.`);
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 201, enrichBus(newBus));
    }

    if (pathname.startsWith('/api/buses/') && method === 'PUT') {
      if (!requireRole(req, res, ['admin'])) return;
      const id = pathname.split('/')[3];
      const bus = store.buses.find((b) => b.id === id);
      if (!bus) return sendJson(res, 404, { error: 'Bus not found' });
      const body = await parseBody(req);
      if (body.label !== undefined) bus.label = String(body.label).trim();
      if (body.plate !== undefined) bus.plate = String(body.plate).trim();
      if (body.capacity !== undefined) bus.capacity = Math.max(12, Math.min(80, Number(body.capacity) || bus.capacity));
      if (body.occupancy !== undefined) bus.occupancy = Math.max(0, Math.min(bus.capacity, Number(body.occupancy) || 0));
      if (body.driverId !== undefined) bus.driverId = String(body.driverId);
      if (body.acEnabled !== undefined) bus.acEnabled = Boolean(body.acEnabled);
      if (body.wheelchairAccessible !== undefined) bus.wheelchairAccessible = Boolean(body.wheelchairAccessible);
      if (body.delayMin !== undefined) bus.delayMin = Math.max(0, Number(body.delayMin) || 0);
      if (body.note !== undefined) bus.note = String(body.note).trim();
      if (body.status && ['on_route', 'boarding', 'delayed', 'idle', 'emergency'].includes(body.status)) {
        bus.status = body.status;
        if (bus.status === 'idle' || bus.status === 'emergency') bus.speedKmh = 0;
      }
      if (body.routeId && body.routeId !== bus.routeId) {
        const newRoute = getRouteById(body.routeId);
        if (!newRoute) return sendJson(res, 400, { error: 'Invalid routeId' });
        bus.routeId = newRoute.id;
        bus.segmentIndex = 0;
        bus.segmentProgress = 0;
        const firstStop = getStopById(newRoute.stopIds[0]);
        if (firstStop) { bus.x = firstStop.x; bus.y = firstStop.y; }
      }
      bus.lastUpdated = new Date().toISOString();
      addEventLog('admin', `Updated bus ${bus.id} settings.`);
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, enrichBus(bus));
    }

    if (pathname.startsWith('/api/buses/') && method === 'DELETE') {
      if (!requireRole(req, res, ['admin'])) return;
      const id = pathname.split('/')[3];
      const idx = store.buses.findIndex((b) => b.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Bus not found' });
      const [removed] = store.buses.splice(idx, 1);
      addEventLog('admin', `Removed bus ${removed.id} from active fleet.`);
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, { ok: true, removedId: removed.id });
    }

    // Routes
    if (pathname === '/api/routes' && method === 'GET') {
      return sendJson(res, 200, store.routes);
    }

    // Save verified road-following polyline (fetched by client from OSRM driving API)
    if (pathname.startsWith('/api/routes/') && pathname.endsWith('/geometry') && method === 'POST') {
      const routeId = pathname.split('/')[3];
      const route = getRouteById(routeId);
      if (!route) return sendJson(res, 404, { error: 'Route not found' });
      const session = getAuthSession(req);
      if (Array.isArray(route.roadPath) && route.roadPath.length >= 2 && session?.role !== 'admin') {
        return sendJson(res, 200, { ok: true, cached: true, points: route.roadPath.length });
      }
      const body = await parseBody(req);
      const pts = body.roadPath;
      if (!Array.isArray(pts) || pts.length < 2 || pts.length > 2500) {
        return sendJson(res, 400, { error: 'roadPath must be an array of 2..2500 [lat, lng] coordinates' });
      }
      const clean = [];
      for (const p of pts) {
        if (!Array.isArray(p) || p.length < 2) return sendJson(res, 400, { error: 'Invalid coordinate tuple' });
        const lat = Number(p[0]);
        const lng = Number(p[1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 15.8 || lat > 17.2 || lng < 73.6 || lng > 74.8) {
          return sendJson(res, 400, { error: 'Coordinate out of Kolhapur district bounds' });
        }
        clean.push([+lat.toFixed(6), +lng.toFixed(6)]);
      }
      route.roadPath = clean;
      if (typeof body.distanceKm === 'number' && Number.isFinite(body.distanceKm) && body.distanceKm > 0) {
        route.distanceKm = +body.distanceKm.toFixed(1);
      }
      // Also snap non-anchor intermediate stops evenly onto the real road polyline
      // so stop markers sit cleanly ON the road instead of floating in fields
      const lastStopIdx = route.stopIds.length - 1;
      for (let i = 1; i < lastStopIdx; i++) {
        const stop = getStopById(route.stopIds[i]);
        if (!stop || stop.isAnchor) continue;
        const frac = i / Math.max(1, lastStopIdx);
        const ptIdx = Math.min(clean.length - 1, Math.round(frac * (clean.length - 1)));
        stop.lat = clean[ptIdx][0];
        stop.lng = clean[ptIdx][1];
        const sxy = latLngToXy(stop.lat, stop.lng);
        stop.x = sxy.x;
        stop.y = sxy.y;
      }
      // Snap simulated buses on this route smoothly onto the actual road path
      for (const bus of store.buses) {
        if (bus.routeId !== route.id || bus.gpsSource === 'phone') continue;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < clean.length; i++) {
          const d = haversineKm(bus.lat, bus.lng, clean[i][0], clean[i][1]);
          if (d < bestDist) { bestDist = d; bestIdx = i; }
        }
        const safeIdx = Math.min(clean.length - 2, bestIdx);
        bus.roadIndex = safeIdx;
        bus.roadProgress = 0;
        bus.lat = clean[safeIdx][0];
        bus.lng = clean[safeIdx][1];
        const proj = latLngToXy(bus.lat, bus.lng);
        bus.x = proj.x;
        bus.y = proj.y;
      }
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, { ok: true, routeId: route.id, points: clean.length, distanceKm: route.distanceKm });
    }

    if (pathname === '/api/routes' && method === 'POST') {
      if (!requireRole(req, res, ['admin'])) return;
      const body = await parseBody(req);
      const name = String(body.name || '').trim();
      const stopIds = Array.isArray(body.stopIds) ? body.stopIds.filter((s) => getStopById(s)) : [];
      if (!name || stopIds.length < 2) {
        return sendJson(res, 400, { error: 'Route name and at least 2 valid stopIds are required' });
      }
      const id = `RT-${name.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8)}-${Date.now().toString().slice(-3)}`;
      const route = {
        id,
        code: String(body.code || `R${store.routes.length + 1}`).toUpperCase().slice(0, 4),
        name,
        color: String(body.color || '#0ea5e9'),
        description: String(body.description || 'Custom campus route').trim(),
        frequencyMin: Math.max(5, Number(body.frequencyMin) || 20),
        firstBus: String(body.firstBus || '07:30'),
        lastBus: String(body.lastBus || '19:30'),
        distanceKm: Number(body.distanceKm) || 8.0,
        avgDurationMin: Number(body.avgDurationMin) || 25,
        stopIds,
        schedule: [
          { shift: 'Morning', departures: ['07:30', '08:00', '08:30', '09:00'] },
          { shift: 'Afternoon', departures: ['12:30', '13:30', '14:30'] },
          { shift: 'Evening', departures: ['16:30', '17:15', '18:00', '19:00'] }
        ]
      };
      store.routes.push(route);
      addEventLog('admin', `Created route ${route.code} — ${route.name}.`);
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 201, route);
    }

    // Stops
    if (pathname === '/api/stops' && method === 'GET') {
      return sendJson(res, 200, store.stops);
    }

    if (pathname === '/api/stops' && method === 'POST') {
      if (!requireRole(req, res, ['admin'])) return;
      const body = await parseBody(req);
      const name = String(body.name || '').trim();
      if (!name) return sendJson(res, 400, { error: 'Stop name is required' });
      const hasLatLng = body.lat !== undefined && body.lng !== undefined && body.lat !== '' && body.lng !== '' && !Number.isNaN(Number(body.lat)) && !Number.isNaN(Number(body.lng));
      const latVal = hasLatLng ? +Number(body.lat).toFixed(6) : null;
      const lngVal = hasLatLng ? +Number(body.lng).toFixed(6) : null;
      const xy = hasLatLng
        ? latLngToXy(latVal, lngVal)
        : { x: Math.max(60, Math.min(940, Number(body.x) || 500)), y: Math.max(60, Math.min(580, Number(body.y) || 320)) };
      const geo = hasLatLng ? { lat: latVal, lng: lngVal } : xyToLatLng(xy.x, xy.y);
      const stop = {
        id: `STP-${Date.now().toString().slice(-5)}`,
        name,
        code: String(body.code || name.slice(0, 3)).toUpperCase().slice(0, 4),
        x: xy.x,
        y: xy.y,
        lat: geo.lat,
        lng: geo.lng,
        zone: String(body.zone || 'Campus').trim(),
        landmarks: String(body.landmarks || '').trim()
      };
      store.stops.push(stop);
      if (body.routeId) {
        const route = getRouteById(body.routeId);
        if (route) route.stopIds.push(stop.id);
      }
      addEventLog('admin', `Added stop ${stop.name} (${stop.code}).`);
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 201, stop);
    }

    // Alerts
    if (pathname === '/api/alerts' && method === 'GET') {
      return sendJson(res, 200, store.alerts);
    }

    if (pathname === '/api/alerts' && method === 'POST') {
      if (!requireRole(req, res, ['admin', 'driver'])) return;
      const session = getAuthSession(req);
      const body = await parseBody(req);
      const title = String(body.title || '').trim();
      const message = String(body.message || '').trim();
      if (!title || !message) return sendJson(res, 400, { error: 'Title and message are required' });
      const alert = {
        id: `ALT-${Date.now()}`,
        title,
        message,
        severity: ['info', 'delay', 'warning', 'emergency'].includes(body.severity) ? body.severity : 'info',
        routeId: body.routeId || null,
        busId: body.busId || null,
        createdAt: new Date().toISOString(),
        createdBy: session ? session.name : 'Transport Office'
      };
      store.alerts.unshift(alert);
      if (store.alerts.length > 25) store.alerts.length = 25;
      addEventLog(alert.severity === 'emergency' ? 'emergency' : 'alert', `${alert.title} — ${alert.message}`);
      scheduleSave();
      broadcast('alert', alert);
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 201, alert);
    }

    if (pathname.startsWith('/api/alerts/') && method === 'DELETE') {
      if (!requireRole(req, res, ['admin'])) return;
      const id = pathname.split('/')[3];
      const idx = store.alerts.findIndex((a) => a.id === id);
      if (idx === -1) return sendJson(res, 404, { error: 'Alert not found' });
      store.alerts.splice(idx, 1);
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, { ok: true });
    }

    // Driver live status update (fixed delay management - Phase 3)
    if (pathname === '/api/driver/status' && method === 'POST') {
      const session = requireRole(req, res, ['driver', 'admin']);
      if (!session) return;
      const body = await parseBody(req);
      const bus = store.buses.find((b) => b.id === body.busId);
      if (!bus) return sendJson(res, 404, { error: 'Bus not found' });

      const actor = session.driverId || session.username || 'unknown';
      const prevState = { status: bus.status, delayMin: bus.delayMin || 0 };
      const nowIso = new Date().toISOString();

      if (body.status && ['on_route', 'boarding', 'delayed', 'idle', 'emergency'].includes(body.status)) {
        bus.status = body.status;
        if (body.status === 'idle' || body.status === 'boarding' || body.status === 'emergency') bus.speedKmh = 0;
        if (body.status === 'on_route') {
          if (bus.speedKmh === 0) bus.speedKmh = 30;
          bus.manualStatusLock = false;
          if (body.delayMin === undefined) bus.delayMin = 0;
        }
        if (body.status === 'delayed') {
          bus.manualStatusLock = true;
        }
        if (body.status === 'emergency') {
          const alert = {
            id: `ALT-SOS-${Date.now()}`,
            title: `SOS Alert from ${bus.id} (${bus.label})`,
            message: String(body.note || 'Driver triggered emergency assistance button. Dispatch notified.'),
            severity: 'emergency',
            routeId: bus.routeId,
            busId: bus.id,
            createdAt: nowIso,
            createdBy: `${session.role} (${actor})`
          };
          store.alerts.unshift(alert);
          broadcast('alert', alert);
          addEventLog('emergency', alert.title);
        }
      }
      if (body.occupancy !== undefined) {
        bus.occupancy = Math.max(0, Math.min(bus.capacity, Number(body.occupancy) || 0));
      }
      if (body.delayMin !== undefined) {
        const parsedDelay = Number(body.delayMin);
        if (!Number.isFinite(parsedDelay) || parsedDelay < 0 || parsedDelay > 180) {
          return sendJson(res, 400, { error: 'delayMin must be a number between 0 and 180.' });
        }
        bus.delayMin = Math.round(parsedDelay);
        if (bus.delayMin > 0 && !body.status) {
          bus.status = 'delayed';
          bus.manualStatusLock = true;
        }
      }
      if (body.note !== undefined) {
        bus.note = String(body.note).slice(0, 140);
      }
      if (body.manualOverride !== undefined) {
        bus.manualOverride = Boolean(body.manualOverride);
        if (!bus.manualOverride) bus.gpsSource = 'sim';
      }
      bus.delayUpdatedBy = actor;
      bus.delayUpdatedAt = nowIso;
      bus.lastUpdated = nowIso;

      const activeJ = getActiveJourneyForBus(store, bus.id);
      if (activeJ) {
        activeJ.status = bus.status;
        activeJ.delayMin = bus.delayMin;
        activeJ.delayUpdatedBy = actor;
        activeJ.delayUpdatedAt = nowIso;
      }

      if (prevState.status !== bus.status || prevState.delayMin !== bus.delayMin) {
        store.delayReports.unshift({
          id: `DLY-${Date.now()}`,
          journeyId: activeJ ? activeJ.id : null,
          busId: bus.id,
          status: bus.status,
          delayMin: bus.delayMin,
          note: bus.note || '',
          updatedBy: actor,
          updatedByRole: session.role,
          updatedAt: nowIso
        });
        logAudit(store, {
          actor,
          actorRole: session.role,
          action: 'bus_status_delay_updated',
          entityType: 'bus',
          entityId: bus.id,
          prevValue: prevState,
          newValue: { status: bus.status, delayMin: bus.delayMin }
        });
      }

      addEventLog('driver', `${bus.id} status set to ${bus.status.replace('_', ' ')}${bus.delayMin ? ` (+${bus.delayMin}m)` : ''} by ${actor}.`);
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, { ...enrichBus(bus), gpsHealth: computeGpsHealth(bus.lastUpdated, store.settings) });
    }

    // Driver live location update (route slider, step stop, or GPS ping)
    if (pathname === '/api/driver/location' && method === 'POST') {
      if (!requireRole(req, res, ['driver', 'admin'])) return;
      const body = await parseBody(req);
      const bus = store.buses.find((b) => b.id === body.busId);
      if (!bus) return sendJson(res, 404, { error: 'Bus not found' });
      const route = getRouteById(bus.routeId);
      if (!route || route.stopIds.length < 2) return sendJson(res, 400, { error: 'Bus has no valid route' });

      if (body.progress !== undefined) {
        const pct = Math.max(0, Math.min(1, Number(body.progress)));
        const maxSeg = route.stopIds.length - 1;
        const exact = pct * maxSeg;
        const segIdx = Math.min(maxSeg - 1, Math.floor(exact));
        const segP = exact - segIdx;
        const a = getStopById(route.stopIds[segIdx]);
        const b = getStopById(route.stopIds[segIdx + 1]);
        if (a && b) {
          bus.heading = headingDeg(a.x, a.y, b.x, b.y);
          bus.segmentIndex = segIdx;
          bus.segmentProgress = +segP.toFixed(3);
          bus.x = +(a.x + (b.x - a.x) * segP).toFixed(1);
          bus.y = +(a.y + (b.y - a.y) * segP).toFixed(1);
          if (typeof a.lat === 'number' && typeof b.lat === 'number') {
            bus.lat = +(a.lat + (b.lat - a.lat) * segP).toFixed(6);
            bus.lng = +(a.lng + (b.lng - a.lng) * segP).toFixed(6);
            bus.bearing = bearingDeg(a.lat, a.lng, b.lat, b.lng);
          }
          bus.direction = 1;
          bus.manualOverride = true;
          bus.gpsSource = 'manual';
        }
      } else if (body.lat !== undefined && body.lng !== undefined && !Number.isNaN(Number(body.lat)) && !Number.isNaN(Number(body.lng))) {
        const newLat = Number(body.lat);
        const newLng = Number(body.lng);
        if (newLat < -90 || newLat > 90 || newLng < -180 || newLng > 180) {
          return sendJson(res, 400, { error: 'Invalid latitude/longitude range' });
        }
        if (typeof bus.lat === 'number' && typeof bus.lng === 'number' && haversineKm(bus.lat, bus.lng, newLat, newLng) > 0.005) {
          bus.bearing = bearingDeg(bus.lat, bus.lng, newLat, newLng);
        } else if (typeof body.heading === 'number' && !Number.isNaN(body.heading)) {
          bus.bearing = Math.round(body.heading);
        }
        bus.lat = +newLat.toFixed(6);
        bus.lng = +newLng.toFixed(6);
        const proj = latLngToXy(bus.lat, bus.lng);
        bus.heading = headingDeg(bus.x, bus.y, proj.x, proj.y);
        bus.x = proj.x;
        bus.y = proj.y;
        bus.lastGps = {
          lat: bus.lat,
          lng: bus.lng,
          accuracy: body.accuracy != null ? Math.round(Number(body.accuracy)) : null,
          receivedAt: new Date().toISOString()
        };
        bus.manualOverride = true;
        bus.gpsSource = 'phone';
        if (bus.status === 'idle') bus.status = 'on_route';
      } else if (typeof body.x === 'number' && typeof body.y === 'number') {
        const nx = Math.max(40, Math.min(960, body.x));
        const ny = Math.max(40, Math.min(600, body.y));
        bus.heading = headingDeg(bus.x, bus.y, nx, ny);
        bus.x = +nx.toFixed(1);
        bus.y = +ny.toFixed(1);
        const geo = xyToLatLng(bus.x, bus.y);
        bus.lat = geo.lat;
        bus.lng = geo.lng;
        bus.manualOverride = true;
        bus.gpsSource = 'manual';
      }

      if (body.speedKmh !== undefined && !Number.isNaN(Number(body.speedKmh))) {
        bus.speedKmh = Math.max(0, Math.min(110, Math.round(Number(body.speedKmh))));
      }
      if (body.manualOverride !== undefined) bus.manualOverride = Boolean(body.manualOverride);
      bus.lastUpdated = new Date().toISOString();
      scheduleSave();
      broadcast('tick', { buses: store.buses.map(enrichBus), sim: store.sim, serverTime: new Date().toISOString() });
      return sendJson(res, 200, enrichBus(bus));
    }

    // Simulation controls (Admin)
    if (pathname === '/api/sim/control' && method === 'POST') {
      if (!requireRole(req, res, ['admin'])) return;
      const body = await parseBody(req);
      if (body.running !== undefined) store.sim.running = Boolean(body.running);
      if (body.speedMultiplier !== undefined) {
        store.sim.speedMultiplier = Math.max(0.5, Math.min(6, Number(body.speedMultiplier) || 1));
      }
      if (body.action === 'release_overrides') {
        for (const b of store.buses) { b.manualOverride = false; b.gpsSource = 'sim'; }
        addEventLog('sim', 'Released all manual driver overrides back to auto-tracking.');
      }
      if (body.action === 'simulate_delay') {
        const target = store.buses.find((b) => b.status === 'on_route');
        if (target) {
          target.status = 'delayed';
          target.delayMin = 8;
          target.speedKmh = 14;
          target.note = 'Simulated traffic congestion delay';
          addEventLog('delay', `Simulated +8 min delay on ${target.id}.`);
        }
      }
      if (body.action === 'clear_incidents') {
        for (const b of store.buses) {
          if (b.status === 'delayed' || b.status === 'emergency') {
            b.status = 'on_route';
            b.delayMin = 0;
            b.speedKmh = 33;
            b.note = 'Cleared — running on schedule';
          }
        }
        store.alerts = store.alerts.filter((a) => a.severity === 'info');
        addEventLog('sim', 'Cleared all simulated delays and emergency flags.');
      }
      if (body.action === 'reset_data') {
        const fresh = createSeedData();
        migrateGeoCoords(fresh);
        Object.assign(store, fresh);
        saveStore(store);
        addEventLog('sim', 'System reset to default campus dataset.');
      }
      scheduleSave();
      broadcast('snapshot', buildPublicSnapshot());
      return sendJson(res, 200, { sim: store.sim, buses: store.buses.map(enrichBus) });
    }

    return sendJson(res, 404, { error: 'API endpoint not found' });
  } catch (err) {
    console.error('API Error:', err);
    return sendJson(res, 400, { error: err.message || 'Bad request' });
  }
}

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (parsedUrl.pathname.startsWith('/api/')) {
    return handleApi(req, res, parsedUrl);
  }
  return serveStatic(parsedUrl.pathname, res);
});

server.listen(PORT, () => {
  console.log(`\n  CampusTransit — College Bus Tracking System`);
  console.log(`  Server running at: http://localhost:${PORT}`);
  
});
