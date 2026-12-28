/* ============================================================
   Student Live Tracking Logic (No Login Required)
   ============================================================ */

let allBuses = [];
let liveMap = {};
let selectedBusId = null;
let selectedStopName = null;

// Leaflet map references
let map = null;
let busMarker = null;
let routePolyline = null;
let stopLayer = null;
let lastBusCoords = null;
let animFrame = null;

const modeBanner = document.getElementById("modeBanner");
const searchInput = document.getElementById("stopSearch");
const busListEl = document.getElementById("busList");
const selectedTitleEl = document.getElementById("selectedBusTitle");
const selectedStatusEl = document.getElementById("selectedBusStatus");
const notStartedBox = document.getElementById("notStartedBox");
const infoUpdatedEl = document.getElementById("infoUpdated");
const infoNearestEl = document.getElementById("infoNearest");
const infoDistanceEl = document.getElementById("infoDistance");
const infoEtaEl = document.getElementById("infoEta");
const stopsListEl = document.getElementById("stopsList");
const stopHintEl = document.getElementById("stopHint");

modeBanner.textContent = getModeLabel();

// Initialize Leaflet map with OpenStreetMap (free, no API key)
function initMap() {
  map = L.map("studentMap").setView([DEFAULT_CENTER.lat, DEFAULT_CENTER.lng], 11);
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
    attribution: "&copy; OpenStreetMap contributors"
  }).addTo(map);
  stopLayer = L.layerGroup().addTo(map);
}

// Create a custom bus marker icon using DivIcon
function createBusIcon() {
  return L.divIcon({
    className: "",
    html: '<div class="bus-marker-icon" title="Live Bus">&#128652;</div>',
    iconSize: [38, 38],
    iconAnchor: [19, 19]
  });
}

// Smoothly glide the bus marker from its previous position to the new GPS point
function animateMarkerTo(targetLat, targetLng) {
  if (!busMarker) {
    busMarker = L.marker([targetLat, targetLng], { icon: createBusIcon() }).addTo(map);
    lastBusCoords = { lat: targetLat, lng: targetLng };
    return;
  }

  if (animFrame) cancelAnimationFrame(animFrame);
  const startLat = lastBusCoords.lat;
  const startLng = lastBusCoords.lng;
  const startTime = performance.now();
  const duration = 800; // ms

  function step(now) {
    const progress = Math.min(1, (now - startTime) / duration);
    const lat = startLat + (targetLat - startLat) * progress;
    const lng = startLng + (targetLng - startLng) * progress;
    busMarker.setLatLng([lat, lng]);
    if (progress < 1) {
      animFrame = requestAnimationFrame(step);
    } else {
      lastBusCoords = { lat: targetLat, lng: targetLng };
    }
  }
  animFrame = requestAnimationFrame(step);
}

let unsubscribeSelectedBus = null;

function listenToSelectedBus(busId) {
  if (unsubscribeSelectedBus) {
    unsubscribeSelectedBus();
    unsubscribeSelectedBus = null;
  }
  if (!busId) return;
  unsubscribeSelectedBus = subscribeLiveBus(busId, (data) => {
    if (data) {
      liveMap[busId] = data;
    }
    renderBusList();
    renderSelectedBus(false);
  });
}

function getStatusBadge(live) {
  if (!live || !live.active || live.status === "Not Started") {
    return { text: "Not Started", cls: "badge-stopped" };
  }
  if (live.status === "Delayed") return { text: "Delayed", cls: "badge-delayed" };
  if (live.status === "Breakdown") return { text: "Breakdown", cls: "badge-breakdown" };
  if (live.status === "Stopped") return { text: "Stopped", cls: "badge-stopped" };
  return { text: "Running", cls: "badge-running" };
}

function renderBusList() {
  const query = searchInput.value.trim().toLowerCase();
  const filtered = allBuses.filter((bus) => {
    if (!query) return true;
    const inHeader = `${bus.number} ${bus.routeName}`.toLowerCase().includes(query);
    const inStops = (bus.stops || []).some((s) => s.toLowerCase().includes(query));
    return inHeader || inStops;
  });

  busListEl.innerHTML = "";
  if (filtered.length === 0) {
    busListEl.innerHTML =
      '<div class="bus-item-sub" style="padding:10px;">No bus found for this stop or number.</div>';
    return;
  }

  filtered.forEach((bus) => {
    const live = liveMap[bus.id];
    const badge = getStatusBadge(live);
    const matchedStop = query
      ? (bus.stops || []).find((s) => s.toLowerCase().includes(query))
      : null;

    const btn = document.createElement("button");
    btn.className = "bus-item" + (bus.id === selectedBusId ? " active" : "");
    btn.innerHTML = `
      <div>
        <div class="bus-item-title">${bus.number} &mdash; ${bus.routeName}</div>
        <div class="bus-item-sub">${
          matchedStop ? `Matches stop: <strong>${matchedStop}</strong>` : `${(bus.stops || []).length} stops`
        }</div>
      </div>
      <span class="badge ${badge.cls}">${badge.text}</span>
    `;
    btn.addEventListener("click", () => {
      selectedBusId = bus.id;
      if (matchedStop) selectedStopName = matchedStop;
      else selectedStopName = null;
      listenToSelectedBus(selectedBusId);
      renderBusList();
      renderSelectedBus(true);
    });
    busListEl.appendChild(btn);
  });
}

