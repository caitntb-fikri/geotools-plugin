// ---------------------------------------------------------------------------
// Membaca teks koordinat
// ---------------------------------------------------------------------------
const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;
const COLUMN_NAMES = {
  no: ["no", "nomor", "titik", "id", "point", "notitik"],
  lon: ["lon", "long", "longitude", "bujur"],
  lat: ["lat", "latitude", "lintang"],
  x: ["x"],
  y: ["y"],
  east: ["easting", "east", "e", "mt", "timur"],
  north: ["northing", "north", "n", "mu", "utara"],
  zone: ["zona", "zone", "zonautm"],
  poly: ["poligon", "polygon", "blok"],
  ring: ["cincin", "ring", "bagian"],
  d1: ["deglon"], m1: ["minlon"], s1: ["seclon"],
  d2: ["deglat"], m2: ["minlat"], s2: ["seclat"]
};

// Pecah satu baris CSV; kolom bertanda kutip boleh berisi pemisah.
function splitQuoted(line, delimiter) {
  const fields = [];
  let i = 0;
  while (i <= line.length) {
    while (line[i] === " ") i++;
    let field = "";
    if (line[i] === '"') {
      // kutip penutup = kutip yang diikuti pemisah atau akhir baris
      let j = i + 1;
      for (; j < line.length; j++) {
        if (line[j] !== '"') continue;
        if (line[j + 1] === '"') { j++; continue; }
        let k = j + 1;
        while (line[k] === " ") k++;
        if (k >= line.length || delimiter.test(line[k])) break;
      }
      field = line.slice(i + 1, j).replace(/""/g, '"');
      i = j + 1;
      while (i < line.length && !delimiter.test(line[i])) i++;
    } else {
      let j = i;
      while (j < line.length && !delimiter.test(line[j])) j++;
      field = line.slice(i, j);
      i = j;
    }
    fields.push(field.trim());
    i++;
  }
  while (fields.length && fields[fields.length - 1] === "") fields.pop();
  return fields;
}

// Kolom satu baris beserta jenis pemisahnya.
function splitLine(line) {
  if (/[;\t]/.test(line)) return { fields: splitQuoted(line, /[;\t]/), delimiter: ";" };
  const words = line.split(/\s+/);
  // "115,40 -2,16": koma sebagai desimal, spasi sebagai pemisah
  if (words.length >= 2 && words.every((w) => /^[+-]?[\d.]*\d,\d+$/.test(w))) {
    return { fields: words, delimiter: " " };
  }
  if (line.includes(",")) return { fields: splitQuoted(line, /,/), delimiter: "," };
  return { fields: words, delimiter: " " };
}

// Angka; koma desimal diterima bila koma bukan pemisah kolom.
function toNumber(text, delimiter) {
  let t = String(text).trim();
  if (delimiter !== ",") {
    if (/^[+-]?\d{1,3}(\.\d{3})+,\d+$/.test(t) || /^[+-]?\d{1,3}(\.\d{3}){2,}$/.test(t)) {
      t = t.replace(/\./g, "");
    }
    if (/^[+-]?\d*,\d+$/.test(t)) t = t.replace(",", ".");
  }
  return NUMBER.test(t) ? Number(t) : NaN;
}

function parseHeader(fields) {
  const columns = {};
  fields.forEach((field, i) => {
    const key = field.toLowerCase().replace(/[^a-z0-9]/g, "");
    for (const [name, aliases] of Object.entries(COLUMN_NAMES)) {
      if (aliases.includes(key) && columns[name] === undefined) columns[name] = i;
    }
  });
  const has = (...names) => names.every((n) => columns[n] !== undefined);
  if (has("d1", "m1", "s1", "d2", "m2", "s2")) return { columns, kind: "dms6" };
  if (has("east", "north")) return { columns, kind: "utm", a: "east", b: "north" };
  if (has("lon", "lat")) return { columns, kind: "geo", a: "lon", b: "lat" };
  if (has("x", "y")) return { columns, kind: "xy", a: "x", b: "y" };
  return null;
}

