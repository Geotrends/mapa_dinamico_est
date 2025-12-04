import sys
import json  # ← NECESARIO ANTES DE USARLO
import pandas as pd
import numpy as np
from pathlib import Path
import geopandas as gpd
from shapely.geometry import Polygon, mapping
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
import matplotlib.colors as mcolors
from scipy.interpolate import griddata
import warnings
warnings.filterwarnings("ignore", message="PROJ")
warnings.filterwarnings("ignore", message="Columns")

# ----------------------------------------------------
# 🟦 Leer fuentes desde argumentos enviados por Node.js
# ----------------------------------------------------
if len(sys.argv) > 1:
    try:
        fuentes_arg = json.loads(sys.argv[1])
        print("📥 Fuentes recibidas desde Node:", fuentes_arg)
        fuentes = fuentes_arg
    except Exception as e:
        print("❌ Error leyendo fuentes desde Node:", e)
        fuentes = []
else:
    try:
        with open(JSON_PATH, "r") as f:
            fuentes = json.load(f).get("fuentes", [])
        print("📦 Fuentes desde archivo:", fuentes)
    except:
        print("⚠️ No se encontraron fuentes, usando todas.")
        fuentes = []

# ---------------------------------------------------------------------
# 0. Directorios
# ---------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR.parent / "public" / "data"

CSV_PATH = DATA_DIR / "MEDELLIN_V.csv"
GEO_PATH = DATA_DIR / "recep.geojson"
JSON_PATH = DATA_DIR / "fuentes.json"

OUTPUT_JOIN = DATA_DIR / "recep_niveles.geojson"
OUTPUT_PNG = DATA_DIR / "ruido.png"
OUTPUT_PGW = DATA_DIR / "ruido.pgw"
OUTPUT_EXTENT = DATA_DIR / "ruido_extent_4326.json"
OUTPUT_ISO = DATA_DIR / "isocurvas.geojson"
OUTPUT_EXTENT_GEOJSON = DATA_DIR / "extent_bbox.geojson"

print("\n=======================")
print("📁 Generando raster acústico...")
print("=======================\n")

# ---------------------------------------------------------------------
# 1. CSV + cálculo energético
# ---------------------------------------------------------------------
df = pd.read_csv(CSV_PATH)

# try:
#     with open(JSON_PATH, "r") as f:
#         fuentes = json.load(f).get("fuentes", [])
# except:
#     fuentes = []

id_col = "Name_y" if "Name_y" in df.columns else "Name"
df = df[~df[id_col].isin(["X", "Y"])]

exclude = [id_col, "X", "Y"]
all_numeric = [c for c in df.columns if c not in exclude]
columnas = all_numeric if not fuentes else [c for c in fuentes if c in df.columns]

df_numeric = df[columnas].apply(pd.to_numeric, errors="coerce").fillna(0)
energia = 10 ** (df_numeric / 10)
df["energia_total"] = energia.sum(axis=1)
df["nivel_ruido"] = (10 * np.log10(df["energia_total"].replace(0, np.nan))).fillna(0)

print("✔ Cálculo energético completado")

# ---------------------------------------------------------------------
# 2. GeoJSON receptores (EPSG:4326)
# ---------------------------------------------------------------------
gdf = gpd.read_file(GEO_PATH)

gdf["pointid"] = gdf["pointid"].astype(str)
df[id_col] = df[id_col].astype(str)

gdf_join = gdf.merge(
    df[[id_col, "nivel_ruido"]],
    left_on="pointid",
    right_on=id_col,
    how="left"
)

gdf_join.to_file(OUTPUT_JOIN, driver="GeoJSON")
print("✔ Join completado")

# ---------------------------------------------------------------------
# 3. EXTENT REAL desde receptores
# ---------------------------------------------------------------------
minx, miny, maxx, maxy = gdf_join.total_bounds

print("\n📐 EXTENT REAL USADO:")
print("minx:", minx)
print("miny:", miny)
print("maxx:", maxx)
print("maxy:", maxy)

extent = {
    "minx": float(minx),
    "miny": float(miny),
    "maxx": float(maxx),
    "maxy": float(maxy),
    "crs": "EPSG:4326"
}

with open(OUTPUT_EXTENT, "w") as f:
    json.dump(extent, f, indent=4)

