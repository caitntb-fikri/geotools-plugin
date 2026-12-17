class ExtractPolygonCoordsControl {
  constructor(app) {
    this.app = app;
    this.map = null;
    this.container = null;
    this.isOpen = false;
    this.polygonSources = new Map();
    this.unwatch = null;
  }

  onAdd(map) {
    this.map = map;
    this.container = document.createElement("div");
    this.container.className = "maplibregl-ctrl ext-poly-ctrl";

    this.container.innerHTML = `
      <button type="button" class="ext-poly-toggle" title="Ekstrak Koordinat Polygon">
        ⬡ Extract Coords
      </button>
      <div class="ext-poly-panel" style="display: none;">
        <div class="ext-poly-header">
          <strong>Extract Polygon Coords</strong>
          <button type="button" class="ext-poly-close">&times;</button>
        </div>
        <div class="ext-poly-body">
          <div class="ext-poly-label-row">
            <label>Pilih Layer Polygon:</label>
            <button type="button" class="ext-poly-refresh" title="Muat ulang daftar layer">↻ Refresh</button>
          </div>
          <select class="ext-poly-layer">
            <option value="">-- Klik Refresh --</option>
          </select>

          <label>Format Output:</label>
          <select class="ext-poly-format">
            <option value="dd_lonlat">Decimal (DD) — Lon, Lat</option>
            <option value="dd_latlon">Decimal (DD) — Lat, Lon</option>
            <option value="dms_6col">DMS — 6 Kolom Excel (D, M, S)</option>
            <option value="dms_2col">DMS — 2 Kolom (BT/LS)</option>
            <option value="utm">UTM — Easting, Northing (Auto Zona)</option>
          </select>

          <div class="ext-poly-zone-row" style="display: none;">
            <label>Zona UTM:</label>
            <input type="text" class="ext-poly-zone" placeholder="otomatis (contoh: 50S)" />
          </div>

          <label class="ext-poly-check">
            <input type="checkbox" class="ext-poly-close-ring" checked />
            Sertakan titik penutup (titik akhir = awal)
          </label>

          <button type="button" class="ext-poly-extract">Ekstrak Koordinat</button>

          <textarea class="ext-poly-output" rows="6" readonly placeholder="Hasil koordinat akan muncul di sini..."></textarea>

          <div class="ext-poly-actions">
            <button type="button" class="ext-poly-copy">📋 Copy</button>
            <button type="button" class="ext-poly-download">💾 Download CSV</button>
          </div>
          <div class="ext-poly-status"></div>
        </div>
      </div>
    `;

    const toggleBtn = this.container.querySelector(".ext-poly-toggle");
    const closeBtn = this.container.querySelector(".ext-poly-close");
    const panel = this.container.querySelector(".ext-poly-panel");
    const refreshBtn = this.container.querySelector(".ext-poly-refresh");
    const layerSelect = this.container.querySelector(".ext-poly-layer");
    const formatSelect = this.container.querySelector(".ext-poly-format");
    const closeRingCheck = this.container.querySelector(".ext-poly-close-ring");
    const extractBtn = this.container.querySelector(".ext-poly-extract");
    const outputArea = this.container.querySelector(".ext-poly-output");
    const copyBtn = this.container.querySelector(".ext-poly-copy");
    const downloadBtn = this.container.querySelector(".ext-poly-download");
    const statusEl = this.container.querySelector(".ext-poly-status");
    const zoneRow = this.container.querySelector(".ext-poly-zone-row");
    const zoneInput = this.container.querySelector(".ext-poly-zone");
    let outputName = "polygon";

    formatSelect.addEventListener("change", () => {
      zoneRow.style.display = formatSelect.value === "utm" ? "block" : "none";
    });

    // daftar layer ikut diperbarui saat layer ditambah atau dihapus
    this.unwatch = this.app.onLayersChanged?.(() => {
      // ditunda sebentar agar data layer baru sudah tersedia
      if (this.isOpen) setTimeout(() => this.populateLayers(layerSelect, statusEl), 100);
    });

    const togglePanel = () => {
      this.isOpen = !this.isOpen;
      panel.style.display = this.isOpen ? "block" : "none";
      if (this.isOpen) {
        this.populateLayers(layerSelect, statusEl);
      }
    };

    toggleBtn.addEventListener("click", togglePanel);
    closeBtn.addEventListener("click", togglePanel);
    refreshBtn.addEventListener("click", () => this.populateLayers(layerSelect, statusEl));

    extractBtn.addEventListener("click", () => {
      try {
        const key = layerSelect.value;
        if (!key || !this.polygonSources.has(key)) {
          throw new Error("Pilih layer polygon terlebih dahulu.");
        }

        const item = this.polygonSources.get(key);
        const format = formatSelect.value;
        const includeClosing = closeRingCheck.checked;

        const { csvText, pointCount, info } = this.buildCsv(
          item.polygons, format, includeClosing, zoneInput.value);
        outputArea.value = csvText;
        outputName = item.name;

        statusEl.style.color = "#16a34a";
        statusEl.textContent = `Berhasil! ${pointCount} titik diekstrak${info ? ` (${info})` : ""}.`;
      } catch (err) {
        statusEl.style.color = "#dc2626";
        statusEl.textContent = `Error: ${err.message}`;
      }
    });

    copyBtn.addEventListener("click", async () => {
      if (!outputArea.value) return;
      try {
        await navigator.clipboard.writeText(outputArea.value);
        statusEl.style.color = "#16a34a";
        statusEl.textContent = "Koordinat disalin ke clipboard.";
      } catch {
        outputArea.select();
        document.execCommand("copy");
        statusEl.style.color = "#16a34a";
        statusEl.textContent = "Koordinat disalin.";
      }
    });

    downloadBtn.addEventListener("click", () => {
      if (!outputArea.value) return;
      const safeName = outputName.replace(/[^a-zA-Z0-9_-]/g, "_") || "polygon";
      // BOM agar Excel membaca tanda derajat dengan benar
      const blob = new Blob(["\uFEFF", outputArea.value], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);

      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeName}_coords.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      statusEl.style.color = "#16a34a";
      statusEl.textContent = `File "${safeName}_coords.csv" diunduh.`;
    });

    return this.container;
  }

  // Layer polygon dari daftar layer GeoLibre (nama asli dan data lengkap)
  readLayers() {
    const app = this.app;
    if (typeof app?.listLayers === "function" && typeof app?.getLayerFeatures === "function") {
      return app.listLayers().map((layer) => ({
        id: layer.id,
        name: layer.name || layer.id,
        geojson: { type: "FeatureCollection", features: app.getLayerFeatures(layer.id) || [] }
      }));
    }
    // cadangan untuk GeoLibre versi lama: sumber GeoJSON milik peta
    const style = this.map?.getStyle?.();
    return Object.entries(style?.sources || {})
      .filter(([, source]) => source.type === "geojson" && typeof source.data === "object")
      .map(([id, source]) => ({
        id,
        name: source.data?.features?.[0]?.properties?.name || id,
        geojson: source.data
      }));
  }

  populateLayers(selectEl, statusEl) {
    const previous = selectEl.value;
    this.polygonSources.clear();
    selectEl.innerHTML = "";

    for (const layer of this.readLayers()) {
      const polygons = this.extractPolygons(layer.geojson);
      if (polygons.length === 0) continue;
      this.polygonSources.set(layer.id, { id: layer.id, name: layer.name, polygons });
    }

    if (this.polygonSources.size === 0) {
      selectEl.innerHTML = `<option value="">(Tidak ada layer polygon ditemukan)</option>`;
      statusEl.style.color = "#6b7280";
      statusEl.textContent = "Tambahkan layer polygon terlebih dahulu.";
      return;
    }

    for (const [id, item] of this.polygonSources.entries()) {
      const opt = document.createElement("option");
      opt.value = id;
      opt.textContent = `${item.name} (${item.polygons.length} poligon)`;
      selectEl.appendChild(opt);
    }
    if (this.polygonSources.has(previous)) selectEl.value = previous;

    statusEl.style.color = "#374151";
    statusEl.textContent = `${this.polygonSources.size} layer polygon ditemukan.`;
  }

  // Setiap poligon: [cincin luar, lubang 1, lubang 2, ...]
  extractPolygons(geojson) {
    const polygons = [];
    if (!geojson) return polygons;

    const addPolygon = (rings) => {
      if (Array.isArray(rings?.[0]) && rings[0].length) polygons.push(rings);
    };
    const processGeometry = (geom) => {
      if (!geom) return;
      if (geom.type === "Polygon") {
        addPolygon(geom.coordinates);
      } else if (geom.type === "MultiPolygon" && Array.isArray(geom.coordinates)) {
        geom.coordinates.forEach(addPolygon);
      } else if (geom.type === "GeometryCollection" && Array.isArray(geom.geometries)) {
        geom.geometries.forEach(processGeometry);
      }
    };

    if (geojson.type === "FeatureCollection" && Array.isArray(geojson.features)) {
      for (const f of geojson.features) processGeometry(f?.geometry);
    } else if (geojson.type === "Feature") {
      processGeometry(geojson.geometry);
    } else {
      processGeometry(geojson);
    }

    return polygons;
  }

  // Satu zona untuk seluruh hasil: pilihan pengguna atau zona titik tengah
  chooseZone(polygons, text) {
    const wanted = String(text || "").trim();
    const points = polygons.flatMap((rings) => rings[0]);
    const mean = (i) => points.reduce((sum, p) => sum + p[i], 0) / points.length;
    let zone = Math.min(60, Math.max(1, Math.floor((mean(0) + 180) / 6) + 1));
    let hemi = mean(1) < 0 ? "S" : "N";
    if (wanted) {
      const m = /^(\d{1,2})\s*([NS])?$/i.exec(wanted);
      if (!m || +m[1] < 1 || +m[1] > 60) {
        throw new Error("Zona UTM tidak dikenali (contoh: 50S).");
      }
      zone = +m[1];
      if (m[2]) hemi = m[2].toUpperCase();
    }
    return { zone, hemi };
  }

  buildCsv(polygons, format, includeClosing, zoneText = "") {
    const columns = {
      dd_lonlat: ["No", "Lon", "Lat"],
      dd_latlon: ["No", "Lat", "Lon"],
      dms_6col: ["Deg_Lon", "Min_Lon", "Sec_Lon", "Deg_Lat", "Min_Lat", "Sec_Lat"],
      dms_2col: ["No", "Bujur", "Lintang"],
      utm: ["No", "Easting", "Northing", "Zona"]
    }[format];
    // kolom pemisah hanya perlu bila ada lebih dari satu poligon atau ada lubang
    const grouped = polygons.length > 1 || polygons.some((rings) => rings.length > 1);
    const rows = [[...(grouped ? ["Poligon", "Cincin"] : []), ...columns]];
    const utmZone = format === "utm" ? this.chooseZone(polygons, zoneText) : null;
    let otherZone = false;
    let pointCount = 0;

    polygons.forEach((rings, p) => {
      rings.forEach((ring, r) => {
        const pts = [...ring];
        if (!includeClosing && pts.length > 1) {
          const first = pts[0];
          const last = pts[pts.length - 1];
          if (first[0] === last[0] && first[1] === last[1]) {
            pts.pop();
          }
        }

        const group = grouped ? [p + 1, r ? `lubang ${r}` : "luar"] : [];
        pts.forEach(([lon, lat]) => {
          pointCount++;
          let values;
          if (format === "dd_lonlat") {
            values = [pointCount, lon.toFixed(7), lat.toFixed(7)];
          } else if (format === "dd_latlon") {
            values = [pointCount, lat.toFixed(7), lon.toFixed(7)];
          } else if (format === "dms_6col") {
            const dLon = this.ddToDmsParts(lon);
            const dLat = this.ddToDmsParts(lat);
            values = [dLon.d, dLon.m, dLon.s, dLat.d, dLat.m, dLat.s];
          } else if (format === "dms_2col") {
            values = [pointCount, this.ddToDmsText(lon, true), this.ddToDmsText(lat, false)];
          } else {
            const { zone, hemi } = utmZone;
            if (Math.floor((lon + 180) / 6) + 1 !== zone) otherZone = true;
            const utm = this.wgs84ToUtm(lon, lat, zone, hemi);
            values = [pointCount, utm.easting.toFixed(3), utm.northing.toFixed(3), `${zone}${hemi}`];
          }
          rows.push([...group, ...values]);
        });
      });
    });

    // kolom berisi koma atau tanda kutip diapit kutip sesuai aturan CSV
    const escape = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v);
    const notes = [];
    if (grouped) {
      const holes = polygons.reduce((n, rings) => n + rings.length - 1, 0);
      notes.push(`${polygons.length} poligon${holes ? `, ${holes} lubang` : ""}`);
    }
    if (utmZone) {
      notes.push(`Zona ${utmZone.zone}${utmZone.hemi}`);
      if (otherZone) notes.push("sebagian titik di luar batas zona, tetap dihitung pada zona ini");
    }

    return {
      csvText: rows.map((row) => row.map(escape).join(",")).join("\n"),
      pointCount,
      info: notes.join("; ")
    };
  }

  // Dibulatkan dulu ke 0,001 detik agar tidak muncul detik 60
  splitDms(dd) {
    const total = Math.round(Math.abs(dd) * 3600000);
    return {
      negative: dd < 0 && total > 0,
      d: Math.floor(total / 3600000),
      m: Math.floor((total % 3600000) / 60000),
      s: ((total % 60000) / 1000).toFixed(3)
    };
  }

  ddToDmsParts(dd) {
    const { negative, d, m, s } = this.splitDms(dd);
    // ditulis sebagai teks agar "-0" tidak kehilangan tanda minus
    return { d: `${negative ? "-" : ""}${d}`, m, s };
  }

  ddToDmsText(dd, isLon) {
    const { negative, d, m, s } = this.splitDms(dd);
    const dir = isLon ? (negative ? "BB" : "BT") : negative ? "LS" : "LU";
    return `${d}° ${m}' ${s}" ${dir}`;
  }

  // Konversi WGS84 [lon, lat] ke UTM (Easting, Northing, Zone, Hemisphere)
  wgs84ToUtm(lon, lat, zone = Math.floor((lon + 180) / 6) + 1, hemi = lat < 0 ? "S" : "N") {
    const a = 6378137.0;
    const f = 1 / 298.257223563;
    const e2 = 2 * f - f * f;
    const ep2 = e2 / (1 - e2);
    const k0 = 0.9996;

    const lonOrigin = ((zone - 1) * 6 - 180 + 3) * (Math.PI / 180);

    const latRad = (lat * Math.PI) / 180;
    const lonRad = (lon * Math.PI) / 180;

    const sinLat = Math.sin(latRad);
    const cosLat = Math.cos(latRad);
    const tanLat = Math.tan(latRad);

    const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
    const T = tanLat * tanLat;
    const C = ep2 * cosLat * cosLat;
    const A = cosLat * (lonRad - lonOrigin);

    const M =
      a *
      ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * Math.pow(e2, 3)) / 256) * latRad -
        ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * Math.pow(e2, 3)) / 1024) * Math.sin(2 * latRad) +
        ((15 * e2 * e2) / 256 + (45 * Math.pow(e2, 3)) / 1024) * Math.sin(4 * latRad) -
        ((35 * Math.pow(e2, 3)) / 3072) * Math.sin(6 * latRad));

    const easting =
      k0 *
        N *
        (A +
          ((1 - T + C) * Math.pow(A, 3)) / 6 +
          ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120) +
      500000.0;

    let northing =
      k0 *
      (M +
        N *
          tanLat *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) / 720));

    if (hemi === "S") northing += 10000000.0;

    return { easting, northing, zone, hemi };
  }

  onRemove() {
    this.unwatch?.();
    this.unwatch = null;
    this.isOpen = false;
    if (this.container && this.container.parentNode) {
      this.container.parentNode.removeChild(this.container);
    }
    this.map = null;
  }
}

let controlInstance = null;

const extractPolygonCoordsPlugin = {
  id: "extract-polygon-coords",
  name: "Extract Polygon Coords",
  version: "1.1.0",
  activate(app) {
    controlInstance = new ExtractPolygonCoordsControl(app);
    app.addMapControl(controlInstance, "top-right");
  },
  deactivate(app) {
    if (controlInstance) {
      app.removeMapControl(controlInstance);
      controlInstance = null;
    }
  }
};

export default extractPolygonCoordsPlugin;
export const plugin = extractPolygonCoordsPlugin;