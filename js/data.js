/* ============================================================
   College Bus Tracking System - Real Bus Seed Data
   ============================================================
   Buses 1 to 16: Extracted from the uploaded route sheets
                  (Time & Yearly Fee completely ignored).
   Buses 17 to 20: Taken from the text list provided.

   Note on coordinates:
   Approximate latitude/longitude coordinates around Gargoti,
   Radhanagari, Kolhapur, Kagal, Nippani, Gadhinglaj & Ajara
   are generated automatically for route pins when a bus is
   first loaded. When the Driver turns on live GPS, the REAL
   browser GPS location replaces the bus marker on the map.
   ============================================================ */

const DEFAULT_CENTER = { lat: 16.3185, lng: 74.1425 }; // Gargoti / College area

// Anchor coordinates (approximate) for major starting towns so each route
// fans out realistically toward Gargoti / College on the Leaflet map.
const ROUTE_ANCHORS = {
  1:  { lat: 16.4150, lng: 74.0200 }, // Aini
  2:  { lat: 16.4125, lng: 73.9920 }, // Radhanagari
  3:  { lat: 16.3820, lng: 73.9520 }, // Kalamwadi
  4:  { lat: 16.5050, lng: 74.0350 }, // Shirgon / Kambalwadi
  5:  { lat: 16.5120, lng: 74.0600 }, // Rashivade
  6:  { lat: 16.5250, lng: 74.0950 }, // Thikpurli
  7:  { lat: 16.5450, lng: 74.1200 }, // Mhalsawade
  8:  { lat: 16.6800, lng: 74.2200 }, // Kolhapur (Washi Naka)
  9:  { lat: 16.5780, lng: 74.3160 }, // Kagal
  10: { lat: 16.5200, lng: 74.2300 }, // Bachani
  11: { lat: 16.4950, lng: 74.2700 }, // Mhakave
  12: { lat: 16.4580, lng: 74.2600 }, // Chikhali
  13: { lat: 16.4450, lng: 74.3150 }, // Benigre
  14: { lat: 16.3980, lng: 74.3800 }, // Nippani
  15: { lat: 16.2280, lng: 74.3550 }, // Gadhinglaj
  16: { lat: 16.1180, lng: 74.2120 }, // Ajara
  17: { lat: 16.4600, lng: 74.0800 }, // Tambale
  18: { lat: 16.4400, lng: 74.1200 }, // Mathagaon
  19: { lat: 16.4750, lng: 74.1600 }, // Minche
  20: { lat: 16.4300, lng: 74.1900 }  // Chimane
};

