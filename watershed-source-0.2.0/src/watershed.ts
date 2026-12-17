import area from "@turf/area";
import { initTools, runTool } from "whitebox-wasm/tools";

// Mesin Whitebox (±18 MB) diunduh sekali saat pertama kali dipakai.
const WASM_URL =
  "https://cdn.jsdelivr.net/npm/whitebox-wasm@0.7.4/whitebox-cli.wasm";

let ready: Promise<unknown> | null = null;

function loadEngine() {
  ready ??= fetch(WASM_URL)
    .then((r) => {
      if (!r.ok) throw new Error(`Gagal mengunduh mesin Whitebox (${r.status})`);
      return r.arrayBuffer();
    })
    .then((bytes) => initTools(bytes))
    .catch((e) => {
      ready = null; // supaya bisa dicoba lagi
      throw e;
    });
  return ready;
}

/** Jalankan satu tool; hasilnya disimpan ke `files` untuk tool berikutnya. */
async function run(
  files: Record<string, Uint8Array>,
  tool: string,
  inputs: Record<string, string>, // nama parameter -> nama file
  output: string,
  extra: string[] = [],
) {
  const args = Object.entries(inputs).map(([k, f]) => `--${k}=/work/${f}`);
  const res = await runTool(tool, {
    args: [...args, ...extra, `--output=/work/${output}`],
    input: Object.fromEntries(Object.values(inputs).map((f) => [f, files[f]])),
  });
  if (res.exitCode !== 0 || !res.files[output]) {
    throw new Error(`${tool} gagal: ${res.stdout.slice(-3).join(" ")}`);
  }
  files[output] = res.files[output];
}

type Position = number[];
interface Feature {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: any };
}
export interface FeatureCollection {
  type: "FeatureCollection";
  features: Feature[];
}

/** Warna berbeda untuk sub-DAS yang berurutan (golden angle). */
function color(i: number) {
  const h = (i * 137.508) % 360;
  const l = [0.42, 0.55, 0.68][i % 3];
  const a = 0.7 * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(v * 255).toString(16).padStart(2, "0");
  };
  return `#${channel(0)}${channel(8)}${channel(4)}`;
}

/** Penghalusan garis (Chaikin); titik ujung tetap agar sungai tetap tersambung. */
function smooth(line: Position[], passes = 2): Position[] {
  for (let p = 0; p < passes && line.length > 2; p++) {
    const out: Position[] = [line[0]];
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, ay] = line[i];
      const [bx, by] = line[i + 1];
      out.push([0.75 * ax + 0.25 * bx, 0.75 * ay + 0.25 * by]);
      out.push([0.25 * ax + 0.75 * bx, 0.25 * ay + 0.75 * by]);
    }
    out.push(line[line.length - 1]);
    line = out;
  }
  return line;
}

/** Buat sub-DAS dan jaringan sungai otomatis dari seluruh DEM. */
export async function generate(
  dem: Uint8Array,
  threshold: number,
  log: (msg: string) => Promise<void> | void,
) {
  await log("Memuat mesin Whitebox...");
  await loadEngine();

  const files: Record<string, Uint8Array> = { "dem.tif": dem };

  await log("1/6 Memperbaiki cekungan...");
  await run(files, "breach_depressions_least_cost", { input_dem: "dem.tif" },
    "breach.tif", ["--max_dist=100", "--fill_deps=true"]);

  await log("2/6 Arah aliran...");
  await run(files, "d8_pointer", { raster: "breach.tif" }, "ptr.tif");

  await log("3/6 Akumulasi aliran...");
  await run(files, "d8_flow_accum", { dem: "breach.tif" }, "acc.tif",
    ["--out_type=cells"]);

  await log("4/6 Jaringan sungai...");
  await run(files, "extract_streams", { input: "acc.tif" }, "streams.tif",
    [`--threshold=${threshold}`]);
  await run(files, "strahler_stream_order",
    { d8_pntr: "ptr.tif", streams: "streams.tif" }, "order.tif");
  await run(files, "raster_streams_to_vector",
    { streams: "order.tif", d8_pntr: "ptr.tif" }, "streams.geojson");

  await log("5/6 Membagi sub-DAS...");
  await run(files, "subbasins",
    { d8_pntr: "ptr.tif", streams: "streams.tif" }, "sub.tif");

  await log("6/6 Membuat polygon...");
  await run(files, "raster_to_vector_polygons", { input: "sub.tif" },
    "sub.geojson");

  const decode = (name: string): FeatureCollection =>
    JSON.parse(new TextDecoder().decode(files[name]));
  const basins = decode("sub.geojson");
  const streams = decode("streams.geojson");

  if (!basins.features.length || !streams.features.length) {
    throw new Error("Tidak ada sungai terbentuk. Kecilkan nilai threshold.");
  }
  const first = basins.features[0].geometry.coordinates.flat(3);
  if (Math.abs(first[0]) > 180 || Math.abs(first[1]) > 90) {
    throw new Error("DEM harus berkoordinat geografis (EPSG:4326).");
  }

  // Properti fill/stroke (simplestyle) dibaca GeoLibre sebagai warna per fitur.
  basins.features.forEach((f, i) => {
    f.properties = {
      id_subdas: i + 1,
      luas_ha: +(area(f as any) / 10000).toFixed(2),
      fill: color(i),
      "fill-opacity": 0.6,
      stroke: "#333333",
      "stroke-width": 0.5,
    };
  });
  streams.features.forEach((f) => {
    const orde = Number(f.properties.STRM_VAL) || 1;
    f.geometry.coordinates = smooth(f.geometry.coordinates);
    f.properties = {
      orde,
      stroke: orde === 1 ? "#00e5ff" : orde === 2 ? "#0099ff" : "#0050d8",
      "stroke-width": Math.min(1 + (orde - 1) * 1.2, 6),
    };
  });

  return { basins, streams };
}
