/* ============================================================
   Driver Panel Logic (Password Login + Live Browser GPS Sharing)
   ============================================================ */

const loginCard = document.getElementById("loginCard");
const dashboardCard = document.getElementById("dashboardCard");
const loginForm = document.getElementById("loginForm");
const passwordInput = document.getElementById("driverPassword");
const loginError = document.getElementById("loginError");
const logoutBtn = document.getElementById("logoutBtn");
const modeBanner = document.getElementById("modeBanner");

const busSelect = document.getElementById("driverBusSelect");
const startBtn = document.getElementById("startTripBtn");
const stopBtn = document.getElementById("stopTripBtn");
const tripStateBadge = document.getElementById("tripStateBadge");
const gpsInfoEl = document.getElementById("gpsInfo");
const lastSentEl = document.getElementById("lastSentInfo");
const statusButtons = document.querySelectorAll(".status-choice");

let buses = [];
let watchId = null;
let currentStatus = "On Time";
let activeBusId = null;
let lastPushTime = 0;

let driverMap = null;
let driverMarker = null;

modeBanner.textContent = getModeLabel();

function initDriverMap() {
  if (driverMap) return;
  driverMap = L.map("driverMap").setView([DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], 12);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(driverMap);
}

function showDashboard() {
  loginCard.style.display = "none";
  dashboardCard.style.display = "block";
  initDriverMap();
  setTimeout(() => driverMap.invalidateSize(), 150);
}

// Keep driver logged in during this browser tab session
if (sessionStorage.getItem("cbts_driver_auth") === "1") {
  showDashboard();
}

loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (passwordInput.value === DRIVER_PASSWORD) {
    sessionStorage.setItem("cbts_driver_auth", "1");
    loginError.style.display = "none";
    showDashboard();
  } else {
          loginError.textContent = "Incorrect password.";
        loginError.style.display = "block"; 
  }
});

logoutBtn.addEventListener("click", () => {
  stopTrip();
  sessionStorage.removeItem("cbts_driver_auth");
  dashboardCard.style.display = "none";
  loginCard.style.display = "block";
  passwordInput.value = "";
});

// Populate bus selector dropdown
subscribeBuses((list) => {
  buses = list;
  const current = busSelect.value;
  busSelect.innerHTML = "";
  buses.forEach((b) => {
    const opt = document.createElement("option");
    opt.value = b.id;
    opt.textContent = `${b.number} — ${b.routeName}`;
    busSelect.appendChild(opt);
  });
  if (current) busSelect.value = current;
});

function updateStatusButtonsUI() {
  statusButtons.forEach((btn) => {
    btn.classList.remove("active-ontime", "active-delayed", "active-breakdown");
    const st = btn.dataset.status;
    if (st === currentStatus) {
      if (st === "On Time") btn.classList.add("active-ontime");
      if (st === "Delayed") btn.classList.add("active-delayed");
      if (st === "Breakdown") btn.classList.add("active-breakdown");
    }
  });
}

statusButtons.forEach((btn) => {
  btn.addEventListener("click", async () => {
    currentStatus = btn.dataset.status;
    updateStatusButtonsUI();
    if (activeBusId) {
      const live = getLocalLive()[activeBusId] || {};
      await updateLiveLocation(activeBusId, {
        active: true,
        lat: live.lat || DEFAULT_CENTER.lat,
        lng: live.lng || DEFAULT_CENTER.lng,
        status: currentStatus
      });
      lastSentEl.textContent = `Status updated to "${currentStatus}" at ${new Date().toLocaleTimeString()}`;
    }
  });
});

function updateDriverMarker(lat, lng) {
  if (!driverMap) return;
  const icon = L.divIcon({
    className: "",
    html: '<div class="bus-marker-icon">&#128652;</div>',
    iconSize: [38, 38],
    iconAnchor: [19, 19]
  });
  if (!driverMarker) {
    driverMarker = L.marker([lat, lng], { icon }).addTo(driverMap);
    driverMap.setView([lat, lng], 14);
  } else {
    driverMarker.setLatLng([lat, lng]);
    driverMap.panTo([lat, lng]);
  }
}

function sendPosition(busId, lat, lng) {
  updateDriverMarker(lat, lng);
  gpsInfoEl.textContent = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  updateLiveLocation(busId, {
    active: true,
    lat,
    lng,
    status: currentStatus
  });
  lastSentEl.textContent = `Shared at ${new Date().toLocaleTimeString()}`;
}

function startTrip() {
  const busId = busSelect.value;
  if (!busId) return alert("Please select a bus first.");

  if (!navigator.geolocation) {
    alert("Geolocation is not supported by this browser.");
    return;
  }

  activeBusId = busId;
  tripStateBadge.textContent = "Sharing Live GPS";
  tripStateBadge.className = "badge badge-running";
  startBtn.disabled = true;
  stopBtn.disabled = false;
  busSelect.disabled = true;

  // Throttle updates to every ~3.5 seconds as requested
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const now = Date.now();
      if (now - lastPushTime < 3500 && lastPushTime !== 0) return;
      lastPushTime = now;
      sendPosition(activeBusId, pos.coords.latitude, pos.coords.longitude);
    },
    (err) => {
      gpsInfoEl.textContent = "GPS error: " + err.message;
      console.error(err);
    },
    { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
  );
}

async function stopTrip() {
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  if (activeBusId) {
    await updateLiveLocation(activeBusId, {
      active: false,
      status: "Not Started"
    });
    activeBusId = null;
  }
  lastPushTime = 0;
  tripStateBadge.textContent = "Not Sharing";
  tripStateBadge.className = "badge badge-stopped";
  startBtn.disabled = false;
  stopBtn.disabled = true;
  busSelect.disabled = false;
  lastSentEl.textContent = "Trip stopped.";
}

startBtn.addEventListener("click", startTrip);
stopBtn.addEventListener("click", stopTrip);
updateStatusButtonsUI();
