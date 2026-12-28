const crypto = require('crypto');

const DATASET_VERSION = 'saace-pal-18buses-road-v3';

function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

// Reference bounding box covering Kolhapur District bus corridors (Aini/Radhanagari/Kolhapur/Kagal/Nippani/Ajara/Tambale -> Pal)
const GEO_REF = { minLat: 16.085, maxLat: 16.755, minLng: 73.950, maxLng: 74.420 };

function latLngToXy(lat, lng) {
  const x = ((lng - GEO_REF.minLng) / (GEO_REF.maxLng - GEO_REF.minLng)) * 1000;
  const y = ((GEO_REF.maxLat - lat) / (GEO_REF.maxLat - GEO_REF.minLat)) * 640;
  return {
    x: +Math.max(25, Math.min(975, x)).toFixed(1),
    y: +Math.max(25, Math.min(615, y)).toFixed(1)
  };
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const a =
    Math.sin(toRad(lat2 - lat1) / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(toRad(lng2 - lng1) / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Verified anchor GPS coordinates for towns/villages in Kolhapur district & Pal Campus (855G+9PW)
const ANCHORS = {
  'pal college': [16.308487, 74.176828],
  'pal': [16.308487, 74.176828],
  'gargoti': [16.3159, 74.1442],
  'khanapur': [16.3340, 74.1490],
  'kalnakwadi': [16.3455, 74.1535],
  'madilge': [16.3610, 74.1602],
  'madilage': [16.3610, 74.1602],
  'koor': [16.3820, 74.1545],
  'mudal': [16.4014, 74.1464],
  'bidri': [16.4299, 74.1371],
  'sarwade': [16.4085, 74.0958],
  'undarwadi': [16.4050, 74.1210],
  'mangewadi': [16.4210, 74.0900],
  'solankur': [16.4180, 74.0280],
  'radhanagri': [16.4121, 73.9832],
  'padali': [16.4320, 73.9560],
  'kalmawadi': [16.3500, 74.0167],
  'aini': [16.3420, 73.9880],
  'kambalwadi': [16.4700, 73.9920],
  'piral': [16.4620, 74.0210],
  'rashivade': [16.5531, 74.0898],
  'shirgaon': [16.4890, 74.0720],
  'khendi varavade': [16.4450, 74.0690],
  'akanur': [16.4360, 74.0770],
  'mangoli': [16.4290, 74.0840],
  'shirase': [16.5650, 74.1250],
  'thikapurli': [16.5047, 74.1187],
  'talashi': [16.4680, 74.1240],
  'turambe': [16.4480, 74.1310],
  'm kasarwada': [16.4380, 74.1340],
  'kanchanwadi': [16.6520, 74.0620],
  'parite': [16.6300, 74.0800],
  'washi naka': [16.6417, 74.1724],
  'kalmaba': [16.6250, 74.1760],
  'ispurli': [16.5780, 74.1600],
  'shelewadi': [16.5010, 74.1320],
  'chandre': [16.4860, 74.1280],
  'kagal': [16.5770, 74.3154],
  'kenavade fata': [16.4950, 74.2650],
  'nidhori': [16.4180, 74.2120],
  'adnapur': [16.4040, 74.1980],
  'waghapur': [16.3940, 74.1860],
  'vhangutti': [16.3860, 74.1720],
  'sakhe': [16.5850, 74.1990],
  'bachani': [16.5284, 74.1904],
  'mhakave': [16.4706, 74.2830],
  'khadkewada': [16.7300, 74.1920],
  'chikhli': [16.7234, 74.1907],
  'hamidwada': [16.4259, 74.2836],
  'murgud': [16.3945, 74.1907],
  'muragud': [16.3945, 74.1907],
  'chimgon': [16.3780, 74.1940],
  'benigre': [16.4490, 74.3260],
  'allhabad': [16.4210, 74.2940],
  'alhabad': [16.4210, 74.2940],
  'nangargon': [16.3320, 74.1980],
  'mangnoor': [16.3220, 74.2120],
  'pangire': [16.3020, 74.2280],
  'nippani': [16.3980, 74.3795],
  'kapasi': [16.3420, 74.2920],
  'gadhinglaj': [16.2229, 74.3501],
  'kadgaon': [16.2359, 74.3041],
  'madhyal': [16.2650, 74.2520],
  'ajara bus stand': [16.1161, 74.2110],
  'uttur': [16.2372, 74.2542],
  'pimpalgon': [16.2780, 74.2140],
  'tambale': [16.1795, 73.9994],
  'vesarde': [16.2280, 74.0580],
  'pushnagr': [16.2827, 74.1430],
  'nitawade': [16.2346, 74.0686],
  'girgon': [16.3640, 74.0840],
  'minche': [16.3424, 74.1105],
  'darwad': [16.3290, 74.1240],
  'chimane': [16.2358, 74.2018],
  'didewadi': [16.2920, 74.1920],
  'barave': [16.3020, 74.1820]
};

function norm(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function makeStopId(name) {
  return 'STP-' + norm(name).replace(/\s+/g, '-').toUpperCase().slice(0, 20);
}

function makeStopCode(name) {
  const clean = name.replace(/[^A-Za-z]/g, '').toUpperCase();
  return (clean.slice(0, 3) || 'STP');
}

// Interpolate missing village coordinates smoothly between nearest anchored stops along each route
function assignRouteStopCoords(rawStops, stopsMap) {
  const n = rawStops.length;
  const known = rawStops.map((st, idx) => {
    const key = norm(st[0]);
    if (ANCHORS[key]) return { idx, lat: ANCHORS[key][0], lng: ANCHORS[key][1] };
    const existing = stopsMap.get(makeStopId(st[0]));
    if (existing) return { idx, lat: existing.lat, lng: existing.lng };
    return null;
  });

  // Fallback endpoints if start/end not anchored
  const firstKnown = known.find(Boolean) || { idx: 0, lat: 16.35, lng: 74.10 };
  const lastKnown = [...known].reverse().find(Boolean) || { idx: n - 1, lat: 16.308487, lng: 74.176828 };

  for (let i = 0; i < n; i++) {
    const id = makeStopId(rawStops[i][0]);
    if (stopsMap.has(id)) continue;

    let lat, lng;
    if (known[i]) {
      lat = known[i].lat;
      lng = known[i].lng;
    } else {
      let prev = null;
      let next = null;
      for (let p = i - 1; p >= 0; p--) if (known[p]) { prev = known[p]; break; }
      for (let q = i + 1; q < n; q++) if (known[q]) { next = known[q]; break; }
      if (!prev) prev = firstKnown;
      if (!next) next = lastKnown;
      const span = Math.max(1, next.idx - prev.idx);
      const t = (i - prev.idx) / span;
      lat = prev.lat + (next.lat - prev.lat) * t;
      lng = prev.lng + (next.lng - prev.lng) * t;
    }

    const xy = latLngToXy(lat, lng);
    stopsMap.set(id, {
      id,
      name: rawStops[i][0],
      code: makeStopCode(rawStops[i][0]),
      lat: +lat.toFixed(6),
      lng: +lng.toFixed(6),
      isAnchor: Boolean(ANCHORS[norm(rawStops[i][0])]),
      x: xy.x,
      y: xy.y,
      zone: i === n - 1 ? 'Pal Campus' : 'Kolhapur Dist.',
      landmarks: rawStops[i][0] === 'SAACE Campus, Pal' ? '855G+9PW · Shri Anandrao Abitkar College of Engg.' : ''
    });
  }
}

// Color palette for all 20 distinct routes
const COLORS = [
  '#2563eb', '#059669', '#d97706', '#7c3aed', '#dc2626',
  '#0891b2', '#db2777', '#4f46e5', '#16a34a', '#ea580c',
  '#0284c7', '#9333ea', '#0d9488', '#ca8a04', '#e11d48',
  '#4338ca', '#15803d', '#b45309', '#6d28d9', '#be123c'
];

// Official 20 Bus Routes transcribed from Shri Anandrao Abitkar College of Engineering, Pal timetables
// Each stop tuple: [StopName, MorningTime, PerDayFee, MonthlyFee, YearlyFee]
const RAW_ROUTES = [
  {
    num: 1, name: 'Aini Bus 1', driver: 'Adamapure', brand: 'BharatBenz', busNo: '6274', capacity: 40,
    stops: [
      ['Aini', '08:00', 72, 1872, 20592], ['Talewadi', '08:05', 70, 1820, 20020],
      ['Ategaov', '08:15', 66, 1716, 18876], ['Pandewadi', '08:25', 62, 1612, 17732],
      ['Dhengewadi', '08:30', 60, 1560, 17160], ['Kasarwada', '08:35', 60, 1560, 17160],
      ['Kasarputale', '08:38', 58, 1508, 16588], ['Sarwade', '08:45', 44, 1144, 12584],
      ['Malave', '08:50', 44, 1144, 12584], ['Undarwadi', '08:55', 40, 1040, 11440],
      ['Mudal', '09:00', 32, 832, 9152], ['Koor', '09:05', 28, 728, 8008],
      ['Madilge', '09:08', 26, 676, 7436], ['Kalnakwadi', '09:15', null, 600, 6600],
      ['Khanapur', '09:20', null, 600, 6600], ['Gargoti', '09:25', null, 600, 6600]
    ]
  },
  {
    num: 2, name: 'Radhanagari Bus 2', driver: 'Jondhalekar', brand: 'Tata', busNo: 'New', capacity: 40,
    stops: [
      ['Padali', '07:50', 76, 1976, 21736], ['Hattimahal', '07:58', 72, 1872, 20592],
      ['Radhanagri', '08:15', 68, 1768, 19448], ['Manjar Khind', '08:20', 64, 1664, 18304],
      ['Solankur', '08:40', 56, 1456, 16016], ['Sulambi', '08:45', 48, 1248, 13728],
      ['Nartawde', '08:50', 46, 1196, 13156], ['Mangewadi', '08:53', 44, 1144, 12584],
      ['Sarwade', '08:55', 44, 1144, 12584], ['Undarwadi', '09:00', 40, 1040, 11440],
      ['Mudal', '09:05', 32, 832, 9152], ['Koor', '09:08', 28, 728, 8008],
      ['Madilge', '09:10', 26, 676, 7436], ['Kalnakwadi', '09:13', null, 600, 6600],
      ['Khanapur', '09:15', null, 600, 6600], ['Gargoti', '09:20', null, 600, 6600]
    ]
  },
  // NOTE: Kallamwadi Bus 3 omitted because it has no driver/bus info on the official roster sheet.
  {
    num: 4, name: 'Shirgon Bus 4', driver: 'Sayekar', brand: 'Tata', busNo: '6284', capacity: 50,
    stops: [
      ['Kambalwadi', '07:55', 60, 1560, 17160], ['Tarsambale', '07:56', 60, 1560, 17160],
      ['Kantewadi', '08:00', 60, 1560, 17160], ['Durgamadvad Fata', '08:05', 60, 1560, 17160],
      ['Tarale', '08:06', 60, 1560, 17160], ['Piral', '08:10', 76, 1976, 21736],
      ['Sonyachi Shiroli Fata', '08:18', 72, 1872, 20592], ['Kuditre', '08:22', 68, 1768, 19448],
      ['Karnjpen', '08:25', 64, 1664, 18304], ['Gudalwadi', '08:30', 58, 1508, 16588],
      ['Gudal', '08:32', 58, 1508, 16588], ['Khendi Varavade', '08:35', 54, 1404, 15444],
      ['Akanur', '08:42', 48, 1248, 13728], ['Mangoli', '08:50', 44, 1144, 12584],
      ['Mangewadi', '08:52', 44, 1144, 12584], ['Sarwade', '08:55', 44, 1144, 12584],
      ['Undarwadi', '09:00', 40, 1040, 11440], ['Mudal', '09:05', 32, 832, 9152],
      ['Koor', '09:08', 28, 728, 8008], ['Madilge', '09:10', 26, 676, 7436],
      ['Kalnakwadi', '09:13', null, 600, 6600], ['Khanapur', '09:15', null, 600, 6600],
      ['Gargoti', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 5, name: 'Rashivade Bus 5', driver: 'Dhere', brand: 'Tata', busNo: 'New', capacity: 50,
    stops: [
      ['Rashivade', '08:05', 76, 1976, 21736], ['Yelavade', '08:15', 74, 1924, 21164],
      ['Kodavade', '08:17', 72, 1872, 20592], ['Chapodi', '08:20', 70, 1820, 20020],
      ['Pungaon', '08:26', 68, 1768, 19448], ['Rashivade KH', '08:30', 64, 1664, 18304],
      ['Shirgaon', '08:33', 62, 1612, 17732], ['Amjai Vharvade', '08:35', 120, 3120, 34320],
      ['Avali', '08:40', 60, 1560, 17160], ['Anaje', '08:43', 56, 1456, 16016],
      ['Khendi Varavade', '08:45', 54, 1404, 15444], ['Akanur', '08:47', 48, 1248, 13728],
      ['Mangoli', '08:50', 44, 1144, 12584], ['Mangewadi', '08:53', 44, 1144, 12584],
      ['Sarwade', '08:55', 44, 1144, 12584], ['Undarwadi', '09:00', 40, 1040, 11440],
      ['Mudal', '09:05', 32, 832, 9152], ['Koor', '09:08', 28, 728, 8008],
      ['Madilge', '09:10', 26, 676, 7436], ['Kalnakwadi', '09:13', null, 600, 6600],
      ['Khanapur', '09:15', null, 600, 6600], ['Gargoti', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 6, name: 'Thikpurli Bus 6', driver: 'Vishnu Patil', brand: 'Tata', busNo: 'New', capacity: 40,
    stops: [
      ['Shirase', '08:00', 72, 1872, 20592], ['Bhopalwadi', '08:03', 72, 1872, 20592],
      ['Bargewadi', '08:05', 74, 1924, 21164], ['Koulav', '08:10', 72, 1872, 20592],
      ['Bhogavati', '08:15', 62, 1612, 17732], ['Thikapurli', '08:20', 66, 1716, 18876],
      ['Dherewadi', '08:25', 62, 1612, 17732], ['Kuradwadi', '08:27', 60, 1560, 17160],
      ['Pimpalwadi', '08:30', 58, 1508, 16588], ['Baradwadi', '08:32', 56, 1456, 16016],
      ['Chakreswarwadi', '08:35', 54, 1404, 15444], ['Jigewadi', '08:40', 54, 1404, 15444],
      ['Talashi', '08:45', 52, 1352, 14872], ['Arjunwada', '08:48', 50, 1300, 14300],
      ['Titave', '08:50', 50, 1300, 14300], ['Turambe', '08:52', 40, 1040, 11440],
      ['M Kasarwada', '08:55', 40, 1040, 11440], ['Bidri', '09:00', 38, 988, 10868],
      ['Mudal', '09:05', 32, 832, 9152], ['Koor', '09:08', 28, 728, 8008],
      ['Madilge', '09:10', 26, 676, 7436], ['Kalnakwadi', '09:13', null, 600, 6600],
      ['Khanapur', '09:15', null, 600, 6600], ['Gargoti', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 7, name: 'Kanchanwadi Bus 7', driver: 'Patil', brand: 'Tata', busNo: '6283', capacity: 50,
    stops: [
      ['Kanchanwadi', '08:00', 94, 2444, 26884], ['Mhalsawde', '08:03', 90, 2340, 25740],
      ['Bhatnwadi', '08:05', 88, 2288, 25168], ['Haldi', '08:10', 72, 1872, 20592],
      ['Kothali', '08:13', 72, 1872, 20592], ['Kurukli', '08:15', 70, 1820, 20020],
      ['Parite', '08:20', 70, 1820, 20020], ['Thikapurli', '08:30', 66, 1716, 18876],
      ['Shelewadi', '08:37', 56, 1456, 16016], ['Chandre', '08:40', 54, 1404, 15444],
      ['Talashi', '08:42', 52, 1352, 14872], ['Arjunwada Fata', '08:45', 50, 1300, 14300],
      ['Turambe', '08:47', 42, 1092, 12012], ['M Kasarwada', '08:50', 40, 1040, 11440],
      ['Bidri', '08:53', 38, 988, 10868], ['Mudal', '08:55', 32, 832, 9152],
      ['Koor', '09:00', 28, 728, 8008], ['Madilge', '09:05', 26, 676, 7436],
      ['Kalnakwadi', '09:10', null, 600, 6600], ['Khanapur', '09:13', null, 600, 6600],
      ['Gargoti', '09:15', null, 600, 6600]
    ]
  },
  {
    num: 8, name: 'Kolhapur Bus 8', driver: 'Ravi Shinde', brand: 'Tata', busNo: 'New', capacity: 50,
    stops: [
      ['Washi Naka', '08:00', 112, 2912, 32032], ['Kalmaba', '08:05', 106, 2756, 30316],
      ['Jaital Fata', '08:15', 96, 2496, 27456], ['Dindnerli Fata', '08:20', 84, 2184, 24024],
      ['Ispurli', '08:25', 78, 2028, 22308], ['Wadakshivale Phata', '08:26', 74, 1924, 21164],
      ['Yevti', '08:27', 72, 1872, 20592], ['Chuye Fata', '08:30', 70, 1820, 20020],
      ['Kavane Fata', '08:32', 68, 1768, 19448], ['Nighve', '08:35', 64, 1664, 18304],
      ['Shelewadi', '08:37', 56, 1456, 16016], ['Chandre', '08:40', 54, 1404, 15444],
      ['Talashi', '08:42', 52, 1352, 14872], ['Arjunwada Fata', '08:45', 50, 1300, 14300],
      ['Turambe', '08:47', 42, 1092, 12012], ['M Kasarwada', '08:50', 40, 1040, 11440],
      ['Bidri', '08:53', 38, 988, 10868], ['Mudal', '08:55', 32, 832, 9152],
      ['Koor', '09:00', 28, 728, 8008], ['Madilge', '09:05', 26, 676, 7436],
      ['Kalnakwadi', '09:10', null, 600, 6600], ['Khanapur', '09:13', null, 600, 6600],
      ['Gargoti', '09:15', null, 600, 6600]
    ]
  },
  {
    num: 9, name: 'Kagal Bus 9', driver: 'Deepak Patil', brand: 'BharatBenz', busNo: '5764', capacity: 40,
    stops: [
      ['Kagal', '08:00', 92, 2392, 26312], ['Shidanerli', '08:05', 82, 2132, 23452],
      ['Nadikinara', '08:08', 80, 2080, 22880], ['Bamani Fata', '08:15', 70, 1820, 18876],
      ['Shendur Fata', '08:20', 68, 1768, 16016], ['Kenavade Fata', '08:25', 66, 1716, 18876],
      ['Pimpalgaon Bk', '08:30', 56, 1456, 16016], ['Chaundal', '08:35', 54, 1404, 15444],
      ['Malage Kh', '08:40', 52, 1352, 14872], ['Malge Bk', '08:42', 48, 1248, 13728],
      ['Bhadagon', '08:45', 44, 1144, 12584], ['Kurani', '08:50', 42, 1092, 12012],
      ['Nidhori', '08:53', 38, 988, 10868], ['Adnapur', '09:00', 36, 936, 10296],
      ['Waghapur', '09:05', 34, 884, 9724], ['Vhangutti', '09:07', 30, 780, 8580],
      ['Koor', '09:10', 28, 728, 8008], ['Madilge', '09:13', 26, 676, 7436],
      ['Kalnakwadi', '09:20', null, 600, 6600], ['Khanapur', '09:22', null, 600, 6600],
      ['Gargoti', '09:25', null, 600, 6600]
    ]
  },
  {
    num: 10, name: 'Bachani Bus 10', driver: 'Sankpal', brand: 'BharatBenz', busNo: '5762', capacity: 40,
    stops: [
      ['Sakhe', '08:00', 70, 1820, 20020], ['Khebavde', '08:10', 80, 2080, 22880],
      ['Nandagov', '08:20', 84, 2184, 24024], ['Nagav', '08:30', 80, 2080, 22880],
      ['Vakshivaly', '08:32', 72, 1872, 20592], ['Bachani', '08:33', 68, 1768, 19448],
      ['Kembali', '08:35', 66, 1716, 18876], ['Belavale', '08:38', 58, 1508, 16588],
      ['Chandekarwadi', '08:40', 56, 1456, 19448], ['Kasaba Walave', '08:44', 56, 1456, 18876],
      ['Walave Kh', '08:48', 44, 1144, 16588], ['Bidri', '09:00', 38, 988, 16016],
      ['Mudal', '09:10', 32, 832, 16016], ['Koor', '09:12', 28, 728, 12584],
      ['Madilge', '09:15', 26, 676, 10868], ['Kalnakwadi', '09:17', null, 600, 9152],
      ['Khanapur', '09:20', null, 600, 8008], ['Gargoti', '09:25', null, 600, 7436]
    ]
  },
  {
    num: 11, name: 'Mhakave Bus 11', driver: 'Morbale', brand: 'Tata', busNo: '8349', capacity: 50,
    stops: [
      ['Mhakave', '08:00', 68, 1768, 19448], ['Anur', '08:10', 62, 1612, 17732],
      ['Borambe', '08:15', 66, 1716, 18876], ['Kenavade Fata', '08:20', 62, 1612, 17732],
      ['Sawarde Bk', '08:25', 56, 1456, 16016], ['Sawarde Kh', '08:30', 58, 1508, 16588],
      ['Sonali', '08:45', 42, 1092, 12012], ['Nidhori', '08:50', 38, 988, 10868],
      ['Adnapur Vaghapur Fata', '08:55', 36, 936, 10296], ['Waghapur', '09:00', 34, 884, 9724],
      ['Vhangutti', '09:03', 30, 780, 8580], ['Koor', '09:05', 28, 728, 8008],
      ['Madilge', '09:08', 26, 676, 7436], ['Kalnakwadi', '09:10', null, 600, 6600],
      ['Khanapur', '09:15', null, 600, 6600], ['Gargoti', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 12, name: 'Chikhali Bus 12', driver: 'Deepak Patil', brand: 'Tata', busNo: 'New', capacity: 50,
    stops: [
      ['Khadkewada', '08:00', 60, 1560, 17160], ['Chikhli', '08:10', 64, 1664, 18304],
      ['Kaulge', '08:15', 60, 1560, 17160], ['Bastavde Fata', '08:20', 54, 1404, 15444],
      ['Hamidwada', '08:25', 56, 1456, 16016], ['Songe', '08:30', 56, 1456, 16016],
      ['Kurukali', '08:45', 54, 1404, 15444], ['Surupali', '08:50', 52, 1352, 14872],
      ['Yemge', '08:55', 44, 1144, 12584], ['Shindewadi', '09:00', 42, 1092, 12012],
      ['Murgud', '09:03', 40, 1040, 11440], ['Chimgon', '09:05', 32, 832, 9152],
      ['Gangapur', '09:08', 26, 676, 7436], ['Madilage', '09:10', null, 600, 6600],
      ['Kalnakwadi', '09:15', null, 600, 6600], ['Khanapur', '09:18', null, 600, 6600],
      ['Gargoti', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 13, name: 'Hamidwada / Murgud Bus 13', driver: 'Navantha', brand: 'BharatBenz', busNo: '6276', capacity: 40,
    stops: [
      ['Benigre', '08:00', 44, 1144, 12584], ['Nandyal', '08:05', 38, 988, 10868],
      ['Allhabad', '08:10', 32, 832, 9152], ['Mhasa Belewadi', '08:15', 30, 780, 8580],
      ['Haldawade', '08:25', 36, 936, 10296], ['Dawlatwadi', '08:30', 44, 1144, 12584],
      ['Muragud', '08:45', 40, 1040, 11440], ['Chimgon', '08:50', 34, 884, 9724],
      ['Avchitwadi', '08:55', 28, 728, 8008], ['Thanewadi', '09:05', 26, 676, 7436],
      ['Bolavi', '09:10', null, 600, 6600], ['Nangargon', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 14, name: 'Nippani Bus 14', driver: 'Bhosale', brand: 'Tata', busNo: '5142', capacity: 50,
    stops: [
      ['Nippani', '08:10', 64, 1664, 18304], ['Arjuni Fata', '08:15', 60, 1560, 17160],
      ['Lingnoor Fata', '08:20', 56, 1456, 16016], ['Kardyal', '08:25', 44, 1144, 12584],
      ['Jainyal', '08:30', 40, 1040, 11440], ['Mugali', '08:32', 42, 1092, 12012],
      ['Sagalewadi', '08:38', 80, 2080, 22880], ['Balegol', '08:45', 46, 1196, 13156],
      ['Kapasi', '08:55', 32, 832, 9152], ['Alhabad', '09:00', 28, 728, 8008],
      ['Kasari', '09:05', null, 600, 6600], ['Hasur Fata', '09:10', null, 600, 6600],
      ['Pangire', '09:15', null, 600, 6600], ['Mhanganur', '09:18', null, 600, 6600],
      ['Nangargon', '09:20', null, 300, 3300]
    ]
  },
  {
    num: 15, name: 'Gadhinglaj Bus 15', driver: 'Vishal', brand: 'Tata', busNo: '6331', capacity: 50,
    stops: [
      ['Gadhinglaj', '08:00', 80, 2080, 22880], ['Mal Lingnur', '08:05', 76, 1976, 21736],
      ['Beknal', '08:10', 70, 1820, 20020], ['Kadgaon', '08:15', 64, 1664, 18304],
      ['Dagadi Shippur Fata', '08:20', 56, 1456, 16016], ['Mumewadi', '08:25', 42, 1092, 12012],
      ['Bhairewadi Fhata', '08:30', 36, 936, 10296], ['Madhyal', '08:35', 30, 780, 8580],
      ['Vadgon', '08:40', null, 600, 6600], ['Kalama Belewadi', '09:00', null, 600, 6600],
      ['Dhamane', '09:05', null, 600, 6600], ['Pangire', '09:10', null, 600, 6600],
      ['Mangnoor', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 16, name: 'Ajara Bus 16', driver: 'Gurav', brand: 'Tata', busNo: '5141', capacity: 50,
    stops: [
      ['Ajara Bus Stand', '08:10', 76, 1976, 21736], ['Sulgon Fata', '08:16', 70, 1820, 20020],
      ['Sohale Fata', '08:20', 64, 1664, 18304], ['Munguswadi', '08:22', 64, 1664, 18304],
      ['Hajguli Fata', '08:24', 64, 1664, 18304], ['Khed Fata', '08:25', 62, 1612, 17732],
      ['Madilge', '08:27', 60, 1560, 17160], ['Bhadavan Fata', '08:30', 58, 1508, 16588],
      ['Masewadi Fata', '08:35', 50, 1300, 14300], ['Halewadi Fata', '08:37', 50, 1300, 14300],
      ['Ardal Fata', '08:39', 44, 1144, 12584], ['Pedrewadi Fata', '08:42', 42, 1092, 12012],
      ['Uttur', '08:45', 40, 1040, 11440], ['Belewadi Fata', '09:00', 30, 780, 8580],
      ['Pimpalgon', '09:05', 26, 676, 7436], ['Bamane Fhata', '09:10', null, null, 6600],
      ['Pangire', '09:15', null, null, 6600], ['Pangire Phata', '09:17', null, null, 6600],
      ['Mhanganur', '09:20', null, null, 6600], ['Nangargon', '09:25', null, null, 6600]
    ]
  },
  {
    num: 17, name: 'Tambale Bus 17', driver: 'Chavan', brand: 'Tata', busNo: '6293', capacity: 50,
    stops: [
      ['Tambale', '08:00', 78, 2028, 22308], ['Bashachamala', '08:05', 72, 1872, 20592],
      ['Palychahuda', '08:10', 70, 1820, 20020], ['Chapewadi', '08:15', 64, 1664, 18304],
      ['Vesarde', '08:25', 60, 1560, 17160], ['Navale', '08:40', 46, 1196, 13156],
      ['Mhamdapr', '08:45', 42, 1092, 12012], ['Vengarul', '08:48', 34, 884, 9724],
      ['Sheloli', '08:50', 34, 884, 9724], ['Madur', '09:00', 26, 676, 7436],
      ['Sonarwadi', '09:05', null, 600, 6600], ['Pushnagr', '09:10', null, 600, 6600],
      ['Fnaswsdi', '09:15', null, 600, 6600], ['Salpewadi', '09:20', null, 600, 6600],
      ['Gargoti', '09:27', null, 600, 6600]
    ]
  },
  {
    num: 18, name: 'Kadgon Bus 18', driver: 'Belnekar', brand: 'Tata', busNo: 'New', capacity: 50,
    stops: [
      ['Tambale', '08:00', 78, 2028, 22308], ['Anap Kh.', '08:10', 70, 1820, 20020],
      ['Chandanwadi', '08:15', 66, 1716, 18876], ['Dasewadi Fata', '08:20', 64, 1664, 18304],
      ['Anap BK', '08:25', 62, 1612, 17732], ['Kudtarwadi', '08:30', 48, 1248, 13728],
      ['Tiravade', '08:40', 44, 1144, 12584], ['Kadgaon', '08:45', 42, 1092, 12012],
      ['Nitawade', '08:50', 40, 1040, 11440], ['Donavde', '08:55', 36, 936, 10296],
      ['Kardwadi', '09:00', 32, 832, 9152], ['Shengov', '09:05', 24, 624, 6864],
      ['Akurde', '09:10', null, 600, 6600], ['Gargoti', '09:20', null, 600, 6600]
    ]
  },
  {
    num: 19, name: 'Minche Bus 19', driver: 'Bharmal', brand: 'Tata', busNo: '8348', capacity: 50,
    stops: [
      ['Girgon', '08:15', 44, 1144, 12584], ['Hedawade', '08:22', 42, 1092, 12012],
      ['Kolvan', '08:26', 38, 988, 10868], ['Bhatiwade Fata', '08:32', 36, 936, 10296],
      ['Navraswadi', '08:37', 34, 884, 9724], ['Appachiwadi Fata', '08:38', 34, 884, 9724],
      ['Lotewadi Fata', '08:40', 32, 832, 9152], ['Minche', '08:42', 32, 832, 9152],
      ['Basrewadi', '08:47', 28, 728, 8008], ['Pachavde Fata', '08:48', 28, 728, 8008],
      ['Darwad', '08:50', 24, 624, 6864], ['Masave', '09:00', null, 600, 6600],
      ['Mahalwadi', '09:05', null, 600, 6600], ['Jotiba Mandir', '09:10', null, 600, 6600],
      ['Gargoti', '09:20', null, 600, 6600]
    ]
  }
  // NOTE: Chimane Bus 20 omitted because it has no driver/bus info on the official roster sheet.
];

function createSeedData() {
  const now = new Date().toISOString();
  const stopsMap = new Map();

  // Always include the main college campus terminus stop
  const campusXy = latLngToXy(16.308487, 74.176828);
  stopsMap.set('STP-PAL-COLLEGE', {
    id: 'STP-PAL-COLLEGE',
    name: 'SAACE Campus, Pal',
    code: 'PAL',
    lat: 16.308487,
    lng: 74.176828,
    isAnchor: true,
    x: campusXy.x,
    y: campusXy.y,
    zone: 'Pal Campus',
    landmarks: '855G+9PW · Shri Anandrao Abitkar College of Engineering, Pal'
  });

  const routes = [];
  const drivers = [];
  const buses = [];

  for (let i = 0; i < RAW_ROUTES.length; i++) {
    const r = RAW_ROUTES[i];
    const color = COLORS[i % COLORS.length];

    // Append Pal College terminus at 09:30 if last stop isn't already Pal
    const lastNorm = norm(r.stops[r.stops.length - 1][0]);
    const fullStops = lastNorm === 'pal'
      ? [...r.stops.slice(0, -1), ['SAACE Campus, Pal', '09:30', null, 300, 3300]]
      : [...r.stops, ['SAACE Campus, Pal', '09:30', null, null, null]];

    assignRouteStopCoords(fullStops, stopsMap);

    const stopIds = fullStops.map((s) => (s[0] === 'SAACE Campus, Pal' ? 'STP-PAL-COLLEGE' : makeStopId(s[0])));
    const stopTimings = fullStops.map((s, idx) => ({
      stopId: stopIds[idx],
      name: s[0],
      time: s[1],
      perDayFee: s[2],
      monthlyFee: s[3],
      yearlyFee: s[4]
    }));

    // Compute approximate total corridor distance from GPS coordinates
    let totalKm = 0;
    for (let k = 1; k < stopIds.length; k++) {
      const a = stopsMap.get(stopIds[k - 1]);
      const b = stopsMap.get(stopIds[k]);
      if (a && b) totalKm += haversineKm(a.lat, a.lng, b.lat, b.lng);
    }

    const routeId = `RT-${String(r.num).padStart(2, '0')}`;
    const busId = `BUS-${String(r.num).padStart(2, '0')}`;
    const driverId = `DRV-${String(r.num).padStart(2, '0')}`;
    const firstDep = fullStops[0][1];

    routes.push({
      id: routeId,
      code: `B${r.num}`,
      name: r.name,
      color,
      description: `${fullStops[0][0]} to SAACE Campus, Pal (${r.brand} · ${r.capacity} seats)`,
      frequencyMin: 60,
      firstBus: firstDep,
      lastBus: '17:15',
      distanceKm: +totalKm.toFixed(1),
      avgDurationMin: Math.max(25, Math.round(totalKm * 2.1)),
      stopIds,
      stopTimings,
      brand: r.brand,
      busNo: r.busNo,
      capacity: r.capacity,
      roadPath: null, // Populated automatically with real OSRM driving geometry
      schedule: [
        { shift: 'Morning Pickup (to Pal Campus)', departures: [`${firstDep} → 09:30`] },
        { shift: 'Evening Return (from Pal Campus)', departures: ['17:15 (College Departure)'] }
      ]
    });

    drivers.push({
      id: driverId,
      name: r.driver,
      phone: 'Update in Admin',
      license: `MH-09-SAACE-${String(r.num).padStart(2, '0')}`,
      pin: hashPassword('drive20'),
      assignedBusId: busId,
      rating: 4.8
    });

    // Distribute buses naturally along their corridor for live demo
    const segIdx = Math.min(stopIds.length - 2, Math.max(0, Math.floor(((i * 3 + 2) / 20) * (stopIds.length - 2))));
    const segP = +(((i * 0.27) % 0.7) + 0.15).toFixed(2);
    const aStop = stopsMap.get(stopIds[segIdx]);
    const bStop = stopsMap.get(stopIds[segIdx + 1]);
    const lat = aStop.lat + (bStop.lat - aStop.lat) * segP;
    const lng = aStop.lng + (bStop.lng - aStop.lng) * segP;
    const xy = latLngToXy(lat, lng);
    const isDelayed = r.num === 8 || r.num === 14;
    const isBoarding = r.num === 1 || r.num === 16;

    buses.push({
      id: busId,
      plate: r.busNo === 'New' || r.busNo === 'TBD' ? `MH-09 (${r.busNo})` : `MH-09-${r.busNo}`,
      busNo: r.busNo,
      brand: r.brand,
      label: r.name,
      routeId,
      driverId,
      capacity: r.capacity,
      occupancy: Math.max(10, Math.min(r.capacity - 2, Math.round(r.capacity * (0.48 + (i % 5) * 0.1)))),
      status: isDelayed ? 'delayed' : (isBoarding ? 'boarding' : 'on_route'),
      delayMin: isDelayed ? 5 : 0,
      speedKmh: isBoarding ? 0 : (isDelayed ? 20 : 34 + (i % 9)),
      heading: 90,
      bearing: 135,
      direction: 1,
      segmentIndex: segIdx,
      segmentProgress: segP,
      x: xy.x,
      y: xy.y,
      lat: +lat.toFixed(6),
      lng: +lng.toFixed(6),
      gpsSource: 'sim',
      dwellTicks: isBoarding ? 2 : 0,
      manualOverride: false,
      acEnabled: false,
      wheelchairAccessible: false,
      fuelPercent: 60 + (i % 35),
      lastUpdated: now,
      note: isDelayed ? 'Slight highway traffic delay' : (isBoarding ? `Boarding at ${aStop.name}` : `En route toward SAACE Campus, Pal`)
    });
  }

  const alerts = [
    {
      id: 'ALT-1',
      title: '18 Official SAACE Pal Buses Tracked',
      message: 'Showing only buses with complete official roster details (driver, brand & capacity). Routes follow real Kolhapur road geometry via OpenStreetMap/OSRM.',
      severity: 'info',
      routeId: null,
      busId: null,
      createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      createdBy: 'Transport Office — SAACE, Pal'
    },
    {
      id: 'ALT-2',
      title: 'Minor Delay on Kolhapur Bus 8',
      message: 'Morning traffic near Kalmaba / Jaital Fata is adding ~5 minutes to arrival at Pal Campus.',
      severity: 'delay',
      routeId: 'RT-08',
      busId: 'BUS-08',
      createdAt: new Date(Date.now() - 6 * 60 * 1000).toISOString(),
      createdBy: 'Dispatch Control'
    }
  ];

  const eventLogs = [
    { id: 'LOG-1', time: new Date(Date.now() - 2 * 60 * 1000).toISOString(), type: 'status', message: 'Loaded 18 official SAACE Pal buses with complete roster info.' },
    { id: 'LOG-2', time: new Date(Date.now() - 6 * 60 * 1000).toISOString(), type: 'delay', message: 'BUS-08 (Kolhapur) reported +5 min delay near Jaital Fata.' },
    { id: 'LOG-3', time: new Date(Date.now() - 15 * 60 * 1000).toISOString(), type: 'trip', message: 'Morning fleet departures active across Kolhapur District.' }
  ];

  const admin = {
    username: 'admin',
    name: 'Transport Coordinator (SAACE Pal)',
    passwordHash: hashPassword('YG9916')
  };

  return {
    datasetVersion: DATASET_VERSION,
    stops: Array.from(stopsMap.values()),
    routes,
    drivers,
    buses,
    alerts,
    eventLogs,
    admin,
    sim: {
      running: true,
      speedMultiplier: 1,
      tickCount: 0
    }
  };
}

module.exports = { createSeedData, hashPassword, DATASET_VERSION, GEO_REF };