# ---------------------------------------------------------------------
# 4. Interpolación EXACTA sobre este extent
# ---------------------------------------------------------------------
lon = gdf_join.geometry.x.values
lat = gdf_join.geometry.y.values
val = gdf_join["nivel_ruido"].values

NX = 1600
NY = int(NX * (maxy - miny) / (maxx - minx))
NY = max(NY, 10)

grid_lon = np.linspace(minx, maxx, NX)
grid_lat = np.linspace(miny, maxy, NY)
grid_lon, grid_lat = np.meshgrid(grid_lon, grid_lat)

grid_val = griddata(
    (lon, lat),
    val,
    (grid_lon, grid_lat),
    method="linear"
)

print("✔ Interpolación generada")

# ---------------------------------------------------------------------
# 5. Escala de colores
# ---------------------------------------------------------------------
color_values = [35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90]
color_hex = [
    "#ffffff00",             # transparente < 35
    "#a1d99b", "#31a354", "#006d2c",
    "#fee391", "#fec44f", "#fe9929",
    "#ef3b2c", "#f768a1", "#74c476",
    "#0570b0", "#08306b"
]

cmap = mcolors.ListedColormap(color_hex[1:])
norm = mcolors.BoundaryNorm(color_values, cmap.N)

# ---------------------------------------------------------------------
# 6. PNG georreferenciado en EPSG:4326
# ---------------------------------------------------------------------
fig = plt.figure(frameon=False)
fig.set_size_inches(12, 10)
ax = plt.Axes(fig, [0, 0, 1, 1])
ax.set_axis_off()
fig.add_axes(ax)

masked = np.where(grid_val < 35, np.nan, grid_val)
cmap2 = mcolors.ListedColormap(cmap.colors)
cmap2.set_bad(alpha=0)

ax.imshow(
    masked,
    extent=[minx, maxx, miny, maxy],
    origin="lower",
    cmap=cmap2,
    norm=norm
)

# Dibujar extent sobre la imagen
ax.plot(
    [minx, maxx, maxx, minx, minx],
    [miny, miny, maxy, maxy, miny],
    color="red",
    linewidth=2,
    linestyle="--"
)

plt.savefig(OUTPUT_PNG, dpi=300, transparent=True,  bbox_inches='tight', pad_inches=0 )
plt.close()

print("✔ PNG exportado:", OUTPUT_PNG)

# ---------------------------------------------------------------------
# 7. PGW
# ---------------------------------------------------------------------
pixel_x = (maxx - minx) / NX
pixel_y = -((maxy - miny) / NY)

with open(OUTPUT_PGW, "w") as f:
    f.write(f"{pixel_x}\n")
    f.write("0\n")
    f.write("0\n")
    f.write(f"{pixel_y}\n")
    f.write(f"{minx}\n")
    f.write(f"{maxy}\n")

print("✔ PGW exportado:", OUTPUT_PGW)

# ---------------------------------------------------------------------
# 8. EXTENT GEOJSON
# ---------------------------------------------------------------------
extent_poly = Polygon([
    (minx, miny),
    (maxx, miny),
    (maxx, maxy),
    (minx, maxy),
    (minx, miny)
])

extent_geojson = {
    "type": "FeatureCollection",
    "features": [{
        "type": "Feature",
        "properties": {"layer": "extent"},
        "geometry": mapping(extent_poly)
    }]
}

with open(OUTPUT_EXTENT_GEOJSON, "w") as f:
    json.dump(extent_geojson, f, indent=4)

print("✔ EXTENT GeoJSON generado")

# ---------------------------------------------------------------------
# 9. ISOCURVAS
# ---------------------------------------------------------------------
features = []
plt.figure(figsize=(10, 8))
contours = plt.contour(
    grid_lon, grid_lat, grid_val,
    levels=color_values,
    colors="black"
)

for i, col in enumerate(contours.collections):
    for path in col.get_paths():
        coords = path.vertices
        if len(coords) > 3:
            poly = Polygon(coords)
            if poly.is_valid:
                features.append({
                    "type": "Feature",
                    "properties": {"valor": color_values[i]},
                    "geometry": mapping(poly)
                })

with open(OUTPUT_ISO, "w") as f:
    json.dump(
        {"type": "FeatureCollection", "features": features},
        f,
        indent=4
    )