// Satu sudut DMS, mis. 117° 22' 55.18" BT atau -8 28 44.18
function parseDMS(text, delimiter = ";") {
  let t = String(text).trim().toUpperCase();
  const dir = /^(LU|LS|BT|BB|[NSEWUTB])(?![A-Z])/.exec(t) ||
    /(?<![A-Z])(LU|LS|BT|BB|[NSEWUTB])$/.exec(t);
  let letter = "";
  if (dir) {
    letter = dir[1];
    t = (t.slice(0, dir.index) + t.slice(dir.index + letter.length)).trim();
  }
  const negative = t.startsWith("-");
  t = t.replace(/^[+-]/, "").replace(/[°º'’‘′"”“″:�]/g, " ").trim();
  const parts = t.split(/\s+/).map((p) => toNumber(p, delimiter));
  if (!t || parts.length > 3 || parts.some((v) => Number.isNaN(v) || v < 0)) {
    throw new Error(`format DMS tidak dikenali: "${text}"`);
  }
  const [deg, min = 0, sec = 0] = parts;
  if (min >= 60 || sec > 60) {
    throw new Error(`menit harus di bawah 60 dan detik paling besar 60: "${text}"`);
  }
  if ((parts.length > 1 && !Number.isInteger(deg)) || (parts.length > 2 && !Number.isInteger(min))) {
    throw new Error(`derajat dan menit harus bilangan bulat: "${text}"`);
  }
  const value = deg + min / 60 + sec / 3600;
  const south = ["S", "LS", "W", "BB", "B"].includes(letter);
  const axis = !letter ? null : ["N", "S", "LU", "LS", "U"].includes(letter) ? "lat" : "lon";
  return { value: negative || south ? -value : value, axis };
}

// Apakah kolom pertama berisi nomor/nama titik?
function isPointColumn(values) {
  if (values.every((v) => Number.isNaN(toNumber(v, ";")))) return true;
  const n = values.map((v) => (/^\d+$/.test(v) ? Number(v) : NaN));
  return n.every((v, i) => !Number.isNaN(v) && (i === 0 || v === n[i - 1] + 1 || v === 1));
}

const isEasting = (v) => v >= 100000 && v < 1000000;
const isNorthing = (v) => v >= -1000000 && v <= 10500000;
const isLonLat = (lon, lat) => Math.abs(lon) <= 180 && Math.abs(lat) <= 90;
const DECIMAL_COMMA = "tampaknya memakai koma sebagai desimal. Pisahkan kolom dengan titik koma (;) " +
  "atau tab, atau tulis desimal dengan titik.";

// Tanpa judul kolom: tentukan di kolom mana pasangan koordinat berada.
function plainColumns(rows, type, order) {
  const width = rows[0].fields.length;
  const odd = rows.find((r) => r.fields.length !== width);
  if (odd) {
    throw new Error(`Baris ${odd.line}: jumlah kolom (${odd.fields.length}) berbeda dari ` +
      `baris ${rows[0].line} (${width}).`);
  }
  if (width < 2) throw new Error(`Baris ${rows[0].line}: butuh dua kolom koordinat.`);
  if (width === 2) return { first: 0 };
  const idColumn = isPointColumn(rows.map((r) => r.fields[0]));
  const commaIntegers = rows.some((r) => r.delimiter === "," && r.fields.length >= 4 &&
    r.fields.every((f) => /^[+-]?\d+$/.test(f)));
  if (commaIntegers && !idColumn) throw new Error(`Baris ${rows[0].line}: ${DECIMAL_COMMA}`);
  if (idColumn) return { first: 1, skipped: true };

  const value = (r, i) => toNumber(r.fields[i], r.delimiter);
  const fits = (i) => rows.every((r) => {
    const a = value(r, i), b = value(r, i + 1);
    if (type === "utm") return isEasting(a) && isNorthing(b);
    return order === "lonlat" ? isLonLat(a, b) : isLonLat(b, a);
  });
  if (type === "utm") {
    if (rows.some((r) => r.delimiter === "," && Math.abs(value(r, 1)) < 1000 && value(r, 2) >= 100000)) {
      throw new Error(`Baris ${rows[0].line}: ${DECIMAL_COMMA}`);
    }
    if (fits(0)) return { first: 0 };
    if (fits(1)) return { first: 1, skipped: true };
    return { first: 0 }; // biarkan pemeriksaan per baris menjelaskan galatnya
  }
  if (rows.some((r) => !Number.isInteger(value(r, 0)))) return { first: 0 };
  const options = [0, 1].filter(fits);
  if (options.length === 1) return { first: options[0], skipped: options[0] === 1 };
  throw new Error(`Baris ${rows[0].line}: kolom koordinat tidak jelas. Tambahkan baris judul, ` +
    "mis. No,Lon,Lat.");
}

// Dua sudut DMS dari satu baris tanpa judul kolom.
function dmsPair(row, rows) {
  let { fields, delimiter } = row;
  if (fields.length === 1) {
    const text = fields[0];
    const plain = text.split(/\s+/);
    if (plain.length >= 6 && plain.every((p) => !Number.isNaN(toNumber(p, ";")))) {
      fields = plain;
    } else {
      // "8°28'44.1\"S 117°22'55.1\"E": pisahkan setelah huruf arah pertama
      const m = /^(.*?(?<![A-Z])(?:LU|LS|BT|BB|[NSEWUTB]))\s+(.+)$/i.exec(text);
      if (m) fields = [m[1], m[2]];
    }
    delimiter = " ";
  }
  const numeric = fields.every((f) => !Number.isNaN(toNumber(f, delimiter)));
  const hasId = (size) => fields.length === size + 1 &&
    isPointColumn(rows.map((r) => r.fields[0]));
  if (numeric && fields.length >= 6) {
    const offset = fields.length === 6 ? 0 : hasId(6) ? 1 : -1;
    if (offset < 0) {
      throw new Error(`ada ${fields.length} kolom angka, padahal DMS butuh 6 (D, M, S, D, M, S). ` +
        "Periksa koma desimal atau tambahkan baris judul.");
    }
    const f = fields.slice(offset);
    return [
      parseDMS(`${f[0]} ${f[1]} ${f[2]}`, delimiter),
      parseDMS(`${f[3]} ${f[4]} ${f[5]}`, delimiter)
    ];
  }
  const offset = fields.length === 2 ? 0 : hasId(2) ? 1 : -1;
  if (offset < 0) throw new Error("butuh dua koordinat DMS (atau 6 kolom D, M, S).");
  return [parseDMS(fields[offset], delimiter), parseDMS(fields[offset + 1], delimiter)];
}

function parseCoordinates(text, { type = "dd", order = "lonlat", zone = 50, hemi = "S" } = {}) {
  const content = String(text).replace(/^﻿/, "").split(/\r\n|\r|\n/)
    .map((t, i) => ({ text: t.trim(), line: i + 1 }))
    .filter((r) => r.text && !r.text.startsWith("#"));
  if (!content.length) throw new Error("Koordinat masih kosong.");

  // baris judul: baris pertama tanpa angka
  let header = null;
  let headerWidth = 0;
  let start = 0;
  const firstFields = splitLine(content[0].text).fields;
  if (firstFields.every((f) => Number.isNaN(toNumber(f, ";")))) {
    header = parseHeader(firstFields);
    headerWidth = firstFields.length;
    if (header || !/\d/.test(content[0].text)) start = 1;
  }
  const rows = content.slice(start).map((r) => ({ ...r, ...splitLine(r.text) }));
  if (!rows.length) throw new Error("Tidak ada baris koordinat.");

  const cell = (row, name) => {
    const v = row.fields[header.columns[name]];
    if (v === undefined || v === "") throw new Error(`kolom "${name}" kosong.`);
    return v;
  };
  let mode = type;
  if (header) {
    if (header.kind === "dms6") mode = "dms";
    else if (header.kind === "utm") mode = "utm";
    else if (header.kind === "xy") {
      mode = Math.abs(toNumber(rows[0].fields[header.columns.x], rows[0].delimiter)) > 360 ? "utm" : "dd";
    } else {
      const sample = rows[0].fields[header.columns.lon] ?? "";
      mode = /[°º'’"”]|\d\s+\d|\d\s*(LU|LS|BT|BB|[NSEWUTB])$/i.test(sample) ? "dms" : "dd";
    }
  }

  const notes = [];
  let plain = null;
  if (!header && mode !== "dms") {
    // spasi di dalam kolom (mis. "1, 115.4 -2.16") juga dianggap pemisah
    rows.filter((r) => r.delimiter !== ";").forEach((r) => {
      r.fields = r.fields.flatMap((f) => {
        const parts = f.split(/\s+/);
        return parts.every((p) => NUMBER.test(p)) ? parts : [f];
      });
    });
    plain = plainColumns(rows, mode, order);
    if (plain.skipped) notes.push("Kolom pertama dianggap nomor/nama titik.");
  }

  const zones = new Set();
  const points = rows.map((row) => {
    try {
      let lon, lat, easting, northing, rowZone = zone, rowHemi = hemi;
      if (header && row.fields.length > headerWidth) {
        throw new Error(`ada ${row.fields.length} kolom, judulnya hanya ${headerWidth}. ` +
          `Baris ini ${DECIMAL_COMMA}`);
      }
      if (mode === "dms") {
        let a, b;
        if (header?.kind === "dms6") {
          a = parseDMS(`${cell(row, "d1")} ${cell(row, "m1")} ${cell(row, "s1")}`, row.delimiter);
          b = parseDMS(`${cell(row, "d2")} ${cell(row, "m2")} ${cell(row, "s2")}`, row.delimiter);
        } else if (header) {
          a = parseDMS(cell(row, header.a), row.delimiter);
          b = parseDMS(cell(row, header.b), row.delimiter);
        } else {
          [a, b] = dmsPair(row, rows);
        }
        if (a.axis && a.axis === b.axis) throw new Error("kedua koordinat memakai arah yang sejenis.");
        const swap = a.axis === "lat" || b.axis === "lon" ||
          (!header && !a.axis && !b.axis && order === "latlon");
        [lon, lat] = swap ? [b.value, a.value] : [a.value, b.value];
      } else {
        const raw = header
          ? [cell(row, header.a), cell(row, header.b)]
          : [row.fields[plain.first], row.fields[plain.first + 1]];
        const [a, b] = raw.map((v) => toNumber(v ?? "", row.delimiter));
        if (Number.isNaN(a) || Number.isNaN(b)) {
          throw new Error(`bukan angka: "${raw.join(" | ")}"`);
        }
        if (mode === "utm") {
          if (header?.columns.zone !== undefined) {
            const m = /^(\d{1,2})\s*([NS])?$/i.exec(cell(row, "zone"));
            if (!m || +m[1] < 1 || +m[1] > 60) {
              throw new Error(`zona UTM tidak dikenali: "${cell(row, "zone")}" (contoh: 50S).`);
            }
            rowZone = +m[1];
            rowHemi = (m[2] || hemi).toUpperCase();
          }
          if (!Number.isInteger(rowZone) || rowZone < 1 || rowZone > 60) {
            throw new Error("zona UTM harus antara 1 sampai 60.");
          }
          if (!isEasting(a) || !isNorthing(b)) {
            throw new Error(`nilai UTM tidak wajar (Easting ${a}, Northing ${b}). ` +
              "Urutannya harus Easting lalu Northing, dalam meter.");
          }
          [easting, northing] = [a, b];
          zones.add(`${rowZone}${rowHemi}`);
          [lon, lat] = utmToWgs84(a, b, rowZone, rowHemi === "S");
        } else {
          const lonFirst = header ? true : order === "lonlat";
          [lon, lat] = lonFirst ? [a, b] : [b, a];
        }
      }
      if (!isLonLat(lon, lat)) {
        throw new Error(`koordinat di luar jangkauan WGS84 (lon ${lon.toFixed(5)}, lat ${lat.toFixed(5)}). ` +
          "Periksa urutan Lon/Lat.");
      }
      return {
        lon, lat, easting, northing, line: row.line,
        poly: header?.columns.poly !== undefined ? row.fields[header.columns.poly] || "1" : null,
        ring: header?.columns.ring !== undefined ? row.fields[header.columns.ring] || "" : ""
      };
    } catch (err) {
      throw new Error(`Baris ${row.line}: ${err.message}`);
    }
  });

  if (header) {
    const names = { dd: "Decimal Degrees", dms: "DMS", utm: "UTM" };
    notes.unshift(`Format dibaca dari judul kolom: ${names[mode]}.`);
  }
  return { type: mode, polygons: groupPolygons(points, header), zones: [...zones], notes };
}

// Susun titik menjadi poligon (cincin luar dan lubang).
function groupPolygons(points, header) {
  const same = (p, q) => Math.abs(p.lon - q.lon) < 1e-9 && Math.abs(p.lat - q.lat) < 1e-9;
  const polygons = new Map();
  const grouped = header && (header.columns.poly !== undefined || header.columns.ring !== undefined);
  let auto = 1;
  let open = null;
  for (const p of points) {
    let polyKey = p.poly ?? "1";
    const ringKey = /^(luar|outer|0)?$/i.test(p.ring) ? "" : p.ring;
    if (!grouped) polyKey = String(auto);
    if (!polygons.has(polyKey)) polygons.set(polyKey, new Map());
    const rings = polygons.get(polyKey);
    if (!rings.has(ringKey)) rings.set(ringKey, []);
    const ring = rings.get(ringKey);
    if (!grouped) open = ring;
    ring.push(p);
    // tanpa kolom pengelompok: kembali ke titik awal = poligon selesai
    if (!grouped && open.length > 3 && same(open[0], p)) auto++;
  }
  return [...polygons].map(([id, rings]) => {
    const list = [...rings].sort(([a], [b]) => (a === "" ? -1 : b === "" ? 1 : 0));
    if (list[0][0] !== "") throw new Error(`Poligon ${id}: cincin luar tidak ada.`);
    return {
      id,
      rings: list.map(([, ring]) => {
        const closed = ring.length > 1 && same(ring[0], ring[ring.length - 1]);
        const open = closed ? ring.slice(0, -1) : ring;
        if (open.length < 3) {
          throw new Error(`Minimal butuh 3 titik koordinat untuk membuat polygon ` +
            `(poligon ${id}, mulai baris ${ring[0].line} hanya ${open.length} titik).`);
        }
        return [...open, open[0]];
      })
    };
  });
}

// ---------------------------------------------------------------------------
// Luas
// ---------------------------------------------------------------------------
// Luas di permukaan elipsoid WGS84 (lintang disetarakan luas / authalic).
function ringAreaM2(coords) {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = 2 * f - f * f;
  const e = Math.sqrt(e2);
  const q = (lat) => {
    const s = Math.sin((lat * Math.PI) / 180);
    return (1 - e2) * (s / (1 - e2 * s * s) - Math.log((1 - e * s) / (1 + e * s)) / (2 * e));
  };
  const qp = q(90);
  const r2 = (a * a * qp) / 2;
  const base = q(coords[0][1]) / qp;
  let total = 0;
  for (let i = 0; i < coords.length - 1; i++) {
    const [lon1, lat1] = coords[i];
    const [lon2, lat2] = coords[i + 1];
    const dLon = ((((lon2 - lon1 + 180) % 360) + 360) % 360) - 180;
    total += ((dLon * Math.PI) / 180) * ((q(lat1) + q(lat2)) / (2 * qp) - base);
  }
  return Math.abs(total * r2);
}

// Luas bidang datar pada koordinat UTM masukan.
function planarAreaM2(ring) {
  const { easting: x0, northing: y0 } = ring[0];
  let total = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const p = ring[i], n = ring[i + 1];
    total += (p.easting - x0) * (n.northing - y0) - (n.easting - x0) * (p.northing - y0);
  }
  return Math.abs(total) / 2;
}

// Cincin luar dikurangi lubang.
const netArea = (rings, area) =>
  rings.reduce((sum, ring, i) => sum + (i ? -area(ring) : area(ring)), 0);

function buildGeoJson(parsed, layerName) {
  const { polygons, zones, type } = parsed;
  const crsLabel =
    type === "utm" ? `UTM ${zones.join(", ")}` : type === "dms" ? "WGS84 (DMS)" : "WGS84 (DD)";
  let areaM2 = 0, utmM2 = zones.length === 1 ? 0 : null;
  const features = polygons.map((polygon) => {
    const coordinates = polygon.rings.map((ring) => ring.map((p) => [p.lon, p.lat]));
    const area = netArea(coordinates, ringAreaM2);
    areaM2 += area;
    const properties = {
      name: polygons.length > 1 ? `${layerName} ${polygon.id}` : layerName,
      poligon: polygon.id,
      crs_source: crsLabel,
      vertices: polygon.rings.reduce((n, ring) => n + ring.length - 1, 0),
      lubang: polygon.rings.length - 1,
      luas_m2: Number(area.toFixed(2)),
      luas_ha: Number((area / 10000).toFixed(4))
    };
    if (utmM2 !== null) {
      const planar = netArea(polygon.rings, planarAreaM2);
      utmM2 += planar;
      properties.luas_utm_ha = Number((planar / 10000).toFixed(4));
    }
    return { type: "Feature", properties, geometry: { type: "Polygon", coordinates } };
  });
  return { geojson: { type: "FeatureCollection", features }, areaM2, utmM2 };
}

function utmToWgs84(easting, northing, zone, isSouth) {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;

  const x = easting - 500000.0;
  const y = isSouth ? northing - 10000000.0 : northing;

  const M = y / k0;
  const mu = M / (a * (1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * Math.pow(e2, 3)) / 256));

  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
    ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const C1 = ep2 * cosPhi1 * cosPhi1;
  const T1 = tanPhi1 * tanPhi1;
  const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = x / (N1 * k0);

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      ((D * D) / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) / 24 +
        ((61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * Math.pow(D, 6)) / 720);

  const lonOrigin = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180);
  const lonRad =
    lonOrigin +
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * Math.pow(D, 5)) / 120) /
      cosPhi1;

  return [(lonRad * 180) / Math.PI, (latRad * 180) / Math.PI];
}

