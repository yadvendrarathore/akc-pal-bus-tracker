/* ============================================================
   Admin Panel Logic (Add / Edit / Delete Bus, Route & Stops)
   ============================================================ */

const adminLoginCard = document.getElementById("adminLoginCard");
const adminDashboard = document.getElementById("adminDashboard");
const adminLoginForm = document.getElementById("adminLoginForm");
const adminPasswordInput = document.getElementById("adminPassword");
const adminLoginError = document.getElementById("adminLoginError");
const adminLogoutBtn = document.getElementById("adminLogoutBtn");
const modeBanner = document.getElementById("modeBanner");

const busForm = document.getElementById("busForm");
const formTitle = document.getElementById("formTitle");
const editBusIdInput = document.getElementById("editBusId");
const busNumberInput = document.getElementById("busNumber");
const routeNameInput = document.getElementById("routeName");
const stopsInput = document.getElementById("stopsInput");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const adminBusList = document.getElementById("adminBusList");

let adminBuses = [];

modeBanner.textContent = getModeLabel();

function showAdminDashboard() {
  adminLoginCard.style.display = "none";
  adminDashboard.style.display = "block";
}

if (sessionStorage.getItem("cbts_admin_auth") === "1") {
  showAdminDashboard();
}

adminLoginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  if (adminPasswordInput.value === ADMIN_PASSWORD) {
    sessionStorage.setItem("cbts_admin_auth", "1");
    adminLoginError.style.display = "none";
    showAdminDashboard();
  } else {
    adminLoginError.textContent = "Incorrect password. Default demo password is: " + ADMIN_PASSWORD;
    adminLoginError.style.display = "block";
  }
});

adminLogoutBtn.addEventListener("click", () => {
  sessionStorage.removeItem("cbts_admin_auth");
  adminDashboard.style.display = "none";
  adminLoginCard.style.display = "block";
  adminPasswordInput.value = "";
});

function resetForm() {
  editBusIdInput.value = "";
  busNumberInput.value = "";
  routeNameInput.value = "";
  stopsInput.value = "";
  formTitle.textContent = "Add New Bus Route";
  cancelEditBtn.style.display = "none";
}

cancelEditBtn.addEventListener("click", resetForm);

busForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const number = busNumberInput.value.trim();
  const routeName = routeNameInput.value.trim().toUpperCase();
  const stops = stopsInput.value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!number || !routeName || stops.length === 0) {
    alert("Please enter bus number, route name, and at least one stop.");
    return;
  }

  const existingId = editBusIdInput.value;
  const id = existingId || "bus-" + Date.now();

  await saveBus({ id, number, routeName, stops });
  resetForm();
  alert("Bus route saved successfully!");
});

function renderAdminList() {
  adminBusList.innerHTML = "";
  adminBuses.forEach((bus) => {
    const div = document.createElement("div");
    div.className = "admin-bus-card";
    div.innerHTML = `
      <div class="admin-bus-header">
        <div>
          <strong>${bus.number} &mdash; ${bus.routeName}</strong>
          <div class="bus-item-sub">${(bus.stops || []).length} stops</div>
        </div>
        <div style="display:flex; gap:8px;">
          <button class="btn btn-outline btn-sm" data-action="edit">Edit</button>
          <button class="btn btn-danger btn-sm" data-action="delete">Delete</button>
        </div>
      </div>
      <div class="bus-item-sub">${(bus.stops || []).join(" &rarr; ")}</div>
    `;

    div.querySelector('[data-action="edit"]').addEventListener("click", () => {
      editBusIdInput.value = bus.id;
      busNumberInput.value = bus.number;
      routeNameInput.value = bus.routeName;
      stopsInput.value = (bus.stops || []).join(", ");
      formTitle.textContent = `Edit ${bus.number}`;
      cancelEditBtn.style.display = "inline-flex";
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    div.querySelector('[data-action="delete"]').addEventListener("click", async () => {
      if (confirm(`Delete ${bus.number} (${bus.routeName})?`)) {
        await deleteBus(bus.id);
      }
    });

    adminBusList.appendChild(div);
  });
}

subscribeBuses((list) => {
  adminBuses = list;
  renderAdminList();
});