print("✔ Isocurvas generadas")
print("\n🎉 COMPLETO — Raster, PGW e isocurvas listos\n")

# ---------------------------------------------------------------------
# 🔍  VERIFICACIÓN: comparar extent de capa de entrada vs PNG+PGW
# ---------------------------------------------------------------------
# print("\n=======================")
# print("🔎 COMPARACIÓN DE EXTENTS (Entrada vs Salida)")
# print("=======================\n")

# EXTENT DE ENTRADA (GeoJSON)
# in_minx, in_miny, in_maxx, in_maxy = gdf_join.total_bounds

# print("📌 EXTENT CAPA DE ENTRADA (recep.geojson):")
# print(f"  minx = {in_minx}")
# print(f"  miny = {in_miny}")
# print(f"  maxx = {in_maxx}")
# print(f"  maxy = {in_maxy}\n")

# # EXTENT DE SALIDA (PNG + PGW)
# # Cálculo desde el PGW
# with open(OUTPUT_PGW, "r") as f:
#     pgw_A = float(f.readline().strip())     # pixel_x
#     pgw_D = float(f.readline().strip())     # 0
#     pgw_B = float(f.readline().strip())     # 0
#     pgw_E = float(f.readline().strip())     # pixel_y (negativo)
#     pgw_C = float(f.readline().strip())     # minx
#     pgw_F = float(f.readline().strip())     # maxy

# out_pixel_x = pgw_A
# out_pixel_y = pgw_E  # negativo
# out_minx = pgw_C
# out_maxy = pgw_F
# out_maxx = out_minx + out_pixel_x * NX
# out_miny = out_maxy + out_pixel_y * NY   # pixel_y < 0 → resta

# print("📌 EXTENT CAPA DE SALIDA (ruido.png + ruido.pgw):")
# print(f"  minx = {out_minx}")
# print(f"  miny = {out_miny}")
# print(f"  maxx = {out_maxx}")
# print(f"  maxy = {out_maxy}\n")

# # ---------------------------------------------------------------------
# # COMPARACIÓN
# # ---------------------------------------------------------------------
# tol = 1e-10

# ok_minx = abs(in_minx - out_minx) < tol
# ok_miny = abs(in_miny - out_miny) < tol
# ok_maxx = abs(in_maxx - out_maxx) < tol
# ok_maxy = abs(in_maxy - out_maxy) < tol

# if ok_minx and ok_miny and ok_maxx and ok_maxy:
#     print("✔✔✔ EXTENT CORRECTO → Entrada y salida coinciden perfectamente.")
# else:
#     print("❌ LOS EXTENTS NO COINCIDEN:")
#     if not ok_minx: print(f"   ❗ minx difiere: entrada={in_minx}, salida={out_minx}")
#     if not ok_miny: print(f"   ❗ miny difiere: entrada={in_miny}, salida={out_miny}")
#     if not ok_maxx: print(f"   ❗ maxx difiere: entrada={in_maxx}, salida={out_maxx}")
#     if not ok_maxy: print(f"   ❗ maxy difiere: entrada={in_maxy}, salida={out_maxy}")

# # ---------------------------------------------------------------------
# # DIBUJO ASCII
# # ---------------------------------------------------------------------
# print("\n📐 DIAGRAMA ASCII DEL EXTENT:\n")

# print(f" Entrada: ({in_minx:.5f}, {in_maxy:.5f}) ┌──────────────┐")
# print(f"                             │   RECEP     │")
# print(f" Entrada: ({in_minx:.5f}, {in_miny:.5f}) └──────────────┘ ({in_maxx:.5f}, {in_miny:.5f})")
# print(f" Entrada: ({in_maxx:.5f}, {in_maxy:.5f})")

# print("\n────────────────────────────────────────────\n")

# print(f" Salida:  ({out_minx:.5f}, {out_maxy:.5f}) ┌──────────────┐")
# print(f"                             │   PNG/PGW   │")
# print(f" Salida:  ({out_minx:.5f}, {out_miny:.5f}) └──────────────┘ ({out_maxx:.5f}, {out_miny:.5f})")
# print(f" Salida:  ({out_maxx:.5f}, {out_maxy:.5f})\n")

# print("============================================\n")