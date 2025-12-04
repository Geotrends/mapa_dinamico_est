const INITIAL_CENTER = [-75.5812, 6.2442];
const INITIAL_ZOOM = 14;
const INITIAL_PITCH = 20;

let listaMAZMP = [];
let seleccionadosSet = new Set();   // ← IDs seleccionados para pintar

function showSpinner() {
  document.getElementById("spinner").classList.remove("hidden");
}

function hideSpinner() {
  document.getElementById("spinner").classList.add("hidden");
}

// Inicialización del mapa
const map = new maplibregl.Map({
  container: "map",
  zoom: INITIAL_ZOOM,
  center: INITIAL_CENTER,
  pitch: INITIAL_PITCH,
  style: {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://a.tile.openstreetmap.org/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 19,
      },
      terrainSource: {
        type: "raster-dem",
        url: "https://demotiles.maplibre.org/terrain-tiles/tiles.json",
      },
    },
    layers: [{ id: "osm", type: "raster", source: "osm" }],
    terrain: { source: "terrainSource", exaggeration: 1 },
  },
  maxZoom: 18,
  maxPitch: 85,
});

// Sidebar
function toggleSidebar(id) {
  const elem = document.getElementById(id);
  elem.classList.toggle("collapsed");
}

function addGeoJsonLayer(map, id, dataUrl, type, paint, layout) {
  if (map.getSource(id)) return;

  map.addSource(id, {
    type: "geojson",
    data: dataUrl,
  });

  map.addLayer({
    id,
    type,
    source: id,
    paint,
    layout,
  });
}

async function cargarMapaRuido() {
  try {
    console.log("🌡 Cargando raster de ruido...");

    // Leer extent desde Python
    const resp = await fetch("/data/ruido_extent_4326.json");
    const extent = await resp.json();

    const lon_min = extent.minx;
    const lon_max = extent.maxx;
    const lat_min = extent.miny;
    const lat_max = extent.maxy;

    // ===============================================================
    // 🔍 DEBUG VISUAL DEL EXTENT — AGREGAR 4 PUNTOS DE ESQUINAS
    // ===============================================================
    console.log("🔍 Extent real enviado por Python:");
    console.log(" UL:", [lon_min, lat_max]);
    console.log(" UR:", [lon_max, lat_max]);
    console.log(" LR:", [lon_max, lat_min]);
    console.log(" LL:", [lon_min, lat_min]);

    const extentPoints = {
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          properties: { corner: "UL" }, // Upper Left
          geometry: { type: "Point", coordinates: [lon_min, lat_max] },
        },
        {
          type: "Feature",
          properties: { corner: "UR" }, // Upper Right
          geometry: { type: "Point", coordinates: [lon_max, lat_max] },
        },
        {
          type: "Feature",
          properties: { corner: "LR" }, // Lower Right
          geometry: { type: "Point", coordinates: [lon_max, lat_min] },
        },
        {
          type: "Feature",
          properties: { corner: "LL" }, // Lower Left
          geometry: { type: "Point", coordinates: [lon_min, lat_min] },
        },
      ],
    };

    // Fuente
    if (map.getSource("extent_debug")) {
      map.getSource("extent_debug").setData(extentPoints);
    } else {
      map.addSource("extent_debug", {
        type: "geojson",
        data: extentPoints,
      });
    }

    // Capa
    if (!map.getLayer("extent_debug_layer")) {
      map.addLayer({
        id: "extent_debug_layer",
        type: "circle",
        source: "extent_debug",
        paint: {
          "circle-radius": 8,
          "circle-color": "#ff0000",
          "circle-stroke-width": 2,
          "circle-stroke-color": "#ffffff",
        },
      });
    }

    console.log("📐 Extent raster:", extent);

    // 1. Registrar source como imagen (si no existe aún)
    // ⚠️ Siempre actualizar el source si ya existe
    if (map.getSource("ruido_raster")) {
      map.getSource("ruido_raster").updateImage({
        url: "/data/ruido.png",
        coordinates: [
          [lon_min, lat_max],
          [lon_max, lat_max],
          [lon_max, lat_min],
          [lon_min, lat_min],
        ],
      });
    } else {
      map.addSource("ruido_raster", {
        type: "image",
        url: "/data/ruido.png",
        coordinates: [
          [lon_min, lat_max],
          [lon_max, lat_max],
          [lon_max, lat_min],
          [lon_min, lat_min],
        ],
      });
    }

    // 2. Determinar la primera capa "de datos" para poner el raster debajo
    const styleLayers = map.getStyle().layers;
    // buscamos la primera capa que no sea el fondo base 'osm'
    const firstOverlayLayer = styleLayers.find((l) => l.id !== "osm");

    const beforeId = firstOverlayLayer ? firstOverlayLayer.id : undefined;

    // 3. Añadir la capa raster por debajo del resto
    if (!map.getLayer("RuidoRaster")) {
      map.addLayer(
        {
          id: "RuidoRaster",
          type: "raster",
          source: "ruido_raster",
          paint: {
            "raster-opacity": 0.75,
          },
        },
        beforeId // 👈 clave: dibujar antes de la primera capa de datos
      );
    } else if (beforeId) {
      // por si ya existía, la movemos a la posición correcta
      map.moveLayer("RuidoRaster", beforeId);
    }

    console.log(
      "✔ Raster de ruido cargado correctamente (debajo de las demás capas)."
    );
  } catch (err) {
    console.error("❌ Error cargando ruido_raster:", err);
  }
}