class CsvToPolygonControl {
  constructor(app) {
    this.app = app;
    this.map = null;
    this.container = null;
    this.isOpen = false;
  }

  onAdd(map) {
    this.map = map;
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl csv-poly-ctrl";

    this.container.innerHTML = `
      <button type="button" class="csv-poly-toggle" title="CSV to Polygon">
        ⬠ CSV Poly
      </button>
      <div class="csv-poly-panel" style="display: none;">
        <div class="csv-poly-header">
          <strong>CSV to Polygon v1.3.0</strong>
          <button type="button" class="csv-poly-close">&times;</button>
        </div>
        <div class="csv-poly-body">
          <label>Nama Layer:</label>
          <input type="text" class="csv-poly-name" value="Polygon_CSV" />

          <label>Tipe Koordinat:</label>
          <select class="csv-poly-type">
            <option value="dd">Decimal Degrees (DD)</option>
            <option value="dms">DMS (Derajat Menit Detik)</option>
            <option value="utm">UTM (Easting, Northing)</option>
          </select>

          <div class="csv-poly-order-row">
            <label>Urutan Koordinat:</label>
            <select class="csv-poly-order">
              <option value="lonlat">Lon, Lat (X, Y) — Standar GIS</option>
              <option value="latlon">Lat, Lon (Y, X) — Google Maps</option>
            </select>
          </div>

          <div class="csv-poly-utm-row" style="display: none;">
            <div>
              <label>Zona UTM:</label>
              <input type="number" class="csv-poly-zone" min="1" max="60" value="50" />
            </div>
            <div>
              <label>Hemisphere:</label>
              <select class="csv-poly-hemi">
                <option value="S" selected>South (S)</option>
                <option value="N">North (N)</option>
              </select>
            </div>
          </div>

          <label>Impor File (.csv / .txt):</label>
          <input type="file" class="csv-poly-file" accept=".csv,.txt" />

          <label>Atau Paste Koordinat:</label>
          <textarea class="csv-poly-text" rows="5" placeholder="116.101, -8.581&#10;116.105, -8.581&#10;116.105, -8.585&#10;116.101, -8.585"></textarea>

          <button type="button" class="csv-poly-submit">Buat Polygon</button>
          <div class="csv-poly-status"></div>
        </div>
      </div>
    `;

    const toggleBtn = this.container.querySelector(".csv-poly-toggle");
    const closeBtn = this.container.querySelector(".csv-poly-close");
    const panel = this.container.querySelector(".csv-poly-panel");
    const typeSelect = this.container.querySelector(".csv-poly-type");
    const orderRow = this.container.querySelector(".csv-poly-order-row");
    const orderSelect = this.container.querySelector(".csv-poly-order");
    const utmRow = this.container.querySelector(".csv-poly-utm-row");
    const zoneInput = this.container.querySelector(".csv-poly-zone");
    const hemiSelect = this.container.querySelector(".csv-poly-hemi");
    const fileInput = this.container.querySelector(".csv-poly-file");
    const textArea = this.container.querySelector(".csv-poly-text");
    const nameInput = this.container.querySelector(".csv-poly-name");
    const submitBtn = this.container.querySelector(".csv-poly-submit");
    const statusEl = this.container.querySelector(".csv-poly-status");

    const togglePanel = () => {
      this.isOpen = !this.isOpen;
      panel.style.display = this.isOpen ? "block" : "none";
    };

    toggleBtn.addEventListener("click", togglePanel);
    closeBtn.addEventListener("click", togglePanel);

    const updateFormUI = () => {
      const type = typeSelect.value;
      const isUtm = type === "utm";
      utmRow.style.display = isUtm ? "grid" : "none";
      orderRow.style.display = isUtm ? "none" : "flex";

      if (type === "dd") {
        textArea.placeholder =
          "116.101, -8.581\n116.105, -8.581\n116.105, -8.585\n116.101, -8.585";
      } else if (type === "dms") {
        textArea.placeholder =
          "117, 22, 55.18, -8, 28, 44.18\n117, 22, 55.18, -8, 28, 40.68\n117, 22, 56.39, -8, 28, 40.68";
      } else {
        textArea.placeholder =
          "401100, 9051200\n401500, 9051200\n401500, 9050800\n401100, 9050800";
      }
    };

    typeSelect.addEventListener("change", updateFormUI);

    fileInput.addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!nameInput.value || nameInput.value === "Polygon_CSV") {
        nameInput.value = file.name.replace(/\.(csv|txt)$/i, "");
      }
      const reader = new FileReader();
      reader.onload = (ev) => {
        textArea.value = ev.target.result;
        statusEl.style.color = "#374151";
        statusEl.textContent = `File "${file.name}" dimuat.`;
      };
      reader.readAsText(file);
      fileInput.value = ""; // file yang sama bisa dimuat ulang
    });

    submitBtn.addEventListener("click", () => {
      try {
        const parsed = parseCoordinates(textArea.value, {
          type: typeSelect.value,
          order: orderSelect.value,
          zone: Number(zoneInput.value),
          hemi: hemiSelect.value
        });
        const layerName = nameInput.value.trim() || "Polygon_CSV";
        const { geojson, areaM2, utmM2 } = buildGeoJson(parsed, layerName);

        this.app.addGeoJsonLayer(layerName, geojson);
        this.zoomToCoords(geojson.features.flatMap((f) => f.geometry.coordinates[0]));

        const ha = (m2) =>
          (m2 / 10000).toLocaleString("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
        const points = geojson.features.reduce((n, f) => n + f.properties.vertices, 0);
        const lines = [
          `Berhasil! ${geojson.features.length} poligon, ${points} titik.`,
          `Luas (permukaan elipsoid): ${ha(areaM2)} Ha (${Math.round(areaM2).toLocaleString("id-ID")} m²)`
        ];
        if (utmM2 !== null) {
          lines.push(`Luas bidang UTM ${parsed.zones[0]}: ${ha(utmM2)} Ha`);
        }
        statusEl.style.color = "#16a34a";
        statusEl.textContent = [...lines, ...parsed.notes].join("\n");
      } catch (err) {
        statusEl.style.color = "#dc2626";
        statusEl.textContent = `Error: ${err.message}`;
      }
    });

    return this.container;
  }

  zoomToCoords(coords) {
    if (!this.map || typeof this.map.fitBounds !== "function") return;
    let minLon = Infinity, minLat = Infinity;
    let maxLon = -Infinity, maxLat = -Infinity;

    for (const [lon, lat] of coords) {
      if (lon < minLon) minLon = lon;
      if (lat < minLat) minLat = lat;
      if (lon > maxLon) maxLon = lon;
      if (lat > maxLat) maxLat = lat;
    }

    this.map.fitBounds(
      [[minLon, minLat], [maxLon, maxLat]],
      { padding: 50, duration: 800 }
    );
  }

  onRemove() {
    this.isOpen = false;
    if (this.container && this.container.parentNode) {
      this.container.parentNode.removeChild(this.container);
    }
    this.map = null;
  }
}

let controlInstance = null;

const csvToPolygonPlugin = {
  id: "csv-to-polygon",
  name: "CSV to Polygon",
  version: "1.3.0",
  activate(app) {
    controlInstance = new CsvToPolygonControl(app);
    app.addMapControl(controlInstance, "top-right");
  },
  deactivate(app) {
    if (controlInstance) {
      app.removeMapControl(controlInstance);
      controlInstance = null;
    }
  }
};

export default csvToPolygonPlugin;
export const plugin = csvToPolygonPlugin;
export { parseCoordinates, buildGeoJson, ringAreaM2, utmToWgs84 };