(() => {
  'use strict';

  // --- Application State ---
  const state = {
    view: 'live',
    sideTab: 'buses',
    adminTab: 'overview',
    routeFilter: 'all',
    searchQuery: '',
    scheduleRouteFilter: 'all',
    scheduleSearchQuery: '',
    alertSeverityFilter: 'all',
    stops: [],
    routes: [],
    drivers: [],
    buses: [],
    alerts: [],
    eventLogs: [],
    sim: { running: true, speedMultiplier: 1 },
    selected: null, // { type: 'bus'|'stop', id: string }
    pinnedStops: JSON.parse(localStorage.getItem('ct_pinned_stops') || '["STP-PAL-COLLEGE","STP-GARGOTI"]'),
    arrivalAlerts: new Set(JSON.parse(localStorage.getItem('ct_arrival_alerts') || '[]')),
    notifiedStops: new Set(),
    dismissedAlertId: null,
    driverAuth: JSON.parse(sessionStorage.getItem('ct_driver_auth') || 'null'),
    adminAuth: JSON.parse(sessionStorage.getItem('ct_admin_auth') || 'null'),
    gpsWatchId: null,
    gpsStatus: null, // { lat, lng, accuracy, speedKmh, ts }
    wakeLock: null,
    mapMode: localStorage.getItem('ct_map_mode') || 'leaflet',
    leaflet: { map: null, tileLayer: null, routesLayer: null, stopsLayer: null, busMarkers: new Map(), fitted: false },
    map: { scale: 1, tx: 0, ty: 0, dragging: false, startX: 0, startY: 0 }
  };

  // --- DOM Helpers ---
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  }

  function formatStatus(status) {
    const map = {
      on_route: 'On Time',
      boarding: 'Boarding',
      delayed: 'Delayed',
      idle: 'Idle',
      emergency: 'SOS'
    };
    return map[status] || status;
  }

  function statusColor(status) {
    if (status === 'emergency') return '#dc2626';
    if (status === 'delayed') return '#d97706';
    if (status === 'boarding') return '#2563eb';
    if (status === 'idle') return '#64748b';
    return '#059669';
  }

  function occupancyColor(pct) {
    if (pct >= 85) return '#dc2626';
    if (pct >= 60) return '#d97706';
    return '#059669';
  }

  function timeAgo(iso) {
    const sec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (sec < 60) return `${sec}s ago`;
    const min = Math.floor(sec / 60);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    return `${hr}h ago`;
  }

  function toast(message, type = 'info') {
    const stack = $('#toastStack');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, 3600);
  }

  async function api(url, opts = {}, authType = null) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (authType === 'admin' && state.adminAuth?.token) headers.Authorization = `Bearer ${state.adminAuth.token}`;
    if (authType === 'driver' && state.driverAuth?.token) headers.Authorization = `Bearer ${state.driverAuth.token}`;
    const res = await fetch(url, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  function getStop(id) { return state.stops.find((s) => s.id === id); }
  function getRoute(id) { return state.routes.find((r) => r.id === id); }
  function getBus(id) { return state.buses.find((b) => b.id === id); }

  function getArrivalsForStop(stopId) {
    const arrivals = [];
    for (const bus of state.buses) {
      if (bus.status === 'idle') continue;
      const hit = (bus.upcomingStops || []).find((u) => u.stopId === stopId);
      if (hit) {
        arrivals.push({ bus, etaMin: hit.etaMin });
      }
    }
    return arrivals.sort((a, b) => a.etaMin - b.etaMin);
  }

  // --- Theme & Clock ---
  function initTheme() {
    const saved = localStorage.getItem('ct_theme') || 'light';
    document.documentElement.setAttribute('data-theme', saved);
    updateThemeIcon(saved);
    $('#themeToggle').addEventListener('click', () => {
      const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      localStorage.setItem('ct_theme', next);
      updateThemeIcon(next);
      updateLeafletTiles();
    });
  }

  function updateThemeIcon(theme) {
    const icon = $('#themeIcon');
    if (theme === 'dark') {
      icon.innerHTML = '<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>';
    } else {
      icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>';
    }
  }

  function startClock() {
    const tick = () => {
      $('#liveClock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    };
    tick();
    setInterval(tick, 1000);
  }

  // --- Map Pan & Zoom ---
  function applyMapTransform() {
    const g = $('#mapWorld');
    g.setAttribute('transform', `translate(${state.map.tx} ${state.map.ty}) scale(${state.map.scale})`);
  }

  function zoomMap(factor, cx = 500, cy = 320) {
    const oldScale = state.map.scale;
    const newScale = Math.max(0.75, Math.min(3.2, oldScale * factor));
    const ratio = newScale / oldScale;
    state.map.tx = cx - (cx - state.map.tx) * ratio;
    state.map.ty = cy - (cy - state.map.ty) * ratio;
    state.map.scale = newScale;
    applyMapTransform();
  }

  function focusPoint(x, y, targetScale = 1.65) {
    state.map.scale = targetScale;
    state.map.tx = 500 - x * targetScale;
    state.map.ty = 320 - y * targetScale;
    applyMapTransform();
  }

  function focusEntity(entity, zoomLevel = 15) {
    if (!entity) return;
    if (state.mapMode === 'leaflet' && state.leaflet.map && typeof entity.lat === 'number' && typeof entity.lng === 'number') {
      state.leaflet.map.flyTo([entity.lat, entity.lng], zoomLevel, { duration: 0.7 });
    } else if (typeof entity.x === 'number' && typeof entity.y === 'number') {
      focusPoint(entity.x, entity.y, 1.65);
    }
  }

  // --- Leaflet OpenStreetMap Engine ---
  function initLeaflet() {
    if (typeof window.L === 'undefined') {
      state.mapMode = 'svg';
      $('#modeLeafletBtn').disabled = true;
      $('#modeLeafletBtn').title = 'OpenStreetMap requires internet connection';
      applyMapMode();
      return;
    }
    const container = $('#leafletMap');
    if (!container || state.leaflet.map) return;
    const map = L.map(container, {
      center: [16.308487, 74.176828],
      zoom: 12,
      zoomControl: false
    });
    map.on('click', () => {
      if (state.selected) {
        state.selected = null;
        renderInspector();
        renderRoutesAndStops();
        renderBusesOnMap();
        renderSidebarList();
      }
    });
    state.leaflet.map = map;
    state.leaflet.routesLayer = L.layerGroup().addTo(map);
    state.leaflet.stopsLayer = L.layerGroup().addTo(map);
    updateLeafletTiles();
    applyMapMode();
  }

  function updateLeafletTiles() {
    if (!state.leaflet.map || typeof window.L === 'undefined') return;
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const url = dark
      ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
      : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
    const attr = dark
      ? '&copy; OpenStreetMap &copy; CARTO'
      : '&copy; OpenStreetMap contributors';
    if (state.leaflet.tileLayer) {
      state.leaflet.map.removeLayer(state.leaflet.tileLayer);
    }
    state.leaflet.tileLayer = L.tileLayer(url, { maxZoom: 19, attribution: attr }).addTo(state.leaflet.map);
  }

  function applyMapMode() {
    const isLeaflet = state.mapMode === 'leaflet' && Boolean(state.leaflet.map);
    $('#leafletMap').classList.toggle('hidden', !isLeaflet);
    $('#leafletControls').classList.toggle('hidden', !isLeaflet);
    $('#sharedLegend').classList.toggle('hidden', !isLeaflet);
    $('#mapViewport').classList.toggle('hidden', isLeaflet);
    $('#modeLeafletBtn').classList.toggle('active', isLeaflet);
    $('#modeSvgBtn').classList.toggle('active', !isLeaflet);
    if (isLeaflet) {
      setTimeout(() => {
        state.leaflet.map.invalidateSize();
        if (!state.leaflet.fitted && state.stops.length) {
          fitLeafletAll();
        }
      }, 80);
    }
  }

  function fitLeafletAll() {
    if (!state.leaflet.map || !state.stops.length) return;
    const coords = state.stops.filter((s) => typeof s.lat === 'number' && typeof s.lng === 'number').map((s) => [s.lat, s.lng]);
    if (!coords.length) return;
    state.leaflet.map.fitBounds(coords, { padding: [46, 46] });
    state.leaflet.fitted = true;
  }

  function renderLeafletRoutesAndStops() {
    if (!state.leaflet.map || !state.leaflet.routesLayer) return;
    state.leaflet.routesLayer.clearLayers();
    state.leaflet.stopsLayer.clearLayers();

    for (const route of state.routes) {
      const pts = Array.isArray(route.roadPath) && route.roadPath.length >= 2
        ? route.roadPath
        : route.stopIds
            .map(getStop)
            .filter((s) => s && typeof s.lat === 'number' && typeof s.lng === 'number')
            .map((s) => [s.lat, s.lng]);
      if (pts.length < 2) continue;
      const active = state.routeFilter === 'all' || state.routeFilter === route.id;

      L.polyline(pts, {
        color: '#ffffff',
        weight: active ? (state.routeFilter === 'all' ? 5 : 8) : 2.5,
        opacity: active ? 0.5 : 0.08
      }).addTo(state.leaflet.routesLayer);

      L.polyline(pts, {
        color: route.color,
        weight: active ? (state.routeFilter === 'all' ? 3 : 5) : 2,
        opacity: active ? (state.routeFilter === 'all' ? 0.72 : 0.96) : 0.14
      }).addTo(state.leaflet.routesLayer);
    }

    const stopRouteMap = {};
    for (const r of state.routes) {
      for (const sid of r.stopIds) {
        if (!stopRouteMap[sid]) stopRouteMap[sid] = [];
        stopRouteMap[sid].push(r);
      }
    }

    // When viewing ALL routes, show only clean hub stops (Pal Campus, Gargoti, and route start towns)
    // so all 18 real road corridors look crisp and uncluttered; when filtering ONE route, show all its stops
    const routeStarts = new Set(state.routes.map((r) => r.stopIds[0]));

    for (const stop of state.stops) {
      if (typeof stop.lat !== 'number' || typeof stop.lng !== 'number') continue;
      const serving = stopRouteMap[stop.id] || [];
      const isCampus = stop.id === 'STP-PAL-COLLEGE';
      const isHub = isCampus || stop.id === 'STP-GARGOTI' || routeStarts.has(stop.id);
      const isSelected = state.selected?.type === 'stop' && state.selected.id === stop.id;
      const visible = state.routeFilter === 'all' ? (isHub || isSelected) : serving.some((r) => r.id === state.routeFilter);
      if (!visible) continue;
      const primaryColor = serving[0]?.color || '#64748b';
      const marker = L.circleMarker([stop.lat, stop.lng], {
        radius: isCampus ? 9 : (isSelected ? 8 : (isHub ? 5.5 : 3.5)),
        fillColor: isCampus ? '#2563eb' : '#ffffff',
        fillOpacity: 1,
        color: isCampus ? '#ffffff' : (isSelected ? '#0f172a' : primaryColor),
        weight: isCampus ? 3 : (isSelected ? 3.5 : 2.2),
        opacity: 1
      });
      marker.bindTooltip(stop.name, { direction: 'top', offset: [0, -6], className: 'l-stop-label' });
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        selectItem('stop', stop.id);
      });
      marker.addTo(state.leaflet.stopsLayer);
    }
  }

  function buildBusDivIcon(bus, isSelected) {
    const bg = bus.status === 'emergency' ? '#dc2626' : bus.routeColor;
    const bearing = bus.bearing ?? ((bus.heading || 0) + 90);
    const code = esc(bus.id.replace('BUS-', 'B'));
    const html = `
      <div class="l-bus-pin ${isSelected ? 'selected' : ''} ${bus.status === 'emergency' ? 'sos' : ''}" style="color:${esc(bg)}">
        <div class="l-bus-ring"></div>
        <div class="l-bus-arrow" style="border-bottom-color:${esc(bg)};transform:translateX(-5px) rotate(${bearing}deg)"></div>
        <div class="l-bus-circle" style="background:${esc(bg)}">${code}</div>
        <div class="l-bus-status-dot" style="background:${statusColor(bus.status)}"></div>
      </div>`;
    return L.divIcon({
      className: 'leaflet-bus-marker-wrap',
      html,
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });
  }

  function renderLeafletBuses() {
    if (!state.leaflet.map) return;
    const activeIds = new Set();
    for (const bus of state.buses) {
      if (typeof bus.lat !== 'number' || typeof bus.lng !== 'number') continue;
      activeIds.add(bus.id);
      const visible = state.routeFilter === 'all' || bus.routeId === state.routeFilter;
      const isSelected = state.selected?.type === 'bus' && state.selected.id === bus.id;
      const icon = buildBusDivIcon(bus, isSelected);
      let marker = state.leaflet.busMarkers.get(bus.id);
      if (!marker) {
        marker = L.marker([bus.lat, bus.lng], { icon, opacity: visible ? 1 : 0.2, zIndexOffset: isSelected ? 500 : 100 });
        marker.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          selectItem('bus', bus.id);
        });
        marker.addTo(state.leaflet.map);
        state.leaflet.busMarkers.set(bus.id, marker);
      } else {
        marker.setLatLng([bus.lat, bus.lng]);
        marker.setIcon(icon);
        marker.setOpacity(visible ? 1 : 0.2);
        marker.setZIndexOffset(isSelected ? 500 : 100);
      }
    }
    for (const [id, marker] of state.leaflet.busMarkers.entries()) {
      if (!activeIds.has(id)) {
        state.leaflet.map.removeLayer(marker);
        state.leaflet.busMarkers.delete(id);
      }
    }
  }

  function initMapControls() {
    const vp = $('#mapViewport');
    $('#zoomInBtn').addEventListener('click', () => zoomMap(1.25));
    $('#zoomOutBtn').addEventListener('click', () => zoomMap(0.8));
    $('#fitMapBtn').addEventListener('click', () => {
      state.map.scale = 1; state.map.tx = 0; state.map.ty = 0;
      applyMapTransform();
    });
    $('#centerCampusBtn').addEventListener('click', () => focusPoint(545, 320, 1.85));

    // Leaflet floating controls & mode switcher
    $('#lZoomInBtn').addEventListener('click', () => state.leaflet.map?.zoomIn());
    $('#lZoomOutBtn').addEventListener('click', () => state.leaflet.map?.zoomOut());
    $('#lFitBtn').addEventListener('click', () => fitLeafletAll());
    $('#lCenterCampusBtn').addEventListener('click', () => state.leaflet.map?.flyTo([16.308487, 74.176828], 16, { duration: 0.7 }));
    $('#modeLeafletBtn').addEventListener('click', () => {
      if (!state.leaflet.map) initLeaflet();
      if (!state.leaflet.map) return;
      state.mapMode = 'leaflet';
      localStorage.setItem('ct_map_mode', 'leaflet');
      applyMapMode();
      renderLeafletRoutesAndStops();
      renderLeafletBuses();
    });
    $('#modeSvgBtn').addEventListener('click', () => {
      state.mapMode = 'svg';
      localStorage.setItem('ct_map_mode', 'svg');
      applyMapMode();
      renderRoutesAndStops();
      renderBusesOnMap();
    });

    vp.addEventListener('wheel', (e) => {
      e.preventDefault();
      zoomMap(e.deltaY < 0 ? 1.12 : 0.9);
    }, { passive: false });

    vp.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.bus-marker') || e.target.closest('.stop-marker')) return;
      state.map.dragging = true;
      state.map.startX = e.clientX;
      state.map.startY = e.clientY;
      state.map.origTx = state.map.tx;
      state.map.origTy = state.map.ty;
    });
    window.addEventListener('pointermove', (e) => {
      if (!state.map.dragging) return;
      const rect = $('#transitMap').getBoundingClientRect();
      const sx = 1000 / Math.max(1, rect.width);
      const sy = 640 / Math.max(1, rect.height);
      state.map.tx = state.map.origTx + (e.clientX - state.map.startX) * sx;
      state.map.ty = state.map.origTy + (e.clientY - state.map.startY) * sy;
      applyMapTransform();
    });
    window.addEventListener('pointerup', () => { state.map.dragging = false; });
  }

  // --- SVG Map Rendering ---
  function renderRoutesAndStops() {
    const layerRoutes = $('#layerRoutes');
    const layerStops = $('#layerStops');
    layerRoutes.innerHTML = '';
    layerStops.innerHTML = '';

    // Route polylines (prefer real OSRM driving roadPath when available)
    for (const route of state.routes) {
      let pts = [];
      if (Array.isArray(route.roadPath) && route.roadPath.length >= 2) {
        // Project roadPath lat/lng onto SVG space using the same Kolhapur GEO_REF
        pts = route.roadPath.map(([lat, lng]) => ({
          x: Math.max(25, Math.min(975, ((lng - 73.950) / (74.420 - 73.950)) * 1000)),
          y: Math.max(25, Math.min(615, ((16.755 - lat) / (16.755 - 16.085)) * 640))
        }));
      } else {
        pts = route.stopIds.map(getStop).filter(Boolean);
      }
      if (pts.length < 2) continue;
      const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x} ${p.y}`).join(' ');
      const active = state.routeFilter === 'all' || state.routeFilter === route.id;

      // Subtle casing
      layerRoutes.appendChild(svgEl('path', {
        d, class: 'route-line',
        stroke: '#ffffff', 'stroke-width': active ? 5 : 2,
        opacity: active ? 0.45 : 0.06
      }));

      // Main colored corridor
      layerRoutes.appendChild(svgEl('path', {
        d, class: 'route-line',
        stroke: route.color, 'stroke-width': active ? (state.routeFilter === 'all' ? 2.6 : 4.5) : 1.8,
        opacity: active ? (state.routeFilter === 'all' ? 0.65 : 0.95) : 0.1
      }));
    }

    // Stop markers
    const stopRouteMap = {};
    for (const r of state.routes) {
      for (const sid of r.stopIds) {
        if (!stopRouteMap[sid]) stopRouteMap[sid] = [];
        stopRouteMap[sid].push(r);
      }
    }

    for (const stop of state.stops) {
      const serving = stopRouteMap[stop.id] || [];
      const visible = state.routeFilter === 'all' || serving.some((r) => r.id === state.routeFilter);
      const primaryColor = serving[0]?.color || '#64748b';
      const isSelected = state.selected?.type === 'stop' && state.selected.id === stop.id;
      const g = svgEl('g', {
        class: 'stop-marker',
        opacity: visible ? 1 : 0.25,
        transform: `translate(${stop.x} ${stop.y})`
      });

      g.appendChild(svgEl('circle', {
        r: isSelected ? 7.5 : (stop.id === 'STP-PAL-COLLEGE' ? 8 : (serving.length > 2 ? 4.5 : 3)),
        class: 'stop-ring',
        stroke: isSelected ? '#0f172a' : primaryColor
      }));
      if (stop.id === 'STP-PAL-COLLEGE' || isSelected || (state.routeFilter !== 'all' && visible) || serving.length >= 6) {
        const label = svgEl('text', {
          x: 0, y: stop.y < 140 ? -10 : 14,
          class: 'stop-label', 'text-anchor': 'middle'
        });
        label.textContent = stop.name.length > 18 ? stop.code : stop.name;
        g.appendChild(label);
      }

      g.addEventListener('click', (e) => {
        e.stopPropagation();
        selectItem('stop', stop.id);
      });
      layerStops.appendChild(g);
    }
    renderLeafletRoutesAndStops();
  }

  function renderBusesOnMap() {
    const layer = $('#layerBuses');
    const existing = new Map();
    for (const node of Array.from(layer.children)) {
      existing.set(node.getAttribute('data-bus-id'), node);
    }

    const activeIds = new Set();
    for (const bus of state.buses) {
      activeIds.add(bus.id);
      const visible = state.routeFilter === 'all' || bus.routeId === state.routeFilter;
      const isSelected = state.selected?.type === 'bus' && state.selected.id === bus.id;
      const ringColor = bus.status === 'emergency' ? '#dc2626' : (bus.status === 'delayed' ? '#d97706' : bus.routeColor);

      let g = existing.get(bus.id);
      if (!g) {
        g = svgEl('g', { class: 'bus-marker', 'data-bus-id': bus.id });
        g.appendChild(svgEl('circle', { r: 17, class: 'bus-select-ring', stroke: ringColor }));
        const pulse = svgEl('circle', { r: 16, class: 'bus-sos-ring', fill: 'none', stroke: '#dc2626', 'stroke-width': 3, opacity: 0 });
        g.appendChild(pulse);
        const arrow = svgEl('path', {
          d: 'M 0 -20 L 5 -11 L -5 -11 Z',
          class: 'bus-heading-arrow',
          fill: bus.routeColor
        });
        g.appendChild(arrow);
        const body = svgEl('circle', {
          r: 13.5, class: 'bus-body',
          fill: bus.routeColor, stroke: '#ffffff', 'stroke-width': 2.5,
          filter: 'url(#busShadow)'
        });
        g.appendChild(body);
        const dot = svgEl('circle', {
          cx: 9.5, cy: -9.5, r: 4.5, class: 'bus-status-dot',
          stroke: '#ffffff', 'stroke-width': 1.5
        });
        g.appendChild(dot);
        const txt = svgEl('text', { x: 0, y: 0.5, class: 'bus-code-text' });
        txt.textContent = bus.id.replace('BUS-', 'B');
        g.appendChild(txt);

        g.setAttribute('transform', `translate(${bus.x} ${bus.y})`);
        g.addEventListener('click', (e) => {
          e.stopPropagation();
          selectItem('bus', bus.id);
        });
        layer.appendChild(g);
      }

      g.setAttribute('transform', `translate(${bus.x} ${bus.y})`);
      g.setAttribute('opacity', visible ? 1 : 0.18);
      g.classList.toggle('selected', isSelected);

      $('.bus-body', g).setAttribute('fill', bus.status === 'emergency' ? '#dc2626' : bus.routeColor);
      $('.bus-select-ring', g).setAttribute('stroke', ringColor);
      $('.bus-status-dot', g).setAttribute('fill', statusColor(bus.status));
      const arrow = $('.bus-heading-arrow', g);
      arrow.setAttribute('fill', bus.routeColor);
      arrow.setAttribute('transform', `rotate(${(bus.heading || 0) + 90})`);
      const sosRing = $('.bus-sos-ring', g);
      if (bus.status === 'emergency') {
        sosRing.setAttribute('opacity', 1);
        sosRing.classList.add('bus-pulse-sos');
      } else {
        sosRing.setAttribute('opacity', 0);
        sosRing.classList.remove('bus-pulse-sos');
      }
      $('.bus-code-text', g).textContent = bus.id.replace('BUS-', 'B');
    }

    // Remove deleted buses
    for (const [id, node] of existing.entries()) {
      if (!activeIds.has(id)) node.remove();
    }
    renderLeafletBuses();
  }

  // --- Sidebar Rendering ---
  function renderRouteChips() {
    const container = $('#routeFilterChips');
    const chips = [
      `<button class="chip ${state.routeFilter === 'all' ? 'active' : ''}" data-route="all">All Routes</button>`,
      ...state.routes.map((r) => `
        <button class="chip ${state.routeFilter === r.id ? 'active' : ''}" data-route="${esc(r.id)}">
          <span class="dot" style="background:${esc(r.color)}"></span>${esc(r.code)}
        </button>`)
    ];
    container.innerHTML = chips.join('');
    $$('.chip', container).forEach((btn) => {
      btn.addEventListener('click', () => {
        state.routeFilter = btn.dataset.route;
        renderRouteChips();
        renderRoutesAndStops();
        renderBusesOnMap();
        renderSidebarList();
        if (state.mapMode === 'leaflet' && state.leaflet.map) {
          if (state.routeFilter === 'all') {
            fitLeafletAll();
          } else {
            const rt = getRoute(state.routeFilter);
            const pts = (rt?.stopIds || []).map(getStop).filter((s) => s && typeof s.lat === 'number').map((s) => [s.lat, s.lng]);
            if (pts.length > 1) state.leaflet.map.fitBounds(pts, { padding: [48, 48] });
          }
        }
      });
    });
  }

  function renderMiniStats() {
    const active = state.buses.filter((b) => b.status !== 'idle').length;
    const delayed = state.buses.filter((b) => b.status === 'delayed').length;
    const sos = state.buses.filter((b) => b.status === 'emergency').length;
    const onTime = active ? Math.round(((active - delayed - sos) / active) * 100) : 100;
    $('#miniStats').innerHTML = `
      <div class="mini-stat"><div class="val" style="color:var(--primary)">${active}</div><div class="lbl">Active</div></div>
      <div class="mini-stat"><div class="val" style="color:var(--success)">${onTime}%</div><div class="lbl">On Time</div></div>
      <div class="mini-stat"><div class="val" style="color:${delayed + sos ? 'var(--warning)' : 'var(--text-muted)'}">${delayed + sos}</div><div class="lbl">Issues</div></div>
    `;
  }

  function renderSidebarList() {
    const container = $('#sidebarList');
    const q = state.searchQuery.trim().toLowerCase();

    if (state.sideTab === 'buses') {
      const filtered = state.buses.filter((b) => {
        if (state.routeFilter !== 'all' && b.routeId !== state.routeFilter) return false;
        if (!q) return true;
        return [b.id, b.label, b.routeName, b.routeCode, b.nextStopName, b.driverName]
          .some((f) => String(f || '').toLowerCase().includes(q));
      });

      if (!filtered.length) {
        container.innerHTML = `<div class="muted" style="text-align:center;padding:24px 12px;">No buses match your filter.</div>`;
        return;
      }

      container.innerHTML = filtered.map((b) => {
        const occPct = Math.round(((b.occupancy || 0) / Math.max(1, b.capacity)) * 100);
        const sel = state.selected?.type === 'bus' && state.selected.id === b.id;
        return `
          <div class="list-card ${sel ? 'selected' : ''}" data-bus-card="${esc(b.id)}">
            <div class="card-row">
              <div class="bus-title">
                <span class="route-pill" style="background:${esc(b.routeColor)}">${esc(b.routeCode)}</span>
                <span>${esc(b.label)}</span>
              </div>
              <span class="status-badge status-${esc(b.status)}">${esc(formatStatus(b.status))}</span>
            </div>
            <div class="card-meta">
              <span>Next: <strong>${esc(b.nextStopName || 'Terminus')}</strong></span>
              <span class="eta-tag">${b.nextEtaMin !== null ? (b.nextEtaMin === 0 ? 'Arriving' : `${b.nextEtaMin} min`) : '--'}</span>
            </div>
            <div class="card-meta">
              <span>${b.speedKmh} km/h &bull; ${b.occupancy}/${b.capacity} seats</span>
              <span>${esc(b.id)}</span>
            </div>
            <div class="occupancy-bar">
              <div class="occupancy-fill" style="width:${occPct}%;background:${occupancyColor(occPct)}"></div>
            </div>
          </div>`;
      }).join('');

      $$('[data-bus-card]', container).forEach((el) => {
        el.addEventListener('click', () => {
          const bus = getBus(el.dataset.busCard);
          selectItem('bus', el.dataset.busCard);
          focusEntity(bus, 15);
        });
      });
      return;
    }

    // Stops or Pinned Stops
    let stopList = state.stops;
    if (state.sideTab === 'pinned') {
      stopList = state.stops.filter((s) => state.pinnedStops.includes(s.id));
    } else if (state.routeFilter !== 'all') {
      const r = getRoute(state.routeFilter);
      if (r) stopList = state.stops.filter((s) => r.stopIds.includes(s.id));
    }
    if (q) {
      stopList = stopList.filter((s) =>
        [s.name, s.code, s.zone, s.landmarks].some((f) => String(f || '').toLowerCase().includes(q))
      );
    }

    if (!stopList.length) {
      container.innerHTML = `<div class="muted" style="text-align:center;padding:24px 12px;">${state.sideTab === 'pinned' ? 'No pinned stops yet. Click any stop on the map to pin it!' : 'No stops found.'}</div>`;
      return;
    }

    container.innerHTML = stopList.map((stop) => {
      const arrivals = getArrivalsForStop(stop.id);
      const next = arrivals[0];
      const sel = state.selected?.type === 'stop' && state.selected.id === stop.id;
      const isPinned = state.pinnedStops.includes(stop.id);
      return `
        <div class="list-card ${sel ? 'selected' : ''}" data-stop-card="${esc(stop.id)}">
          <div class="card-row">
            <div class="bus-title">
              <span>${isPinned ? '&#9733; ' : ''}${esc(stop.name)}</span>
            </div>
            <span class="eta-tag">${next ? (next.etaMin === 0 ? 'Now' : `${next.etaMin} min`) : '--'}</span>
          </div>
          <div class="card-meta">
            <span>${esc(stop.zone)} &bull; ${esc(stop.code)}</span>
            <span>${next ? `${esc(next.bus.routeCode)} &middot; ${esc(next.bus.id)}` : 'No active ETA'}</span>
          </div>
        </div>`;
    }).join('');

    $$('[data-stop-card]', container).forEach((el) => {
      el.addEventListener('click', () => {
        const st = getStop(el.dataset.stopCard);
        selectItem('stop', el.dataset.stopCard);
        focusEntity(st, 15);
      });
    });
  }

  // --- Inspector Drawer ---
  function selectItem(type, id) {
    state.selected = { type, id };
    renderRoutesAndStops();
    renderBusesOnMap();
    renderSidebarList();
    renderInspector();
  }

  function renderInspector() {
    const drawer = $('#inspectorDrawer');
    const content = $('#inspectorContent');
    if (!state.selected) {
      drawer.classList.add('hidden');
      return;
    }

    if (state.selected.type === 'bus') {
      const bus = getBus(state.selected.id);
      if (!bus) { state.selected = null; drawer.classList.add('hidden'); return; }
      const occPct = Math.round(((bus.occupancy || 0) / Math.max(1, bus.capacity)) * 100);
      drawer.classList.remove('hidden');
      content.innerHTML = `
        <div style="padding-right:30px;">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
            <span class="route-pill" style="background:${esc(bus.routeColor)}">${esc(bus.routeCode)} &middot; ${esc(bus.routeName)}</span>
            <span class="status-badge status-${esc(bus.status)}">${esc(formatStatus(bus.status))}</span>
          </div>
          <h2 style="font-size:18px;font-weight:800;">${esc(bus.label)}</h2>
          <div class="muted" style="font-size:12px;">${esc(bus.id)} &bull; ${esc(bus.brand || 'College Bus')} &bull; Bus No: ${esc(bus.busNo || bus.plate)}</div>
        </div>

        <div class="info-grid">
          <div class="info-box"><div class="k">Speed</div><div class="v">${bus.speedKmh} km/h</div></div>
          <div class="info-box"><div class="k">Next ETA</div><div class="v" style="color:var(--primary)">${bus.nextEtaMin !== null ? (bus.nextEtaMin === 0 ? 'Arriving' : `${bus.nextEtaMin} min`) : '--'}</div></div>
          <div class="info-box"><div class="k">Occupancy</div><div class="v">${bus.occupancy}/${bus.capacity} (${occPct}%)</div></div>
          <div class="info-box"><div class="k">Delay</div><div class="v" style="color:${bus.delayMin ? 'var(--warning)' : 'var(--success)'}">${bus.delayMin ? `+${bus.delayMin} min` : 'On Time'}</div></div>
        </div>

        <div class="occupancy-bar" style="height:8px;margin-top:10px;">
          <div class="occupancy-fill" style="width:${occPct}%;background:${occupancyColor(occPct)}"></div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;color:var(--text-muted);margin-top:7px;">
          <span>${bus.acEnabled ? 'AC Active' : 'Non-AC'} &bull; ${bus.wheelchairAccessible ? 'Accessible' : 'Standard'}</span>
          <span class="gps-source-tag ${bus.gpsSource === 'phone' ? 'phone' : ''}">${bus.gpsSource === 'phone' ? 'Live Phone GPS' : (bus.gpsSource === 'manual' ? 'Manual Pos' : 'Sim Feed')}</span>
        </div>
        ${typeof bus.lat === 'number' && typeof bus.lng === 'number' ? `<div style="font-size:11px;color:var(--text-muted);margin-top:4px;font-variant-numeric:tabular-nums;">GPS: ${bus.lat.toFixed(5)}, ${bus.lng.toFixed(5)}${bus.lastGps?.accuracy ? ` (&plusmn;${bus.lastGps.accuracy}m)` : ''}</div>` : ''}

        ${bus.note ? `<div class="drawer-section" style="font-size:12.5px;"><strong>Driver Note:</strong> ${esc(bus.note)}</div>` : ''}

        <div class="drawer-section">
          <div style="font-size:11px;font-weight:800;color:var(--text-muted);text-transform:uppercase;">Driver Info</div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:5px;">
            <div>
              <div style="font-weight:700;font-size:13.5px;">${esc(bus.driverName)}</div>
              <div class="muted" style="font-size:12px;">${esc(bus.driverPhone || 'No phone')}</div>
            </div>
            <button class="btn btn-secondary btn-sm" id="centerOnBusBtn">Center</button>
          </div>
        </div>

        <div class="drawer-section">
          <div style="font-size:11px;font-weight:800;color:var(--text-muted);text-transform:uppercase;">Upcoming Stops</div>
          <div class="timeline">
            ${(bus.upcomingStops || []).length ? bus.upcomingStops.map((u, idx) => `
              <div class="timeline-item ${idx === 0 ? 'next' : 'upcoming'}">
                <span style="font-weight:${idx === 0 ? 700 : 500};cursor:pointer;" data-jump-stop="${esc(u.stopId)}">${esc(u.name)}${u.distanceKm != null ? ` <span class="muted" style="font-size:11px;">(${u.distanceKm} km)</span>` : ''}</span>
                <span class="eta-tag">${u.etaMin === 0 ? 'Arriving' : `${u.etaMin} min`}</span>
              </div>
            `).join('') : '<div class="muted" style="font-size:12px;padding:6px 0;">At terminus</div>'}
          </div>
        </div>
      `;

      $('#centerOnBusBtn')?.addEventListener('click', () => focusEntity(bus, 16));
      $$('[data-jump-stop]', content).forEach((el) => {
        el.addEventListener('click', () => selectItem('stop', el.dataset.jumpStop));
      });
      return;
    }

    if (state.selected.type === 'stop') {
      const stop = getStop(state.selected.id);
      if (!stop) { state.selected = null; drawer.classList.add('hidden'); return; }
      const arrivals = getArrivalsForStop(stop.id);
      const isPinned = state.pinnedStops.includes(stop.id);
      const isWatching = state.arrivalAlerts.has(stop.id);
      drawer.classList.remove('hidden');

      content.innerHTML = `
        <div style="padding-right:30px;">
          <div class="muted" style="font-size:11px;font-weight:800;text-transform:uppercase;">${esc(stop.zone)} &bull; STOP ${esc(stop.code)}</div>
          <h2 style="font-size:18px;font-weight:800;margin-top:2px;">${esc(stop.name)}</h2>
          <div class="muted" style="font-size:12px;margin-top:2px;">${esc(stop.landmarks || 'College Bus Bay')}</div>
        </div>

        <div style="display:flex;gap:8px;margin-top:12px;">
          <button class="btn ${isPinned ? 'btn-primary' : 'btn-secondary'} btn-sm" id="togglePinStop">${isPinned ? '&#9733; Pinned' : '&#9734; Pin Stop'}</button>
          <button class="btn ${isWatching ? 'btn-success' : 'btn-secondary'} btn-sm" id="toggleAlertStop">${isWatching ? 'Alert Active (2m)' : 'Notify at 2 min'}</button>
        </div>

        <div class="drawer-section">
          <div style="font-size:11px;font-weight:800;color:var(--text-muted);text-transform:uppercase;margin-bottom:6px;">Upcoming Buses</div>
          ${arrivals.length ? arrivals.map((a) => `
            <div class="list-card" style="margin-bottom:8px;" data-jump-bus="${esc(a.bus.id)}">
              <div class="card-row">
                <div class="bus-title">
                  <span class="route-pill" style="background:${esc(a.bus.routeColor)}">${esc(a.bus.routeCode)}</span>
                  <span>${esc(a.bus.label)}</span>
                </div>
                <span class="eta-tag">${a.etaMin === 0 ? 'Arriving' : `${a.etaMin} min`}</span>
              </div>
              <div class="card-meta">
                <span>${esc(a.bus.id)} &bull; ${a.bus.occupancy}/${a.bus.capacity} seats</span>
                <span class="status-badge status-${esc(a.bus.status)}">${esc(formatStatus(a.bus.status))}</span>
              </div>
            </div>
          `).join('') : '<div class="muted" style="font-size:12.5px;">No active buses approaching this stop right now.</div>'}
        </div>
      `;

      $('#togglePinStop').addEventListener('click', () => {
        if (state.pinnedStops.includes(stop.id)) {
          state.pinnedStops = state.pinnedStops.filter((x) => x !== stop.id);
          toast(`Unpinned ${stop.name}`);
        } else {
          state.pinnedStops.push(stop.id);
          toast(`Pinned ${stop.name} to favorites`, 'success');
        }
        localStorage.setItem('ct_pinned_stops', JSON.stringify(state.pinnedStops));
        renderInspector();
        renderSidebarList();
      });

      $('#toggleAlertStop').addEventListener('click', () => {
        if (state.arrivalAlerts.has(stop.id)) {
          state.arrivalAlerts.delete(stop.id);
          toast(`Arrival alert removed for ${stop.name}`);
        } else {
          state.arrivalAlerts.add(stop.id);
          state.notifiedStops.delete(stop.id);
          toast(`You'll be notified when a bus is 2 min from ${stop.name}`, 'success');
        }
        localStorage.setItem('ct_arrival_alerts', JSON.stringify(Array.from(state.arrivalAlerts)));
        renderInspector();
      });

      $$('[data-jump-bus]', content).forEach((el) => {
        el.addEventListener('click', () => selectItem('bus', el.dataset.jumpBus));
      });
    }
  }

  function checkArrivalAlerts() {
    for (const stopId of state.arrivalAlerts) {
      const stop = getStop(stopId);
      if (!stop) continue;
      const soon = getArrivalsForStop(stopId).find((a) => a.etaMin <= 2);
      const key = soon ? `${stopId}:${soon.bus.id}` : null;
      if (soon && !state.notifiedStops.has(key)) {
        state.notifiedStops.add(key);
        toast(`${soon.bus.label} (${soon.bus.routeCode}) arriving at ${stop.name} in ${soon.etaMin === 0 ? 'moments' : `${soon.etaMin} min`}!`, 'warning');
      }
    }
  }

  // --- Alert Banner & Badge ---
  function renderAlertsBannerAndBadge() {
    const badge = $('#alertBadge');
    badge.textContent = String(state.alerts.length);
    badge.classList.toggle('zero', state.alerts.length === 0);

    const banner = $('#mapAlertBanner');
    const topAlert = state.alerts.find((a) => a.severity === 'emergency' || a.severity === 'delay' || a.severity === 'warning') || state.alerts[0];
    if (!topAlert || topAlert.id === state.dismissedAlertId) {
      banner.classList.add('hidden');
      return;
    }
    banner.className = `map-alert-banner ${topAlert.severity}`;
    $('#mapAlertContent').innerHTML = `<strong>${esc(topAlert.title)}:</strong> ${esc(topAlert.message)}`;
  }

  // --- Schedules & Official Fee Chart View ---
  function renderSchedules() {
    const sel = $('#scheduleRouteFilter');
    const current = state.scheduleRouteFilter;
    const q = (state.scheduleSearchQuery || '').trim().toLowerCase();
    sel.innerHTML = `<option value="all">All ${state.routes.length} Buses</option>` +
      state.routes.map((r) => `<option value="${esc(r.id)}" ${r.id === current ? 'selected' : ''}>${esc(r.code)} — ${esc(r.name)}</option>`).join('');

    const fmtFee = (v) => (v == null ? 'NA' : `₹${v}`);
    const list = state.routes.filter((r) => {
      if (current !== 'all' && r.id !== current) return false;
      if (!q) return true;
      const inName = `${r.code} ${r.name} ${r.busNo || ''}`.toLowerCase().includes(q);
      const inStops = (r.stopTimings || []).some((st) => st.name.toLowerCase().includes(q));
      return inName || inStops;
    });

    if (!list.length) {
      $('#scheduleGrid').innerHTML = `<div class="panel muted" style="grid-column:1/-1;text-align:center;padding:30px;">No bus routes or stops match "${esc(state.scheduleSearchQuery)}".</div>`;
      return;
    }

    $('#scheduleGrid').innerHTML = list.map((r) => {
      const timings = r.stopTimings || [];
      return `
        <div class="panel">
          <div class="schedule-card-head">
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="route-pill" style="background:${esc(r.color)};font-size:12px;padding:3px 9px;">${esc(r.code)}</span>
              <div>
                <div style="font-weight:800;font-size:15.5px;">${esc(r.name)}</div>
                <div class="muted" style="font-size:11.5px;">${esc(r.brand || 'College Bus')} &bull; Bus No: <strong>${esc(r.busNo || 'TBD')}</strong> &bull; ${r.capacity || 40} seats &bull; ~${r.distanceKm} km</div>
              </div>
            </div>
            <button class="btn btn-secondary btn-sm" data-view-route="${esc(r.id)}">Map</button>
          </div>
          ${timings.length ? `
            <div class="fee-table-wrap">
              <table class="fee-table">
                <thead>
                  <tr><th>#</th><th>Stop Name</th><th>Time</th><th>Day</th><th>Month</th><th>Year</th></tr>
                </thead>
                <tbody>
                  ${timings.map((st, idx) => {
                    const hit = q && st.name.toLowerCase().includes(q);
                    return `<tr class="${hit ? 'match-row' : ''}">
                      <td>${idx + 1}</td>
                      <td><strong>${esc(st.name)}</strong></td>
                      <td>${esc(st.time || '--')}</td>
                      <td>${fmtFee(st.perDayFee)}</td>
                      <td>${fmtFee(st.monthlyFee)}</td>
                      <td><strong>${fmtFee(st.yearlyFee)}</strong></td>
                    </tr>`;
                  }).join('')}
                </tbody>
              </table>
            </div>
          ` : (r.schedule || []).map((sh) => `
            <div class="shift-block">
              <div class="shift-label">${esc(sh.shift)}</div>
              <div class="time-chips">${sh.departures.map((t) => `<span class="time-chip">${esc(t)}</span>`).join('')}</div>
            </div>
          `).join('')}
        </div>`;
    }).join('');

    $$('[data-view-route]', $('#scheduleGrid')).forEach((btn) => {
      btn.addEventListener('click', () => {
        const rid = btn.dataset.viewRoute;
        state.routeFilter = rid;
        switchView('live');
        renderRouteChips();
        renderRoutesAndStops();
        renderBusesOnMap();
        renderSidebarList();
        const rt = getRoute(rid);
        if (state.mapMode === 'leaflet' && state.leaflet.map && rt) {
          const pts = rt.stopIds.map(getStop).filter((s) => s && typeof s.lat === 'number').map((s) => [s.lat, s.lng]);
          if (pts.length > 1) state.leaflet.map.fitBounds(pts, { padding: [48, 48] });
        }
      });
    });
  }

  // --- Alerts View ---
  function renderAlertsView() {
    const f = state.alertSeverityFilter;
    const list = f === 'all' ? state.alerts : state.alerts.filter((a) => a.severity === f);
    if (!list.length) {
      $('#alertsList').innerHTML = `<div class="panel muted" style="text-align:center;padding:36px;">No active alerts in this category. All campus routes operating normally.</div>`;
      return;
    }
    $('#alertsList').innerHTML = list.map((a) => {
      const r = a.routeId ? getRoute(a.routeId) : null;
      return `
        <div class="alert-card ${esc(a.severity)}">
          <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;">
            <h3>${esc(a.title)}</h3>
            <span class="status-badge status-${a.severity === 'emergency' ? 'emergency' : (a.severity === 'delay' ? 'delayed' : 'boarding')}">${esc(a.severity)}</span>
          </div>
          <p style="font-size:13.5px;margin-top:4px;">${esc(a.message)}</p>
          <div class="alert-meta">
            <span>Posted ${timeAgo(a.createdAt)}</span>
            <span>By ${esc(a.createdBy || 'Dispatch')}</span>
            ${r ? `<span>Route: <strong>${esc(r.code)} (${esc(r.name)})</strong></span>` : '<span>All Routes</span>'}
            ${a.busId ? `<span>Bus: <strong>${esc(a.busId)}</strong></span>` : ''}
          </div>
        </div>`;
    }).join('');
  }

  // --- Driver Portal ---
  function renderDriverPortal() {
    const root = $('#driverContainer');
    if (!state.driverAuth) {
      root.innerHTML = `
        <div class="login-card">
          <h2 style="font-size:21px;font-weight:800;">Driver Console Sign In</h2>
          <p class="muted" style="margin:4px 0 18px;">Broadcast live bus status, passenger load, delays, and GPS location.</p>
          <form id="driverLoginForm">
            <div class="field">
              <label for="drvIdInput">Driver ID</label>
              <input id="drvIdInput" class="text-input" value="DRV-01" required />
            </div>
            <div class="field">
              <label for="drvPinInput">PIN / Password</label>
              <input id="drvPinInput" class="text-input" type="password" value="" required />
            </div>
            <button class="btn btn-primary btn-block" type="submit">Sign In as Driver</button>
          </form>
          
        </div>`;
      $('#driverLoginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await api('/api/driver/login', {
            method: 'POST',
            body: JSON.stringify({ driverId: $('#drvIdInput').value, password: $('#drvPinInput').value })
          });
          state.driverAuth = data;
          sessionStorage.setItem('ct_driver_auth', JSON.stringify(data));
          toast(`Welcome, ${data.driver.name}`, 'success');
          renderDriverPortal();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
      return;
    }

    const assignedBus = getBus(state.driverAuth.driver.assignedBusId) || state.buses[0];
    if (!assignedBus) {
      root.innerHTML = `<div class="panel">No buses available.</div>`;
      return;
    }
    const route = getRoute(assignedBus.routeId);
    const stopCount = route?.stopIds?.length || 1;
    const progressPct = Math.round(((assignedBus.segmentIndex + (assignedBus.segmentProgress || 0)) / Math.max(1, stopCount - 1)) * 100);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Driver Cockpit — ${esc(state.driverAuth.driver.name)}</h1>
          <p class="muted">ID: ${esc(state.driverAuth.driver.id)} &bull; Bus ${esc(assignedBus.id)} (${esc(assignedBus.routeName)})</p>
        </div>
        <div class="header-actions">
          <select id="driverBusSwitch" class="select-input">
            ${state.buses.map((b) => `<option value="${esc(b.id)}" ${b.id === assignedBus.id ? 'selected' : ''}>${esc(b.id)} — ${esc(b.label)}</option>`).join('')}
          </select>
          <button class="btn btn-secondary" id="driverLogoutBtn">Sign Out</button>
        </div>
      </div>

      <div class="driver-grid">
        <div class="panel">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <h3>Trip Status</h3>
            <span class="status-badge status-${esc(assignedBus.status)}">${esc(formatStatus(assignedBus.status))}</span>
          </div>
          <div class="status-btn-grid">
            <button class="btn btn-success" data-drv-status="on_route">On Time / Moving</button>
            <button class="btn btn-primary" data-drv-status="boarding">Boarding</button>
            <button class="btn btn-warning" data-drv-status="delayed">Mark Delayed (+6m)</button>
            <button class="btn btn-secondary" data-drv-status="idle">End Trip / Idle</button>
          </div>
          <button class="btn btn-danger btn-block" style="margin-top:10px;" id="sosBtn">Trigger SOS Emergency Alert</button>
        </div>

        <div class="panel">
          <h3>Passenger Load</h3>
          <p class="muted" style="font-size:12px;">Keep students informed before the bus reaches their stop.</p>
          <div class="stepper">
            <button class="btn btn-secondary" id="occMinus5">-5</button>
            <button class="btn btn-secondary" id="occMinus1">-1</button>
            <div class="big-num">${assignedBus.occupancy}<span style="font-size:14px;color:var(--text-muted)">/${assignedBus.capacity}</span></div>
            <button class="btn btn-secondary" id="occPlus1">+1</button>
            <button class="btn btn-secondary" id="occPlus5">+5</button>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-secondary btn-sm" data-set-occ="${Math.round(assignedBus.capacity * 0.25)}">Light</button>
            <button class="btn btn-secondary btn-sm" data-set-occ="${Math.round(assignedBus.capacity * 0.6)}">Moderate</button>
            <button class="btn btn-secondary btn-sm" data-set-occ="${assignedBus.capacity}">Full</button>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top:16px;">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <div>
            <h3>Live Location Control (${assignedBus.gpsSource === 'phone' ? 'Live Phone GPS' : (assignedBus.manualOverride ? 'Manual Override' : 'Auto Tracking')})</h3>
            <p class="muted" style="font-size:12px;">Use your smartphone's real GPS while driving, or drag the route slider for demos.</p>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn ${state.gpsWatchId ? 'btn-danger' : 'btn-success'} btn-sm" id="toggleGpsBtn">${state.gpsWatchId ? 'Stop Live Phone GPS' : 'Start Live Phone GPS'}</button>
            <button class="btn btn-secondary btn-sm" id="pingTestGpsBtn">Send Test GPS Ping</button>
            <button class="btn btn-secondary btn-sm" id="resumeAutoBtn">Resume Auto-Sim</button>
          </div>
        </div>
        <div class="gps-live-card">
          <div><div class="muted" style="font-size:10px;font-weight:700;text-transform:uppercase;">Latitude</div><div style="font-weight:800;font-variant-numeric:tabular-nums;">${typeof assignedBus.lat === 'number' ? assignedBus.lat.toFixed(6) : '--'}</div></div>
          <div><div class="muted" style="font-size:10px;font-weight:700;text-transform:uppercase;">Longitude</div><div style="font-weight:800;font-variant-numeric:tabular-nums;">${typeof assignedBus.lng === 'number' ? assignedBus.lng.toFixed(6) : '--'}</div></div>
          <div><div class="muted" style="font-size:10px;font-weight:700;text-transform:uppercase;">Accuracy</div><div style="font-weight:800;">${state.gpsStatus?.accuracy != null ? `&plusmn;${Math.round(state.gpsStatus.accuracy)} m` : (assignedBus.lastGps?.accuracy ? `&plusmn;${assignedBus.lastGps.accuracy} m` : '--')}</div></div>
          <div><div class="muted" style="font-size:10px;font-weight:700;text-transform:uppercase;">Source</div><div style="font-weight:800;color:${assignedBus.gpsSource === 'phone' ? 'var(--success)' : 'var(--primary)'};">${assignedBus.gpsSource === 'phone' ? 'Phone GPS' : (assignedBus.gpsSource === 'manual' ? 'Manual' : 'Simulator')}</div></div>
        </div>
        ${location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1' ? `<div style="margin-top:8px;font-size:11.5px;color:var(--warning);"><strong>Note:</strong> Mobile browsers require <code>https://</code> for live GPS access. Deploy on HTTPS (or test on <code>localhost</code>) to stream from a driver's phone.</div>` : ''}
        <div class="slider-wrap" style="margin-top:10px;">
          <input type="range" min="0" max="100" value="${Math.max(0, Math.min(100, progressPct))}" id="routeProgressSlider" />
          <div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--text-muted);">
            <span>${esc(getStop(route?.stopIds?.[0])?.name || 'Start')}</span>
            <strong id="sliderValLabel">${progressPct}% along route</strong>
            <span>${esc(getStop(route?.stopIds?.[stopCount - 1])?.name || 'End')}</span>
          </div>
        </div>
      </div>

      <div class="panel" style="margin-top:16px;">
        <h3>Quick Status Broadcast</h3>
        <div class="field" style="margin-top:8px;">
          <input id="driverNoteInput" class="text-input" placeholder="e.g., Waiting 3 mins at Main Gate for lecture crowd" value="${esc(assignedBus.note || '')}" />
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary btn-sm" id="saveNoteBtn">Update Driver Note</button>
          <button class="btn btn-secondary btn-sm" data-canned="Heavy traffic near Main Gate — slight delay.">Traffic Alert</button>
          <button class="btn btn-secondary btn-sm" data-canned="Waiting 5 mins for students after lab.">Waiting 5m</button>
          <button class="btn btn-secondary btn-sm" data-canned="Bus nearly full — please take next shuttle.">Bus Full</button>
        </div>
      </div>
    `;

    $('#driverLogoutBtn').addEventListener('click', () => {
      if (state.gpsWatchId) { navigator.geolocation.clearWatch(state.gpsWatchId); state.gpsWatchId = null; }
      if (state.wakeLock) { state.wakeLock.release?.().catch(() => {}); state.wakeLock = null; }
      state.driverAuth = null;
      sessionStorage.removeItem('ct_driver_auth');
      renderDriverPortal();
    });

    $('#driverBusSwitch').addEventListener('change', (e) => {
      state.driverAuth.driver.assignedBusId = e.target.value;
      sessionStorage.setItem('ct_driver_auth', JSON.stringify(state.driverAuth));
      renderDriverPortal();
    });

    const updateStatus = async (payload, okMsg) => {
      try {
        await api('/api/driver/status', { method: 'POST', body: JSON.stringify({ busId: assignedBus.id, ...payload }) }, 'driver');
        toast(okMsg, payload.status === 'emergency' ? 'error' : 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    };

    $$('[data-drv-status]', root).forEach((btn) => {
      btn.addEventListener('click', () => {
        const s = btn.dataset.drvStatus;
        updateStatus({ status: s, delayMin: s === 'delayed' ? 6 : 0 }, `Status updated to ${formatStatus(s)}`);
      });
    });

    $('#sosBtn').addEventListener('click', () => {
      updateStatus({ status: 'emergency', note: 'Driver pressed SOS emergency button!' }, 'SOS emergency broadcast sent!');
    });

    const changeOcc = (val) => {
      const next = Math.max(0, Math.min(assignedBus.capacity, val));
      updateStatus({ occupancy: next }, `Occupancy updated to ${next}/${assignedBus.capacity}`);
    };
    $('#occMinus5').addEventListener('click', () => changeOcc(assignedBus.occupancy - 5));
    $('#occMinus1').addEventListener('click', () => changeOcc(assignedBus.occupancy - 1));
    $('#occPlus1').addEventListener('click', () => changeOcc(assignedBus.occupancy + 1));
    $('#occPlus5').addEventListener('click', () => changeOcc(assignedBus.occupancy + 5));
    $$('[data-set-occ]', root).forEach((b) => b.addEventListener('click', () => changeOcc(Number(b.dataset.setOcc))));

    $('#routeProgressSlider').addEventListener('input', (e) => {
      $('#sliderValLabel').textContent = `${e.target.value}% along route`;
    });
    $('#routeProgressSlider').addEventListener('change', async (e) => {
      try {
        await api('/api/driver/location', {
          method: 'POST',
          body: JSON.stringify({ busId: assignedBus.id, progress: Number(e.target.value) / 100, speedKmh: 28, manualOverride: true })
        }, 'driver');
        toast(`Moved ${assignedBus.id} to ${e.target.value}% along route`, 'success');
      } catch (err) { toast(err.message, 'error'); }
    });

    $('#resumeAutoBtn').addEventListener('click', async () => {
      await api('/api/driver/status', { method: 'POST', body: JSON.stringify({ busId: assignedBus.id, manualOverride: false }) }, 'driver');
      toast(`${assignedBus.id} resumed live auto-tracking`, 'success');
    });

    $('#pingTestGpsBtn').addEventListener('click', async () => {
      const targetLat = (assignedBus.lat ?? 16.308487) + 0.0008;
      const targetLng = (assignedBus.lng ?? 74.176828) + 0.0009;
      try {
        await api('/api/driver/location', {
          method: 'POST',
          body: JSON.stringify({
            busId: assignedBus.id,
            lat: +targetLat.toFixed(6),
            lng: +targetLng.toFixed(6),
            accuracy: 12,
            speedKmh: 32
          })
        }, 'driver');
        state.gpsStatus = { lat: targetLat, lng: targetLng, accuracy: 12, ts: Date.now() };
        toast(`Sent GPS ping (${targetLat.toFixed(5)}, ${targetLng.toFixed(5)})`, 'success');
      } catch (err) { toast(err.message, 'error'); }
    });

    $('#toggleGpsBtn').addEventListener('click', async () => {
      if (state.gpsWatchId) {
        navigator.geolocation.clearWatch(state.gpsWatchId);
        state.gpsWatchId = null;
        if (state.wakeLock) { state.wakeLock.release?.().catch(() => {}); state.wakeLock = null; }
        toast('Stopped live phone GPS broadcast');
        renderDriverPortal();
        return;
      }
      if (!navigator.geolocation) {
        toast('Geolocation not supported in this browser', 'error');
        return;
      }
      if ('wakeLock' in navigator) {
        try { state.wakeLock = await navigator.wakeLock.request('screen'); } catch {}
      }
      state.gpsWatchId = navigator.geolocation.watchPosition(
        async (pos) => {
          const speedKmh = pos.coords.speed != null ? Math.round(pos.coords.speed * 3.6) : undefined;
          state.gpsStatus = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy,
            ts: Date.now()
          };
          try {
            await api('/api/driver/location', {
              method: 'POST',
              body: JSON.stringify({
                busId: assignedBus.id,
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
                heading: pos.coords.heading ?? undefined,
                speedKmh
              })
            }, 'driver');
          } catch {}
        },
        (err) => {
          toast(`GPS error: ${err.message}`, 'error');
          state.gpsWatchId = null;
          renderDriverPortal();
        },
        { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
      );
      toast('Live Phone GPS active — broadcasting coordinates!', 'success');
      renderDriverPortal();
    });

    $('#saveNoteBtn').addEventListener('click', () => {
      updateStatus({ note: $('#driverNoteInput').value.trim() }, 'Driver note updated');
    });
    $$('[data-canned]', root).forEach((b) => {
      b.addEventListener('click', async () => {
        const msg = b.dataset.canned;
        $('#driverNoteInput').value = msg;
        await updateStatus({ note: msg }, 'Broadcast sent');
      });
    });
  }

  // --- Admin Console ---
  function renderAdminConsole() {
    const root = $('#adminContainer');
    if (!state.adminAuth) {
      root.innerHTML = `
        <div class="login-card">
          <h2 style="font-size:21px;font-weight:800;">Transport Admin Sign In</h2>
          <p class="muted" style="margin:4px 0 18px;">Manage fleet vehicles, routes, stops, alerts, and live simulation.</p>
          <form id="adminLoginForm">
            <div class="field">
              <label for="admUser">Username</label>
              <input id="admUser" class="text-input" value="admin" required />
            </div>
            <div class="field">
              <label for="admPass">Password</label>
              <input id="admPass" class="text-input" type="password" value="" required />
            </div>
            <button class="btn btn-primary btn-block" type="submit">Sign In to Admin Console</button>
          </form>
          
        </div>`;
      $('#adminLoginForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          const data = await api('/api/admin/login', {
            method: 'POST',
            body: JSON.stringify({ username: $('#admUser').value, password: $('#admPass').value })
          });
          state.adminAuth = data;
          sessionStorage.setItem('ct_admin_auth', JSON.stringify(data));
          toast('Signed in as Transport Coordinator', 'success');
          renderAdminConsole();
        } catch (err) { toast(err.message, 'error'); }
      });
      return;
    }

    const totalBuses = state.buses.length;
    const activeBuses = state.buses.filter((b) => b.status !== 'idle').length;
    const delayed = state.buses.filter((b) => b.status === 'delayed').length;
    const emergency = state.buses.filter((b) => b.status === 'emergency').length;
    const onTimeRate = activeBuses ? Math.round(((activeBuses - delayed - emergency) / activeBuses) * 100) : 100;
    const totalPax = state.buses.reduce((a, b) => a + (b.occupancy || 0), 0);
    const totalCap = state.buses.reduce((a, b) => a + (b.capacity || 0), 0);
    const moving = state.buses.filter((b) => b.speedKmh > 0);
    const avgSpd = moving.length ? Math.round(moving.reduce((a, b) => a + b.speedKmh, 0) / moving.length) : 0;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1>Admin Operations Center</h1>
          <p class="muted">Live fleet control, route management, and campus-wide announcements.</p>
        </div>
        <div class="header-actions">
          <div class="sim-bar">
            <button class="btn ${state.sim.running ? 'btn-warning' : 'btn-success'} btn-sm" id="simToggleBtn">${state.sim.running ? 'Pause Sim' : 'Resume Sim'}</button>
            <select id="simSpeedSel" class="select-input" style="padding:5px 8px;font-size:12px;">
              ${[1, 2, 4].map((x) => `<option value="${x}" ${Number(state.sim.speedMultiplier) === x ? 'selected' : ''}>${x}x Speed</option>`).join('')}
            </select>
            <button class="btn btn-secondary btn-sm" id="simDelayBtn">Simulate Delay</button>
            <button class="btn btn-secondary btn-sm" id="simClearBtn">Clear Incidents</button>
          </div>
          <button class="btn btn-secondary btn-sm" id="adminLogoutBtn">Sign Out</button>
        </div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="k-label">Active Fleet</div><div class="k-val">${activeBuses}/${totalBuses}</div><div class="k-sub">${delayed + emergency} needing attention</div></div>
        <div class="kpi-card"><div class="k-label">On-Time Performance</div><div class="k-val" style="color:var(--success)">${onTimeRate}%</div><div class="k-sub">Across ${state.routes.length} routes</div></div>
        <div class="kpi-card"><div class="k-label">Students Onboard</div><div class="k-val" style="color:var(--primary)">${totalPax}</div><div class="k-sub">Of ${totalCap} total seats (${totalCap ? Math.round((totalPax / totalCap) * 100) : 0}%)</div></div>
        <div class="kpi-card"><div class="k-label">Average Speed</div><div class="k-val">${avgSpd} <span style="font-size:14px;">km/h</span></div><div class="k-sub">${state.alerts.length} active alert(s)</div></div>
      </div>

      <div class="admin-tabs">
        ${['overview', 'fleet', 'alerts', 'stops'].map((t) => `
          <button class="btn ${state.adminTab === t ? 'btn-primary' : 'btn-secondary'} btn-sm" data-adm-tab="${t}" style="text-transform:capitalize;">${t === 'overview' ? 'Analytics & Logs' : t === 'fleet' ? 'Manage Fleet' : t === 'alerts' ? 'Broadcast Alerts' : 'Routes & Stops'}</button>
        `).join('')}
      </div>

      <div id="adminTabBody"></div>
    `;

    $('#adminLogoutBtn').addEventListener('click', () => {
      state.adminAuth = null;
      sessionStorage.removeItem('ct_admin_auth');
      renderAdminConsole();
    });

    const simCall = async (payload, msg) => {
      try {
        await api('/api/sim/control', { method: 'POST', body: JSON.stringify(payload) }, 'admin');
        toast(msg, 'success');
      } catch (err) { toast(err.message, 'error'); }
    };
    $('#simToggleBtn').addEventListener('click', () => simCall({ running: !state.sim.running }, state.sim.running ? 'Simulation paused' : 'Simulation resumed'));
    $('#simSpeedSel').addEventListener('change', (e) => simCall({ speedMultiplier: Number(e.target.value) }, `Simulation speed set to ${e.target.value}x`));
    $('#simDelayBtn').addEventListener('click', () => simCall({ action: 'simulate_delay' }, 'Simulated delay injected'));
    $('#simClearBtn').addEventListener('click', () => simCall({ action: 'clear_incidents' }, 'Cleared all active incidents'));

    $$('[data-adm-tab]', root).forEach((b) => {
      b.addEventListener('click', () => {
        state.adminTab = b.dataset.admTab;
        renderAdminConsole();
      });
    });

    const body = $('#adminTabBody');
    if (state.adminTab === 'overview') {
      const bars = state.routes.map((r, i) => {
        const rb = state.buses.filter((b) => b.routeId === r.id);
        const occ = rb.reduce((a, b) => a + (b.occupancy || 0), 0);
        const cap = rb.reduce((a, b) => a + (b.capacity || 0), 0);
        const pct = cap ? Math.round((occ / cap) * 100) : 0;
        const y = 26 + i * 48;
        return `
          <text x="0" y="${y + 16}" font-size="12" font-weight="700" fill="currentColor">${esc(r.code)} ${esc(r.name)}</text>
          <rect x="190" y="${y + 4}" width="240" height="16" rx="8" fill="var(--border)" />
          <rect x="190" y="${y + 4}" width="${Math.max(4, pct * 2.4)}" height="16" rx="8" fill="${esc(r.color)}" />
          <text x="440" y="${y + 16}" font-size="12" font-weight="700" fill="currentColor">${pct}% (${occ}/${cap})</text>
        `;
      }).join('');

      body.innerHTML = `
        <div class="admin-two-col">
          <div class="panel">
            <h3 style="margin-bottom:12px;">Passenger Load by Route</h3>
            <svg viewBox="0 0 540 ${Math.max(120, state.routes.length * 48 + 30)}" style="width:100%;height:auto;color:var(--text);">
              ${bars}
            </svg>
          </div>
          <div class="panel">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
              <h3>Live Activity Log</h3>
              <button class="btn btn-secondary btn-sm" id="resetDataBtn">Reset Demo Data</button>
            </div>
            <div class="log-feed">
              ${state.eventLogs.map((l) => `
                <div class="log-item">
                  <div class="log-time">${new Date(l.time).toLocaleTimeString()} &bull; ${esc(l.type.toUpperCase())}</div>
                  <div>${esc(l.message)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>`;
      $('#resetDataBtn')?.addEventListener('click', () => {
        if (confirm('Reset all buses, routes, and alerts back to the default demo dataset?')) {
          simCall({ action: 'reset_data' }, 'System reset to default demo data');
        }
      });
    } else if (state.adminTab === 'fleet') {
      body.innerHTML = `
        <div class="panel" style="margin-bottom:16px;">
          <h3 style="margin-bottom:10px;">Add New Bus to Fleet</h3>
          <form id="addBusForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;align-items:end;">
            <div class="field" style="margin:0;"><label>Label</label><input class="text-input" id="newBusLabel" placeholder="Night Shuttle 1" required /></div>
            <div class="field" style="margin:0;"><label>Plate No.</label><input class="text-input" id="newBusPlate" placeholder="CT-12-XY-7701" required /></div>
            <div class="field" style="margin:0;"><label>Route</label>
              <select class="select-input" id="newBusRoute">${state.routes.map((r) => `<option value="${esc(r.id)}">${esc(r.code)} — ${esc(r.name)}</option>`).join('')}</select>
            </div>
            <div class="field" style="margin:0;"><label>Capacity</label><input class="text-input" id="newBusCap" type="number" min="12" max="80" value="44" required /></div>
            <button class="btn btn-primary" type="submit">Add Bus</button>
          </form>
        </div>

        <div class="panel data-table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Bus</th><th>Route</th><th>Driver</th><th>Status</th><th>Load</th><th>Speed</th><th>Actions</th></tr>
            </thead>
            <tbody>
              ${state.buses.map((b) => `
                <tr>
                  <td><strong>${esc(b.id)}</strong><div class="muted" style="font-size:11px;">${esc(b.label)} &bull; ${esc(b.plate)}</div></td>
                  <td><span class="route-pill" style="background:${esc(b.routeColor)}">${esc(b.routeCode)}</span> ${esc(b.routeName)}</td>
                  <td>${esc(b.driverName)}</td>
                  <td><span class="status-badge status-${esc(b.status)}">${esc(formatStatus(b.status))}</span></td>
                  <td>${b.occupancy}/${b.capacity}</td>
                  <td>${b.speedKmh} km/h</td>
                  <td style="display:flex;gap:6px;">
                    <button class="btn btn-secondary btn-sm" data-track-bus="${esc(b.id)}">Locate</button>
                    <button class="btn btn-danger btn-sm" data-del-bus="${esc(b.id)}">Remove</button>
                  </td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>`;

      $('#addBusForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('/api/buses', {
            method: 'POST',
            body: JSON.stringify({
              label: $('#newBusLabel').value,
              plate: $('#newBusPlate').value,
              routeId: $('#newBusRoute').value,
              capacity: Number($('#newBusCap').value)
            })
          }, 'admin');
          toast('Bus added to active fleet', 'success');
        } catch (err) { toast(err.message, 'error'); }
      });

      $$('[data-track-bus]', body).forEach((el) => {
        el.addEventListener('click', () => {
          const b = getBus(el.dataset.trackBus);
          switchView('live');
          selectItem('bus', el.dataset.trackBus);
          focusEntity(b, 15);
        });
      });

      $$('[data-del-bus]', body).forEach((el) => {
        el.addEventListener('click', async () => {
          if (!confirm(`Remove ${el.dataset.delBus} from fleet?`)) return;
          try {
            await api(`/api/buses/${el.dataset.delBus}`, { method: 'DELETE' }, 'admin');
            toast(`Removed ${el.dataset.delBus}`, 'success');
          } catch (err) { toast(err.message, 'error'); }
        });
      });
    } else if (state.adminTab === 'alerts') {
      body.innerHTML = `
        <div class="admin-two-col">
          <div class="panel">
            <h3 style="margin-bottom:12px;">Broadcast Transport Alert</h3>
            <form id="postAlertForm">
              <div class="field"><label>Alert Title</label><input class="text-input" id="altTitle" placeholder="e.g., Rain Delay on West Corridor" required /></div>
              <div class="field"><label>Message</label><textarea class="text-input" id="altMsg" rows="3" placeholder="Provide clear instructions for students..." required></textarea></div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                <div class="field"><label>Severity</label>
                  <select class="select-input" id="altSev">
                    <option value="info">Announcement (Info)</option>
                    <option value="delay">Delay Notice</option>
                    <option value="warning">Warning / Detour</option>
                    <option value="emergency">Emergency</option>
                  </select>
                </div>
                <div class="field"><label>Affected Route</label>
                  <select class="select-input" id="altRoute">
                    <option value="">All Routes</option>
                    ${state.routes.map((r) => `<option value="${esc(r.id)}">${esc(r.code)} — ${esc(r.name)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <button class="btn btn-primary" type="submit">Send Live Broadcast</button>
            </form>
          </div>
          <div class="panel">
            <h3 style="margin-bottom:10px;">Active Alerts (${state.alerts.length})</h3>
            <div style="display:flex;flex-direction:column;gap:8px;">
              ${state.alerts.map((a) => `
                <div class="log-item" style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;">
                  <div>
                    <strong>${esc(a.title)}</strong>
                    <div class="muted" style="font-size:12px;">${esc(a.message)}</div>
                  </div>
                  <button class="btn btn-danger btn-sm" data-del-alert="${esc(a.id)}">Delete</button>
                </div>
              `).join('') || '<div class="muted">No active alerts</div>'}
            </div>
          </div>
        </div>`;

      $('#postAlertForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('/api/alerts', {
            method: 'POST',
            body: JSON.stringify({
              title: $('#altTitle').value,
              message: $('#altMsg').value,
              severity: $('#altSev').value,
              routeId: $('#altRoute').value || null
            })
          }, 'admin');
          toast('Alert broadcasted to all live students!', 'success');
        } catch (err) { toast(err.message, 'error'); }
      });

      $$('[data-del-alert]', body).forEach((el) => {
        el.addEventListener('click', async () => {
          try {
            await api(`/api/alerts/${el.dataset.delAlert}`, { method: 'DELETE' }, 'admin');
            toast('Alert removed', 'success');
          } catch (err) { toast(err.message, 'error'); }
        });
      });
    } else if (state.adminTab === 'stops') {
      body.innerHTML = `
        <div class="panel" style="margin-bottom:16px;">
          <h3 style="margin-bottom:10px;">Add New Bus Stop (Real GPS Coordinates)</h3>
          <form id="addStopForm" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;align-items:end;">
            <div class="field" style="margin:0;"><label>Stop Name</label><input class="text-input" id="stpName" placeholder="Science Annex" required /></div>
            <div class="field" style="margin:0;"><label>Code</label><input class="text-input" id="stpCode" placeholder="SCI" maxlength="4" required /></div>
            <div class="field" style="margin:0;"><label>Zone</label><input class="text-input" id="stpZone" value="Campus" /></div>
            <div class="field" style="margin:0;"><label>Latitude</label><input class="text-input" id="stpLat" type="number" step="0.000001" value="16.3089" required /></div>
            <div class="field" style="margin:0;"><label>Longitude</label><input class="text-input" id="stpLng" type="number" step="0.000001" value="74.1774" required /></div>
            <div class="field" style="margin:0;"><label>Append to Route</label>
              <select class="select-input" id="stpRoute">
                <option value="">None</option>
                ${state.routes.map((r) => `<option value="${esc(r.id)}">${esc(r.code)} — ${esc(r.name)}</option>`).join('')}
              </select>
            </div>
            <button class="btn btn-primary" type="submit">Add Stop</button>
          </form>
        </div>
        <div class="panel data-table-wrap">
          <table class="data-table">
            <thead><tr><th>Code</th><th>Stop Name</th><th>Zone</th><th>Landmarks</th><th>GPS (Lat, Lng)</th></tr></thead>
            <tbody>
              ${state.stops.map((s) => `
                <tr>
                  <td><strong>${esc(s.code)}</strong></td>
                  <td>${esc(s.name)}</td>
                  <td>${esc(s.zone)}</td>
                  <td class="muted">${esc(s.landmarks || '-')}</td>
                  <td style="font-variant-numeric:tabular-nums;">${typeof s.lat === 'number' ? `${s.lat.toFixed(5)}, ${s.lng.toFixed(5)}` : `(${s.x}, ${s.y})`}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>`;

      $('#addStopForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await api('/api/stops', {
            method: 'POST',
            body: JSON.stringify({
              name: $('#stpName').value,
              code: $('#stpCode').value,
              zone: $('#stpZone').value,
              lat: Number($('#stpLat').value),
              lng: Number($('#stpLng').value),
              routeId: $('#stpRoute').value || null
            })
          }, 'admin');
          toast('New GPS stop added to map!', 'success');
        } catch (err) { toast(err.message, 'error'); }
      });
    }
  }

  // --- View Switching ---
  function switchView(view) {
    state.view = view;
    $$('.role-tab').forEach((btn) => {
      const active = btn.dataset.view === view;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    $$('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${view}`));
    if (view === 'schedule') renderSchedules();
    if (view === 'alerts') renderAlertsView();
    if (view === 'driver') renderDriverPortal();
    if (view === 'admin') renderAdminConsole();
  }

  function renderAllDynamic() {
    renderRouteChips();
    renderMiniStats();
    renderRoutesAndStops();
    renderBusesOnMap();
    renderSidebarList();
    renderInspector();
    renderAlertsBannerAndBadge();
    if (state.view === 'schedule') renderSchedules();
    if (state.view === 'alerts') renderAlertsView();
    if (state.view === 'driver' && document.activeElement?.tagName !== 'INPUT') renderDriverPortal();
    if (state.view === 'admin' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) renderAdminConsole();
  }

  // --- Real-Time SSE Stream ---
  function connectStream() {
    const pill = $('#connectionPill');
    const lbl = $('#connectionLabel');
    const es = new EventSource('/api/stream');

    es.onopen = () => {
      pill.classList.remove('offline');
      lbl.textContent = 'LIVE';
    };

    es.addEventListener('snapshot', (e) => {
      const snap = JSON.parse(e.data);
      state.stops = snap.stops;
      state.routes = snap.routes;
      state.drivers = snap.drivers;
      state.buses = snap.buses;
      state.alerts = snap.alerts;
      state.eventLogs = snap.eventLogs || [];
      state.sim = snap.sim || state.sim;
      renderAllDynamic();
      checkArrivalAlerts();
    });

    es.addEventListener('tick', (e) => {
      const data = JSON.parse(e.data);
      state.buses = data.buses;
      if (data.sim) state.sim = data.sim;
      renderMiniStats();
      renderBusesOnMap();
      renderSidebarList();
      if (state.selected) renderInspector();
      checkArrivalAlerts();
    });

    es.addEventListener('alert', (e) => {
      const alert = JSON.parse(e.data);
      toast(`${alert.title}: ${alert.message}`, alert.severity === 'emergency' ? 'error' : 'warning');
    });

    es.onerror = () => {
      pill.classList.add('offline');
      lbl.textContent = 'RECONNECTING';
    };
  }

  // --- Bind UI Listeners ---
  function initEvents() {
    $$('.role-tab').forEach((btn) => btn.addEventListener('click', () => switchView(btn.dataset.view)));

    $$('.sub-tab').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.sideTab = btn.dataset.side;
        $$('.sub-tab').forEach((b) => b.classList.toggle('active', b === btn));
        renderSidebarList();
      });
    });

    const search = $('#searchInput');
    const clear = $('#searchClear');
    search.addEventListener('input', () => {
      state.searchQuery = search.value;
      clear.classList.toggle('hidden', !search.value);
      renderSidebarList();
    });
    clear.addEventListener('click', () => {
      search.value = '';
      state.searchQuery = '';
      clear.classList.add('hidden');
      renderSidebarList();
    });

    $('#closeInspector').addEventListener('click', () => {
      state.selected = null;
      renderInspector();
      renderRoutesAndStops();
      renderBusesOnMap();
      renderSidebarList();
    });

    $('#transitMap').addEventListener('click', () => {
      if (state.selected) {
        state.selected = null;
        renderInspector();
        renderRoutesAndStops();
        renderBusesOnMap();
        renderSidebarList();
      }
    });

    $('#dismissAlertBanner').addEventListener('click', () => {
      const topAlert = state.alerts.find((a) => a.severity === 'emergency' || a.severity === 'delay' || a.severity === 'warning') || state.alerts[0];
      if (topAlert) state.dismissedAlertId = topAlert.id;
      $('#mapAlertBanner').classList.add('hidden');
    });

    $('#scheduleRouteFilter').addEventListener('change', (e) => {
      state.scheduleRouteFilter = e.target.value;
      renderSchedules();
    });

    $('#scheduleSearchInput')?.addEventListener('input', (e) => {
      state.scheduleSearchQuery = e.target.value;
      renderSchedules();
    });

    $('#alertSeverityFilter').addEventListener('change', (e) => {
      state.alertSeverityFilter = e.target.value;
      renderAlertsView();
    });
  }

  // --- Real Road Geometry Loader (OSRM Driving API -> cached in server store.json) ---
  let roadFetchStarted = false;

  function simplifyPoints(coords, maxPts = 320) {
    if (coords.length <= maxPts) return coords;
    const step = (coords.length - 1) / (maxPts - 1);
    const out = [];
    for (let i = 0; i < maxPts - 1; i++) out.push(coords[Math.round(i * step)]);
    out.push(coords[coords.length - 1]);
    return out;
  }

  async function hydrateRoadPaths() {
    if (roadFetchStarted) return;
    const pending = state.routes.filter((r) => !Array.isArray(r.roadPath) || r.roadPath.length < 2);
    if (!pending.length) return;
    roadFetchStarted = true;

    const pill = $('#roadStatusPill');
    let done = state.routes.length - pending.length;
    const showStatus = (msg) => {
      pill.textContent = msg;
      pill.classList.remove('hidden');
    };

    showStatus(`Loading road paths… ${done}/${state.routes.length}`);
    let succeeded = 0;

    for (const route of pending) {
      // Strictly use verified major highway town waypoints so OSRM draws real clean roads (no loops/detours)
      let waypoints = [];
      if (Array.isArray(route.roadWaypoints) && route.roadWaypoints.length >= 2) {
        waypoints = route.roadWaypoints.map(([lat, lng]) => ({ lat, lng }));
      } else {
        const allStops = route.stopIds.map(getStop).filter((s) => s && typeof s.lat === 'number' && typeof s.lng === 'number');
        waypoints = allStops.filter((s, idx) => idx === 0 || idx === allStops.length - 1 || s.isAnchor);
      }
      if (waypoints.length < 2) continue;

      const coordStr = waypoints.map((s) => `${s.lng.toFixed(5)},${s.lat.toFixed(5)}`).join(';');
      try {
        const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coordStr}?overview=full&geometries=geojson`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const geom = json?.routes?.[0]?.geometry?.coordinates;
        if (Array.isArray(geom) && geom.length >= 2) {
          const latLngs = simplifyPoints(geom.map(([lng, lat]) => [+lat.toFixed(6), +lng.toFixed(6)]), 320);
          const distKm = json.routes[0].distance ? +(json.routes[0].distance / 1000).toFixed(1) : undefined;
          route.roadPath = latLngs;
          if (distKm) route.distanceKm = distKm;
          // Persist to backend so all students get instant road-following buses & polylines
          await api(`/api/routes/${route.id}/geometry`, {
            method: 'POST',
            body: JSON.stringify({ roadPath: latLngs, distanceKm: distKm })
          }).catch(() => {});
          done += 1;
          succeeded += 1;
          renderRoutesAndStops();
          showStatus(`Loading road paths… ${done}/${state.routes.length}`);
        }
      } catch {
        // Offline or rate-limited — continue gracefully with next route
      }
      await new Promise((r) => setTimeout(r, 380));
    }

    if (succeeded > 0) {
      showStatus(`✓ ${done}/${state.routes.length} routes snapped to real roads`);
      setTimeout(() => pill.classList.add('hidden'), 4000);
    } else {
      pill.classList.add('hidden');
    }
  }

  // --- Bootstrap ---
  async function boot() {
    initTheme();
    startClock();
    initMapControls();
    initLeaflet();
    initEvents();

    try {
      const snap = await api('/api/bootstrap');
      state.stops = snap.stops;
      state.routes = snap.routes;
      state.drivers = snap.drivers;
      state.buses = snap.buses;
      state.alerts = snap.alerts;
      state.eventLogs = snap.eventLogs || [];
      state.sim = snap.sim || state.sim;
      renderAllDynamic();
      if (state.mapMode === 'leaflet' && state.leaflet.map && !state.leaflet.fitted) {
        fitLeafletAll();
      }
      hydrateRoadPaths();
    } catch (err) {
      toast('Could not connect to server: ' + err.message, 'error');
    }

    connectStream();
  }

  boot();
})();