function generarControlDeCapas(config) {
  const layerList = document.getElementById("layerList");
  layerList.innerHTML = "";

  config.capas.forEach((capa) => {
    const item = document.createElement("div");
    item.innerHTML = `
            <label>
                <input type="checkbox" checked data-layer="${capa.id}">
                ${capa.id}
            </label>
        `;
    layerList.appendChild(item);
  });

  layerList.querySelectorAll("input[type=checkbox]").forEach((chk) => {
    chk.addEventListener("change", (e) => {
      const layerId = e.target.dataset.layer;
      const visible = e.target.checked ? "visible" : "none";
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, "visibility", visible);
      }
    });
  });
}

// Carga dinámica de capas
async function cargarCapasDesdeConfig() {
    try {
        const resp = await fetch("/data/capas.json");
        const config = await resp.json();

        config.capas.forEach(capa => {
            // ➤ Crear source
            if (!map.getSource(capa.id)) {
                map.addSource(capa.id, capa.source);
            }

            // ➤ Crear subcapas (layers[])
            capa.layers.forEach(sub => {
                const layerId = sub.id;

                if (!map.getLayer(layerId)) {
                    map.addLayer({
                        id: layerId,
                        type: sub.type,
                        source: capa.id,
                        paint: sub.paint || {},
                        layout: sub.layout || {}
                    });
                }
            });
        });

        generarControlDeCapas(config);

    } catch (err) {
        console.error("Error cargando capas.json:", err);
    }
}

map.on("load", async () => {
  toggleSidebar("right");
  await cargarCapasDesdeConfig();
  await aplicarNivelesAReceptores();
//   await cargarMapaRuido(); // <- NUEVA LÍNEA
});


/* Popup para Establecimientos */
map.on("click", "Establecimientos-fill", (e) => {
  const props = e.features[0].properties;

  // --- Popup estilizado Geotrends ---
  let html = `
    <div class="popup-gt">

        <h3>Establecimiento</h3>
  `;

  // Mostrar SOLO campos seleccionados y bien formateados
  // Ajusta aquí los campos que realmente importan:
  const camposMostrar = [
    "Nombre",
    "Direccion",
    "Tipo",
    "MAZMP",
    "Barrio",
    "Comuna"
  ];

  camposMostrar.forEach((campo) => {
    if (props[campo] !== undefined) {
      html += `
        <div class="popup-row">
            <div class="label">${campo}</div>
            <div class="value">${props[campo]}</div>
        </div>
      `;
    }
  });

  // Botón estilizado personalizado
  html += `
      <button 
          class="btnPopupAdd"
          data-mazmp="${props.MAZMP}"
          id="btnMostrarMAZMP">
          ➕ Agregar a la lista
      </button>
    </div>
  `;

  new maplibregl.Popup()
    .setLngLat(e.lngLat)
    .setHTML(html)
    .addTo(map);
});

// Cambia cursor al pasar sobre Establecimientos
map.on("mouseenter", "Establecimientos", () => {
  map.getCanvas().style.cursor = "pointer";
});
map.on("mouseleave", "Establecimientos", () => {
  map.getCanvas().style.cursor = "";
});

document.addEventListener("click", (e) => {
  if (e.target && e.target.id === "btnMostrarMAZMP") {
    
    const valor = e.target.dataset.mazmp;
    listaMAZMP.push(valor);
    

    const panel = document.querySelector("#right .sidebar-content");

    let listadoHTML = "<ul>";
    listaMAZMP.forEach((v, index) => {
      listadoHTML += `
                <li>
                    ${v}
<button class="btnDeleteItem" data-index="${index}"></button>
                </li>`;
    });
    listadoHTML += "</ul>";

    panel.innerHTML = `
    <div class="sidebar-toggle right" onclick="toggleSidebar('right')">←</div>
    <h2>Establecimientos Seleccionados</h2>

    ${listadoHTML}

    <button id="btnGenerarMapa"
        style="margin-top:12px;padding:8px 12px;cursor:pointer;background:#1a73e8;color:white;border:none;border-radius:4px;">
        Generar mapa con estas fuentes
    </button>

    <button id="btnClearMAZMP"
        style="margin-top:10px;padding:6px 10px;cursor:pointer;">
        Borrar Lista
    </button>
`;

    document.getElementById("right").classList.remove("collapsed");
  }
});