const SEED_BUSES = [
  {
    id: "bus-1",
    number: "Bus 1",
    routeName: "AINI",
    stops: [
      "Aini", "Talewadi", "Ategaon", "Pandewadi", "Dhengewadi",
      "Kasarwada", "Kasarputale", "Sarwade", "Malave", "Undarwadi",
      "Boravade", "Mudal", "Koor", "Madilge", "Kalnakwadi",
      "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-2",
    number: "Bus 2",
    routeName: "RADHANAGARI",
    stops: [
      "Padali", "Hattimahal", "Radhanagari", "Manjar Khind", "Solankur",
      "Sulambi", "Nartawade", "Mangewadi", "Sarwade", "Undarwadi",
      "Mudal", "Koor", "Madilge", "Kalnakwadi", "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-3",
    number: "Bus 3",
    routeName: "KALAMWADI",
    stops: [
      "Kalamwadi", "Farale Fata", "Lingachiwadi", "Panori", "Bhujavade",
      "Mallewadi", "Mogharde", "Solankur", "Sulambi", "Nartawade",
      "Mangewadi", "Sarwade", "Undarwadi", "Mudal", "Koor",
      "Konavde", "Nilpan", "Darwad", "Mhasave", "Jotiba Mandir", "Gargoti"
    ]
  },
  {
    id: "bus-4",
    number: "Bus 4",
    routeName: "SHIRGON",
    stops: [
      "Kambalwadi", "Tarsambale", "Kantewadi", "Tarale", "Piral",
      "Sonyachi Shiroli", "Kuditre", "Karanjpen", "Gudalwadi", "Gudal",
      "Khendi Varavade", "Akanur", "Mangoli", "Mangewadi", "Sarwade",
      "Undarwadi", "Mudal", "Koor", "Madilge", "Kalnakwadi",
      "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-5",
    number: "Bus 5",
    routeName: "RASHIVADE",
    stops: [
      "Rashivade", "Yelavade", "Kodawade", "Mohade", "Chapodi",
      "Pungaon", "Rashivade Kh", "Shirgaon", "Amjai Vharavade", "Avali",
      "Anaje", "Khendi Varavade", "Akanur", "Mangoli", "Mangewadi",
      "Sarwade", "Undarwadi", "Mudal", "Koor", "Madilge",
      "Kalnakwadi", "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-6",
    number: "Bus 6",
    routeName: "THIKPURLI",
    stops: [
      "Shirase", "Bhopalwadi", "Bargewadi", "Koulav", "Ghotavde",
      "Bhogavati", "Thikpurli", "Dherewadi", "Kuradwadi", "Pimpalwadi",
      "Baradwadi", "Jigewadi", "Talashi", "Arjunwada", "Titave",
      "Turambe", "M Kasarwada", "Bidri", "Mudal", "Koor",
      "Madilge", "Kalnakwadi", "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-7",
    number: "Bus 7",
    routeName: "MHALSAWADE",
    stops: [
      "Kanchanwadi", "Mhalsawade", "Bhatnwadi", "Sadoli Khalsa", "Haldi",
      "Kothali", "Kurukli", "Parite", "Thikpurli", "Shelewadi",
      "Chandre", "Talashi", "Arjunwada Fata", "Turambe", "M Kasarwada",
      "Bidri", "Mudal", "Koor", "Madilge", "Kalnakwadi",
      "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-8",
    number: "Bus 8",
    routeName: "KOLHAPUR",
    stops: [
      "Washi Naka", "Sambhajinagar", "Kalmaba", "Jaital Fata", "Dindnerli Fata",
      "Ispurl", "Wadakshivale Fata", "Yevti", "Chuye Fata", "Kavane Fata",
      "Nighve", "Shelewadi", "Chandre", "Talashi", "Arjunwada Fata",
      "Turambe", "M Kasarwada", "Bidri", "Mudal", "Koor",
      "Madilge", "Kalnakwadi", "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-9",
    number: "Bus 9",
    routeName: "KAGAL",
    stops: [
      "Kagal", "Vandur Fata", "Shidanerli", "Nadikinara", "Bamani Fata",
      "Shendur Fata", "Kenavade Fata", "Pimpalgaon Bk", "Malage Kh", "Malge Bk",
      "Bhadgaon", "Kurani", "Nidhori", "Adnapur", "Waghapur",
      "Vhangutti", "Koor", "Madilge", "Kalnakwadi", "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-10",
    number: "Bus 10",
    routeName: "BACHANI",
    stops: [
      "Nandgaon", "Khebavde", "Sakhe", "Bachani", "Kembali",
      "Chandekarwadi", "Kasaba Walave", "Walave Kh", "Bidri", "Mudal",
      "Koor", "Madilge", "Kalnakwadi", "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-11",
    number: "Bus 11",
    routeName: "MHAKAVE",
    stops: [
      "Mhakave", "Anur", "Bange", "Borambe", "Kenavade Fata",
      "Sawarde Bk", "Sawarde Kh", "Chundal", "Sonali", "Nidhori",
      "Adnapur", "Waghapur", "Vhangutti", "Koor", "Madilge",
      "Kalnakwadi", "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-12",
    number: "Bus 12",
    routeName: "CHIKHALI",
    stops: [
      "Khadkewada", "Chikhali", "Kaulge", "Bastawde", "Sonage",
      "Hambirav Nagur", "Kurukali", "Surupali", "Yamge", "Shindewadi",
      "Murgud", "Chimgaon", "Gangapur", "Madilage", "Kalnakwadi",
      "Khanapur", "Gargoti"
    ]
  },
  {
    id: "bus-13",
    number: "Bus 13",
    routeName: "BENIGRE",
    stops: [
      "Benigre", "Hamidwada", "Arjunwada", "Nandyal", "Allahabad",
      "Mhasa Belewadi", "Haldawade", "Dawlatwadi", "Murgud", "Chimgaon",
      "Avchitwadi", "Thanewadi", "Bolavi", "Nangargon"
    ]
  },
  {
    id: "bus-14",
    number: "Bus 14",
    routeName: "NIPPANI",
    stops: [
      "Nippani", "Arjuni Fata", "Lingnoor Fata", "Kardyal", "Jainyal",
      "Mugali", "Balegol", "Sagalewadi", "Kapasi", "Allahabad",
      "Kasari", "Hasur Fata", "Pangire", "Mhanganur"
    ]
  },
  {
    id: "bus-15",
    number: "Bus 15",
    routeName: "GADHINGLAJ",
    stops: [
      "Gadhinglaj", "Mal Lingnur", "Beknal", "Kadgaon", "Dagadi Shippur Fata",
      "Mumewadi", "Bhairewadi Fata", "Madhyal", "Vadgaon", "Kalama Belewadi",
      "Dhamane", "Bamane Fata", "Pangire", "Mangnoor"
    ]
  },
  {
    id: "bus-16",
    number: "Bus 16",
    routeName: "AJARA",
    stops: [
      "Ajara Bus Stand", "Sulgaon Fata", "Sohale Fata", "Munguswadi", "Hajguli Fata",
      "Khed Fata", "Madilge", "Bhadavan Fata", "Masewadi Fata", "Halewadi Fata",
      "Ardal Fata", "Pendarwadi", "Uttur", "Belewadi Fata", "Pimpalgaon",
      "Bamane Fata", "Pangire", "Pangire Fata", "Mhanganur"
    ]
  },
  {
    id: "bus-17",
    number: "Bus 17",
    routeName: "TAMBALE",
    stops: [
      "Tambale", "Tambale Phata", "Kumbharwadi", "Dhamod", "Titave",
      "Tarle", "Shelkewadi", "Chuye", "Vadange", "College (YCKM)"
    ]
  },
  {
    id: "bus-18",
    number: "Bus 18",
    routeName: "MATHAGAON",
    stops: [
      "Mathagaon", "Mathagaon Phata", "Kumbharwadi", "Dhamod", "Kasarwadi",
      "Titave", "Koulav", "Tarle", "Shelkewadi", "Chuye",
      "Vadange", "College (YCKM)"
    ]
  },
  {
    id: "bus-19",
    number: "Bus 19",
    routeName: "MINCHE",
    stops: [
      "Minche", "Minche Phata", "Kumbharwadi", "Dhamod", "Titave",
      "Tarle", "Shelkewadi", "Chuye", "Vadange", "College (YCKM)"
    ]
  },
  {
    id: "bus-20",
    number: "Bus 20",
    routeName: "CHIMANE",
    stops: [
      "Chimane", "Chimane Phata", "Kumbharwadi", "Dhamod", "Titave",
      "Tarle", "Shelkewadi", "Chuye", "Vadange", "College (YCKM)"
    ]
  }
];

/**
 * Generates approximate lat/lng coordinates along a route from its start town
 * to the College/Gargoti area so stop pins and polylines display cleanly on the map.
 */
function buildStopCoords(bus) {
  const numMatch = (bus.number || "").match(/\d+/);
  const num = numMatch ? parseInt(numMatch[0], 10) : 1;
  const start = ROUTE_ANCHORS[num] || { lat: 16.45, lng: 74.05 };
  const end = DEFAULT_CENTER;
  const total = Math.max(bus.stops.length - 1, 1);

  return bus.stops.map((name, i) => {
    const t = i / total;
    // Slight sinusoidal curve so routes look natural rather than rigid lines
    const curve = Math.sin(t * Math.PI) * 0.008 * (num % 2 === 0 ? 1 : -1);
    return {
      name: name,
      lat: Number((start.lat + (end.lat - start.lat) * t + curve).toFixed(5)),
      lng: Number((start.lng + (end.lng - start.lng) * t - curve).toFixed(5))
    };
  });
}

/**
 * Haversine formula to compute distance between two GPS points in kilometers.
 * Great talking point for viva!
 */
function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371; // Earth radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/**
 * Formats seconds ago into a human-friendly string.
 */
function formatSecondsAgo(timestampMs) {
  if (!timestampMs) return "No updates yet";
  const sec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (sec < 5) return "Just now";
  if (sec < 60) return `${sec} seconds ago`;
  const min = Math.floor(sec / 60);
  if (min === 1) return "1 minute ago";
  if (min < 60) return `${min} minutes ago`;
  const hrs = Math.floor(min / 60);
  return `${hrs} hour${hrs > 1 ? "s" : ""} ago`;
}
