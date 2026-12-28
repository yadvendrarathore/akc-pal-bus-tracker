# College Bus Tracking System

A mobile-first, live GPS **College Bus Tracking System** built with **HTML, CSS, JavaScript, Leaflet.js (OpenStreetMap)**, and **Firebase Realtime Database**.

- **No booking system**
- **No timetable**
- **No fees/prices anywhere**
- **Students need NO login**
- **Drivers share live GPS straight from their phone browser** (no separate app needed)

---

## Project Structure

```text
college-bus-tracker/
├── index.html          # Homepage ("I am a Student" & "I am a Driver")
├── student.html        # Student live tracking map, stop search & route stops
├── driver.html         # Driver login & GPS trip-sharing dashboard
├── admin.html          # Admin panel (Add / Edit / Delete buses, routes & stops)
├── css/
│   └── style.css       # Mobile-first blue/white responsive stylesheet
├── js/
│   ├── data.js         # Seed data for Buses 1–20 + Haversine & helpers
│   ├── firebase-config.js  # Firebase Realtime DB config + Local Demo fallback
│   ├── student.js      # Student map, smooth marker animation & live updates
│   ├── driver.js       # Geolocation watchPosition GPS broadcaster
│   └── admin.js        # Admin CRUD operations
└── README.md
```

---

## Quick Test (No Firebase Needed Yet)

Out of the box, the app runs in **Local Demo Mode** using `localStorage` so you can test everything immediately:
1. Open `index.html` in your browser.
2. Open **Driver Panel** (`driver.html`) in one tab, login with **`driver123`**, select a bus, and click **START TRIP**.
3. Open **Student Tracker** (`student.html`) in another tab on the same browser and watch the bus update live!
4. Open **Admin Panel** (`admin.html`), login with **`admin123`**, to add/edit/delete buses and stops.

---

## Step-by-Step Firebase Setup (For Multi-Device Live Tracking)

1. Go to [Firebase Console](https://console.firebase.google.com/) and sign in.
2. Click **Add project** and give it a name (e.g. `college-bus-tracker`).
3. In the left menu, open **Build → Realtime Database → Create Database**.
   - Choose a location close to you.
   - Select **Start in test mode** (for college demo) and click **Enable**.
4. Click the gear icon (**Project Settings**) → **General** → scroll to **Your apps** → click the **Web (`</>`)** icon.
5. Register the app and copy the `firebaseConfig` object shown.
6. Open [`js/firebase-config.js`](js/firebase-config.js) and replace the placeholder values inside `FIREBASE_CONFIG`:
   ```js
   const FIREBASE_CONFIG = {
     apiKey: "YOUR_API_KEY",
     authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
     databaseURL: "https://YOUR_PROJECT_ID-default-rtdb.firebaseio.com",
     projectId: "YOUR_PROJECT_ID",
     storageBucket: "YOUR_PROJECT_ID.appspot.com",
     messagingSenderId: "YOUR_SENDER_ID",
     appId: "YOUR_APP_ID"
   };
   ```
7. **Recommended**: Also change `DRIVER_PASSWORD` and `ADMIN_PASSWORD` in `js/firebase-config.js`.
8. Save the file! The blue banner at the top of each page will switch to **"Live Cloud Sync (Firebase Realtime Database)"**.
   - On first load, `js/firebase-config.js` automatically seeds all 20 buses into Firebase under `/buses`.

---

## How to Deploy for Free (HTTPS Required for Phone GPS)

> Mobile browsers only allow `navigator.geolocation` on **HTTPS** websites (or `localhost`).

### Option 1: GitHub Pages (Free & Easy)
1. Create a new GitHub repository and upload all files from `college-bus-tracker/`.
2. Go to **Settings → Pages**.
3. Under **Source**, choose `main` branch and `/ (root)` folder, then click **Save**.
4. Your live HTTPS URL will be ready in ~1 minute!

### Option 2: Netlify Drop (Fastest)
1. Go to [app.netlify.com/drop](https://app.netlify.com/drop).
2. Drag and drop the `college-bus-tracker` folder.
3. Netlify gives you an instant HTTPS URL.

---

## Viva Explanation Notes

- **Live Location**: `driver.js` uses `navigator.geolocation.watchPosition()` and throttles updates to every **~3.5 seconds**, writing `{ active, lat, lng, status, updatedAt }` to Firebase `/live/{busId}`.
- **Real-time Updates**: `student.js` attaches a Firebase `.on("value")` listener so the student's map updates **automatically without refreshing the page**.
- **Smooth Marker Movement**: `animateMarkerTo()` interpolates latitude/longitude over 800ms using `requestAnimationFrame`.
- **Nearest Stop & ETA**: `haversineKm()` in `js/data.js` computes the great-circle distance between the live bus GPS and each stop; ETA is estimated using an average bus speed of ~30 km/h.
- **No API Key for Maps**: Uses **Leaflet.js** + **OpenStreetMap** tiles (`https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png`).