document.addEventListener("click", (e) => {
  if (e.target && e.target.id === "btnClearMAZMP") {
    listaMAZMP = [];

    const panel = document.querySelector("#right .sidebar-content");
    panel.innerHTML = `
    <div class="sidebar-toggle right" onclick="toggleSidebar('right')">←</div>
    <h2>Estableciminetos</h2>
    <p>No hay elementos en la lista.</p>

    <button id="btnClearMAZMP"
        style="margin-top:10px;padding:6px 10px;cursor:pointer;">
        Borrar Lista
    </button>
`;
  }
});

document.getElementById("toggleLayerControl").addEventListener("click", () => {
    const panel = document.getElementById("layerControl");
    const btn = document.getElementById("toggleLayerControl");

    if (panel.classList.contains("hidden")) {
        panel.classList.remove("hidden");
        btn.textContent = "Capas ⯆";
    } else {
        panel.classList.add("hidden");
        btn.textContent = "Capas ⯈";
    }
});

document.addEventListener("click", (e) => {
  if (e.target && e.target.classList.contains("btnDeleteItem")) {
    const idx = parseInt(e.target.dataset.index, 10);
    listaMAZMP.splice(idx, 1);

    const panel = document.querySelector("#right .sidebar-content");

    let listadoHTML = "<ul>";
    listaMAZMP.forEach((v, index) => {
      listadoHTML += `
                <li>
                    ${v}
<button class="btnDeleteItem" data-index="${index}"></button>
                </li>`;
    });
    listadoHTML += "</ul>";

    panel.innerHTML = `
    <div class="sidebar-toggle right" onclick="toggleSidebar('right')">←</div>
    <h2>Lista MAZMP</h2>

    ${
      listaMAZMP.length > 0
        ? listadoHTML +
          `<button id="btnGenerarMapa"
                    style="margin-top:12px;padding:8px 12px;cursor:pointer;background:#1a73e8;color:white;border:none;border-radius:4px;">
                    Generar mapa con estas fuentes
                </button>`
        : "<p>No hay elementos en la lista.</p>"
    }

    <button id="btnClearMAZMP"
        style="margin-top:10px;padding:6px 10px;cursor:pointer;">
        Borrar Lista
    </button>
`;
  }
});