function renderSelectedBus(fitMap = false) {
  const bus = allBuses.find((b) => b.id === selectedBusId);
  if (!bus) return;

  const live = liveMap[bus.id];
  const badge = getStatusBadge(live);
  const stopCoords = buildStopCoords(bus);

  selectedTitleEl.textContent = `${bus.number} — ${bus.routeName}`;
  selectedStatusEl.textContent = badge.text;
  selectedStatusEl.className = `badge ${badge.cls}`;

  // Draw route polyline and stop pins
  stopLayer.clearLayers();
  if (routePolyline) map.removeLayer(routePolyline);

  const latLngs = stopCoords.map((s) => [s.lat, s.lng]);
  routePolyline = L.polyline(latLngs, { color: "#1565c0", weight: 4, opacity: 0.75 }).addTo(map);

  let nearestIdx = -1;
  let nearestDist = Infinity;

  if (live && live.active && typeof live.lat === "number" && typeof live.lng === "number") {
    notStartedBox.style.display = "none";
    animateMarkerTo(live.lat, live.lng);
    busMarker.bindPopup(`<b>${bus.number} (${bus.routeName})</b><br>Status: ${badge.text}`);

    stopCoords.forEach((sc, idx) => {
      const d = haversineKm(live.lat, live.lng, sc.lat, sc.lng);
      if (d < nearestDist) {
        nearestDist = d;
        nearestIdx = idx;
      }
    });

    infoUpdatedEl.textContent = formatSecondsAgo(live.updatedAt);
    infoNearestEl.textContent = nearestIdx >= 0 ? stopCoords[nearestIdx].name : "—";

    // Target stop for Distance/ETA: user-clicked stop, else nearest stop
    const targetStop =
      stopCoords.find((s) => s.name === selectedStopName) ||
      (nearestIdx >= 0 ? stopCoords[nearestIdx] : null);

    if (targetStop) {
      const distKm = haversineKm(live.lat, live.lng, targetStop.lat, targetStop.lng);
      const etaMin = Math.max(1, Math.round((distKm / 30) * 60)); // avg 30 km/h
      infoDistanceEl.textContent = `${distKm.toFixed(1)} km`;
      infoEtaEl.textContent = `~${etaMin} min`;
      stopHintEl.textContent = `Showing approximate distance/ETA to: ${targetStop.name}`;
    } else {
      infoDistanceEl.textContent = "—";
      infoEtaEl.textContent = "—";
    }
  } else {
    notStartedBox.style.display = "block";
    if (busMarker) {
      map.removeLayer(busMarker);
      busMarker = null;
      lastBusCoords = null;
    }
    infoUpdatedEl.textContent = "Not live";
    infoNearestEl.textContent = "—";
    infoDistanceEl.textContent = "—";
    infoEtaEl.textContent = "—";
    stopHintEl.textContent = "Tap any stop below to track distance/ETA once the bus starts.";
  }

  // Add small pins for each stop
  stopCoords.forEach((sc, idx) => {
    const isNearest = idx === nearestIdx;
    const circle = L.circleMarker([sc.lat, sc.lng], {
      radius: isNearest ? 8 : 5,
      color: isNearest ? "#1b8a4b" : "#1565c0",
      fillColor: isNearest ? "#1b8a4b" : "#ffffff",
      fillOpacity: 1,
      weight: 2.5
    }).bindPopup(`<b>${idx + 1}. ${sc.name}</b>${isNearest ? "<br>(Nearest to bus)" : ""}`);
    stopLayer.addLayer(circle);
  });

  if (fitMap && latLngs.length > 0) {
    map.fitBounds(routePolyline.getBounds(), { padding: [28, 28] });
  }

  // Render ordered stops list
  stopsListEl.innerHTML = "";
  stopCoords.forEach((sc, idx) => {
    const li = document.createElement("li");
    li.className = "stop-row";
    if (idx === nearestIdx) li.classList.add("nearest");
    if (sc.name === selectedStopName) li.classList.add("selected-stop");

    li.innerHTML = `
      <span class="stop-name">${idx + 1}. ${sc.name}</span>
      ${idx === nearestIdx ? '<span class="stop-tag">NEAREST</span>' : ""}
    `;
    li.addEventListener("click", () => {
      selectedStopName = sc.name;
      renderSelectedBus(false);
    });
    stopsListEl.appendChild(li);
  });
}

// Live refresh for "Last updated X seconds ago" every 1 second
setInterval(() => {
  if (!selectedBusId) return;
  const live = liveMap[selectedBusId];
  if (live && live.active) {
    infoUpdatedEl.textContent = formatSecondsAgo(live.updatedAt);
  }
}, 1000);

searchInput.addEventListener("input", renderBusList);

initMap();

subscribeBuses((buses) => {
  allBuses = buses;
  if (!selectedBusId && buses.length > 0) {
    selectedBusId = buses[0].id;
    listenToSelectedBus(selectedBusId);
  }
  renderBusList();
  renderSelectedBus(true);
});

subscribeLiveAll((live) => {
  liveMap = live;
  renderBusList();
  renderSelectedBus(false);
});
