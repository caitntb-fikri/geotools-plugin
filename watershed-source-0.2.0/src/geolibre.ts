import type { GeoLibreAppAPI, GeoLibrePlugin } from "./lib/geolibre/host-api";
import { generate } from "./watershed";
import "./watershed.css";

const PANEL_ID = "geolibre-watershed-panel";
let dispose: (() => void) | null = null;

function renderPanel(app: GeoLibreAppAPI, container: HTMLElement) {
  const root = document.createElement("div");
  root.className = "gl-watershed";
  root.innerHTML = `
    <label>File DEM (GeoTIFF, EPSG:4326)
      <input type="file" accept=".tif,.tiff" data-id="dem"></label>
    <label>Threshold sungai (jumlah sel)
      <input type="number" value="1000" min="10" step="100" data-id="threshold"></label>
    <button data-id="run">Buat DAS Otomatis</button>
    <p data-id="status">Pilih file DEM, lalu klik tombol.</p>`;
  container.appendChild(root);

  const el = <T extends HTMLElement>(id: string) =>
    root.querySelector<T>(`[data-id="${id}"]`)!;
  const demInput = el<HTMLInputElement>("dem");
  const thresholdInput = el<HTMLInputElement>("threshold");
  const button = el<HTMLButtonElement>("run");
  // jeda singkat agar browser sempat menggambar status sebelum komputasi berat
  const status = (msg: string) => {
    el("status").textContent = msg;
    return new Promise<void>((r) => setTimeout(r, 50));
  };

  button.onclick = async () => {
    const file = demInput.files?.[0];
    const threshold = Number(thresholdInput.value);
    if (!file) return void status("File DEM belum dipilih.");
    if (!(threshold >= 10)) return void status("Threshold minimal 10 sel.");
    button.disabled = true;
    try {
      const dem = new Uint8Array(await file.arrayBuffer());
      const { basins, streams } = await generate(dem, threshold, status);
      const basinId = app.addGeoJsonLayer?.(`Sub-DAS (T=${threshold})`, basins as any);
      app.addGeoJsonLayer?.(`Sungai (T=${threshold})`, streams as any);
      const host = app as GeoLibreAppAPI & { fitLayer?: (id: string) => boolean };
      if (basinId) host.fitLayer?.(basinId);
      const total = basins.features.reduce(
        (sum, f) => sum + Number(f.properties.luas_ha), 0);
      await status(
        `Selesai: ${basins.features.length} sub-DAS, total ${total.toFixed(2)} ha.`);
    } catch (e) {
      await status(e instanceof Error ? e.message : String(e));
    } finally {
      button.disabled = false;
    }
  };

  return () => root.remove();
}

export const plugin: GeoLibrePlugin = {
  id: "geolibre-watershed",
  name: "Watershed / Catchment Area",
  version: "0.2.0",
  activate(app) {
    if (!app.registerRightPanel) return false;
    const unregister = app.registerRightPanel({
      id: PANEL_ID,
      title: "DAS Otomatis",
      defaultWidth: 320,
      render: (container) => renderPanel(app, container),
    });
    app.openRightPanel?.(PANEL_ID);
    dispose = () => {
      app.closeRightPanel?.(PANEL_ID);
      unregister();
    };
  },
  deactivate() {
    dispose?.();
    dispose = null;
  },
};

export default plugin;