async function cargarNivelesDesdeCSV() {
  console.log("📂 Iniciando lectura de MEDELLIN_V.csv...");
  const resp = await fetch("/data/MEDELLIN_V.csv");
  const csvText = await resp.text();

  const rows = csvText
    .trim()
    .split("\n")
    .map((r) => r.split(","));
  const headers = rows[0].map((h) => h.replace(/"/g, "").trim());
  console.log("📌 Headers CSV:", headers);

  // Detectar columna ID (Name_y o Name)
  const idHeader = headers.includes("Name_y")
    ? "Name_y"
    : headers.includes("Name")
    ? "Name"
    : headers[0];

  // Columnas de nivel (en dB): todas excepto ID, X e Y
  let columnasNivel = headers.filter(
    (h) => h !== idHeader && h !== "X" && h !== "Y"
  );
  console.log("🎚️ Columnas de nivel consideradas:", columnasNivel.length);

  const niveles = {};

  for (let i = 1; i < rows.length; i++) {
    const obj = {};
    const row = rows[i];

    headers.forEach((h, idx) => {
      obj[h] = row[idx];
    });

    if (i <= 3) console.log("👉 Fila CSV cargada:", obj);

    const id = String(obj["Name_y"] || obj["Name"] || "").trim();
    if (!id) continue; // si no hay ID, saltar fila

    if (i <= 3) console.log("🔑 ID CSV normalizado:", id);

    // Extraer niveles en dB de las columnas seleccionadas
    const nivelesRaw = columnasNivel.map((h) => obj[h]);

    // Convertir a número limpiando comillas/espacios
    const nivelesNum = nivelesRaw.map((v) => {
      if (v === undefined || v === null) return NaN;
      const val = String(v).replace(/\"/g, "").trim();
      const num = parseFloat(val);
      return isNaN(num) ? NaN : num;
    });

    // Excluir valores 0 (sin aporte) y NaN
    const nivelesValidos = nivelesNum.filter((v) => !isNaN(v) && v !== 0);

    let L = null;

    if (nivelesValidos.length > 0) {
      // Versión numéricamente estable:
      // L_total = Lmax + 10 * log10( sum(10^((L - Lmax)/10)) )
      const Lmax = Math.max(...nivelesValidos);
      const suma = nivelesValidos.reduce(
        (acc, Lv) => acc + Math.pow(10, (Lv - Lmax) / 10),
        0
      );
      L = Lmax + 10 * Math.log10(suma);
    }

    const debugIDs = ["115259", "152596"]; // IDs objetivo para revisión
    if (i <= 3 || debugIDs.includes(id)) {
      console.log("──────────────────────────────────────");
      console.log("🟦 Fila procesada para ID:", id);
      console.log("Niveles brutos:", nivelesRaw);
      console.log("Niveles numéricos:", nivelesNum);
      console.log("Niveles válidos (≠0):", nivelesValidos);
      console.log("Nivel total (dB) =", L);
    }

    niveles[id] = L;
  }

  return niveles;
}

// NUEVA versión de aplicarNivelesAReceptores:
// mantiene todo lo demás igual pero hace el join usando el GeoJSON original de /data/recep.geojson
async function aplicarNivelesAReceptores() {
  const niveles = await cargarNivelesDesdeCSV();

  const src = map.getSource("Receptores");
  if (!src) {
    console.warn("⚠️ Fuente 'Receptores' no encontrada todavía.");
    return;
  }

  // Cargar explícitamente el GeoJSON original de receptores
  const respGeo = await fetch("/data/recep.geojson");
  const data = await respGeo.json();

  console.log("📍 Total receptores en GeoJSON:", data.features.length);

  data.features.forEach((f) => {
    const id = String(
      f.properties.pointid || f.properties.point_id || f.properties.Name || ""
    ).trim();

    if (id === "152596" || id === "115259") {
      console.log("🎯 Match receptor encontrado:", id, "Nivel:", niveles[id]);
    }

    if (id && niveles[id] !== undefined && niveles[id] !== null) {
      f.properties.nivel_db = niveles[id];
    }
  });

  console.log(
    "✅ Join CSV → GeoJSON completado, actualizando fuente 'Receptores'..."
  );
  src.setData(data);

  if (map.getLayer("Receptores")) {
    map.setPaintProperty("Receptores", "circle-color", [
      "interpolate",
      ["linear"],
      ["get", "nivel_db"],
      50,
      "#00ff00",
      60,
      "#ffff00",
      70,
      "#ff8800",
      80,
      "#ff0000",
    ]);

    map.setPaintProperty("Receptores", "circle-radius", [
      "interpolate",
      ["linear"],
      ["get", "nivel_db"],
      50,
      3,
      70,
      5,
      85,
      8,
    ]);
  }
}

// Popup para Receptores con nivel calculado
map.on("click", "Receptores", (e) => {
  const props = e.features[0].properties;

  const nivel =
    typeof props.nivel_db === "number"
      ? props.nivel_db.toFixed(2) + " dB"
      : "Sin datos";

  new maplibregl.Popup()
    .setLngLat(e.lngLat)
    .setHTML(
      `
            <h4>Receptor</h4>
            <b>ID:</b> ${props.pointid}<br>
            <b>Nivel Calculado:</b> ${nivel}
        `
    )
    .addTo(map);
});

map.on(
  "mouseenter",
  "Receptores",
  () => (map.getCanvas().style.cursor = "pointer")
);
map.on("mouseleave", "Receptores", () => (map.getCanvas().style.cursor = ""));

document.addEventListener("click", async (e) => {
  if (e.target && e.target.id === "btnGenerarMapa") {
    const fuentes = listaMAZMP;

    if (fuentes.length === 0) {
      alert("No hay Establecimientos seleccionados.");
      return;
    }

    // 🔥🔥 Mostrar spinner ANTES de procesar
    showSpinner();

    console.log("📤 Enviando fuentes al backend:", fuentes);

    try {
      const resp = await fetch("/api/generar_raster", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fuentes }),
      });

      const data = await resp.json();
      console.log("📥 Respuesta del backend:", data);

      if (data.ok) {
        await cargarMapaRuido();   // refresca raster
      } else {
        console.error("❌ Error generando mapa");
      }

    } catch (err) {
      console.error("❌ Error conectando al backend:", err);
    } finally {
      hideSpinner();  // 🔥 Siempre ocultar al final
    }
  }
});
