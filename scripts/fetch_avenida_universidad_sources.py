#!/usr/bin/env python3
"""
Fetch and organize every source cited in the user's research note
"avenida_universidad_queretaro_3d.md" (Av. Universidad + Río Querétaro
corridor), so the corridor can later be modelled with maximum data detail.

Everything lands in refs/avenida_universidad/ (LOCAL ONLY, gitignored per
AGENTS.md #5: PDFs, photos and videos are references, never committed).
This script is the versioned, reproducible manifest of where each source
lives and how to re-download it:

  - 4 PDFs (UAQ thesis, Municipio ciclovías doc, Revista Inclusiones paper,
    Municipio "La importancia del Río Querétaro" cuaderno), with optional
    page-level text hits for "Universidad"/"ciclov" when pypdf is present.
  - Press/photo HTML (2011 regeneration notes, El Economista, Meganoticias
    Dec-2026 announcement) and the Publimetro photo (OEM images return 403
    hotlink protection; recorded as blocked with their URLs).
  - INEGI F14C65 ficha HTML (the download flow is JS-driven; no static zip
    link exists in the page, so nothing is fabricated).
  - Overpass extractions (ODbL) for the full corridor bbox from the research
    note AND the currently playable bbox, converted to game metres
    (origin from public/data/queretaro.json) preserving the rich OSM tags
    (lanes, cycleway:left, sidewalk, width, layer) that queretaro.json drops.
  - A snapshot of what the game already has along the corridor
    (segments, cross streets, canopy trees, DENUE, QroBus stops, frontage).

Run:  python3 scripts/fetch_avenida_universidad_sources.py
"""
import hashlib
import json
import math
import shutil
from pathlib import Path

import requests
from shapely.geometry import LineString, Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "refs" / "avenida_universidad"
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X) Queretaro3D-source-fetch/1.0"}

# (filename, url, kind, note)  kind: pdf | html | img
DOWNLOADS = [
    ("pdf/uaq_tesis_universidad_ciclovia_RI000750.pdf",
     "https://ri-ng.uaq.mx/bitstream/123456789/6766/1/RI000750.pdf", "pdf",
     "Tesis UAQ: Externalidades inducidas por los carriles segregados de bicicleta. Caso particular: avenida universidad. Delimita BQ-Tecnológico-5 de Febrero y documenta 2.6 km de ciclovía Ezequiel Montes-BQ."),
    ("pdf/municipio_corredores_ciclistas_universidad.pdf",
     "https://municipiodequeretaro.gob.mx/wp-content/uploads/2019/08/03_lb-ciclovias-comprimido_compressed.pdf", "pdf",
     "Municipio de Querétaro: documento de corredores ciclistas. Evaluaciones de ubicación de la ciclovía en Av. Universidad (ver hits ~p.200) y láminas de criterios de diseño."),
    ("pdf/revista_inclusiones_rio_queretaro.pdf",
     "https://revistainclusiones.org/index.php/inclu/article/download/3410/3407", "pdf",
     "Investigación sobre el Río Querétaro y su entorno urbano (Inclusiones). Fotografías 2021: cruce Universidad x Ezequiel Montes y tramo Tecnológico-5 de Febrero (pp.5-6)."),
    ("pdf/municipio_cuaderno_rio_queretaro.pdf",
     "https://www.municipiodequeretaro.gob.mx/wp-content/uploads/2021/11/Cuaderno-de-Investigacion-6.pdf", "pdf",
     "Municipio: 'La importancia del Río Querétaro'. Foto del río a la altura de Av. Universidad (2019, p.12)."),
    ("html/eloficio_margenes_regeneracion_2011.html",
     "https://eloficiodehistoriar.com.mx/las-margenes-del-rio-queretaro-seran-regeneradas-en-el-tramo-de-la-calle-de-ezequielntes-a-la-bernardo-quintana/", "html",
     "2011: regeneración de márgenes Ezequiel Montes-BQ (parque lineal, banquetas adoquinadas, ciclovía segregada, puentes, cableado subterráneo)."),
    ("html/eloficio_avance_obras_2011.html",
     "https://eloficiodehistoriar.com.mx/la-sra-sandra-a-de-calzada-visito-los-avances-de-el-embellecimiento-de-la-antigua-avenida-del-rio-hoy-universidad/", "html",
     "Mayo 2011: avance de obras; trasplante de 266 árboles y compromiso de plantar >=1000 especies (árboles/arbustos/cubresuelos). Cifra histórica, NO inventario actual."),
    ("html/eleconomista_liberan_obras_2011.html",
     "https://www.eleconomista.com.mx/estados/Liberan-obras-en-Queretaro-20111009-0021.html", "html",
     "El Economista, 9-oct-2011: liberación/avance de obras de la regeneración."),
    ("html/meganoticias_rescate_rio_2026.html",
     "https://www.meganoticias.mx/queretaro/noticia/anuncia-alcalde-capitalino-rescate-del-r%C3%ADo-quer%C3%A9taro-y-rehabilitacion-de-avenida-universidad/796006", "html",
     "Meganoticias, 7-dic-2026: ANUNCIO de ~$2M MXN (guarniciones, rehabilitación de ciclovía, limpieza del río, decoración navideña) Ezequiel Montes-BQ. Anuncio != obra concluida; no usar solo como estado actual."),
    ("html/oem_ciclovia_reubicacion.html",
     "https://oem.com.mx/diariodequeretaro/local/definiran-la-reubicacion-de-ciclovia-de-universidad-17920735", "html",
     "Diario de Querétaro: definirán reubicación de la ciclovía de Universidad. El HTML del artículo respondió 403 al fetcher (las fotos OEM sí bajan con UA de navegador); abrir en navegador y verificar fecha/estado antes de modelar ciclovía."),
    ("html/oem_ciclovia_sentencia.html",
     "https://oem.com.mx/diariodequeretaro/local/ciclovia-de-universidad-sentenciada-a-muerte-17876443", "html",
     "Diario de Querétaro: ciclovía de Universidad 'sentenciada' (relevante: el estado actual puede diferir del diseño 2011)."),
    ("html/inegi_ficha_F14C65_2023.html",
     "https://www.inegi.org.mx/app/biblioteca/ficha.html?upc=889463870838", "html",
     "INEGI Información Topográfica F14C65 Santiago de Querétaro 2023, 1:50 000. Contexto territorial; la descarga vectorial es flujo JS de INEGI (sin zip estático en el HTML)."),
    ("html/inegi_vectorial_F14C65_2019.html",
     "https://www.inegi.org.mx/app/biblioteca/ficha.html?upc=889463833550", "html",
     "INEGI Conjunto de Datos Vectoriales Topográficos F14C65 (2019). Misma nota de descarga JS."),
    ("html/cuenca_rio_mapas.html",
     "https://www.cuencarioqueretaro.com/mapas", "html",
     "Comisión de Cuenca del Río Querétaro: mapas de topografía/hidrografía/microcuencas. HTML descargado OK con requests (2026-12-25); las capas interactivas se consultan en navegador."),
    ("img/publimetro_rio_queretaro_arbolado.jpg",
     "https://www.publimetro.com.mx/resizer/v2/3QASKIJVPVCG3NM54OCJZVDYG4.jpg?auth=f6545ba57fb2c6d1edb971fa32d242f9d71c74b1fa4010caacf816f637ec3943&height=720&smart=true&width=1280", "img",
     "Foto de referencia visual (Publimetro, 30-abr-2024): tramo arbolado del Río Querétaro. NO es medición geométrica."),
    ("img/oem_ciclovia_arbolada.webp",
     "https://oem.com.mx/diariodequeretaro/img/18676585/1559574130/BASE_LANDSCAPE/1200/image.webp", "img",
     "Foto ciclovía arbolada de Av. Universidad (OEM). Descarga OK con User-Agent de navegador (curl sin UA recibió 403 en la prueba inicial)."),
    ("img/oem_ciclovia_separada.webp",
     "https://oem.com.mx/diariodequeretaro/img/17860772/1558497677/BASE_LANDSCAPE/1200/image.webp", "img",
     "Foto carril ciclista separado en Av. Universidad (OEM). Descarga OK con User-Agent de navegador."),
    ("img/youtube_ciclovia_2011_thumb.jpg",
     "https://img.youtube.com/vi/31dxwcCh-OY/hqdefault.jpg", "img",
     "Miniatura: Ciclovía de Av. Universidad horas después de su inauguración (2011). Video: https://www.youtube.com/watch?v=31dxwcCh-OY (archivar con yt-dlp si se necesita local; nunca commitear mp4)."),
    ("img/youtube_puente_universidad_2024_thumb.jpg",
     "https://img.youtube.com/vi/W2nq4JfZYUA/hqdefault.jpg", "img",
     "Miniatura: Puente Universidad, Noticias RTQ (17-ene-2024). Video: https://www.youtube.com/watch?v=W2nq4JfZYUA"),
]

# Overpass bboxes (south,west,north,east). FULL = the research note's box
# (reaches 5 de Febrero, far west of the playable perimeter). PLAYABLE =
# game x[-1600,1100], z[-980,-300] converted with the game origin.
OVERPASS_BBOXES = {
    "full": (20.593, -100.417, 20.603, -100.374),
    "jugable": (20.595, -100.401, 20.602, -100.374),
}
OVERPASS_TMPL = """
[out:json][timeout:120];
(
  nwr["waterway"~"river|stream|canal"]({bbox});
  nwr["natural"="water"]({bbox});
  nwr["natural"="tree"]({bbox});
  nwr["leisure"~"park|garden"]({bbox});
  nwr["highway"~"footway|path|cycleway|pedestrian"]({bbox});
  nwr["barrier"="retaining_wall"]({bbox});
  nwr["bridge"]({bbox});
  nwr["name"~"Universidad|Ayutla"]({bbox});
);
out geom;
"""

# Thesis corridor endpoints (DMS from the UAQ thesis via the research note).
def _dms(d, m, s, sign=1):
    return sign * (d + m / 60 + s / 3600)

THESIS_ENDPOINTS = {
    "Boulevard_Bernardo_Quintana": (_dms(20, 36, 0.84), _dms(100, 22, 33.63, -1)),
    "Avenida_Tecnologico_cambia_a_Rio_Ayutla": (_dms(20, 35, 43.94), _dms(100, 24, 25.42, -1)),
    "Avenida_5_de_Febrero": (_dms(20, 35, 42.85), _dms(100, 24, 53.31, -1)),
    "OSM_link_research_note": (20.5955, -100.40),
}

manifest = []


def fetch(url, dest: Path, kind: str, note: str) -> dict:
    dest.parent.mkdir(parents=True, exist_ok=True)
    rec = {"file": str(dest.relative_to(OUT)), "url": url, "kind": kind, "note": note}
    try:
        r = requests.get(url, headers=UA, timeout=180)
        rec["http"] = r.status_code
        rec["content_type"] = r.headers.get("Content-Type", "")
        if r.ok and len(r.content) > 200:
            dest.write_bytes(r.content)
            rec["bytes"] = len(r.content)
            rec["sha256"] = hashlib.sha256(r.content).hexdigest()[:16]
            rec["status"] = "ok"
        else:
            rec["status"] = "blocked_or_empty"
            rec["bytes"] = len(r.content)
    except Exception as e:  # noqa: BLE001 - manifest must record, not crash, per source
        rec["status"] = f"error: {e}"
    manifest.append(rec)
    print(f"{rec['status']:>18}  {rec['file']}  ({rec.get('bytes', 0)} B, http {rec.get('http', '-')})")
    return rec


def pdf_text_hits(pdf_path: Path) -> Path | None:
    """Save pages mentioning Universidad/ciclovía (needs pypdf; optional)."""
    try:
        from pypdf import PdfReader
    except ImportError:
        print(f"  [sin pypdf] hits omitidos para {pdf_path.name} (pip install pypdf)")
        return None
    try:
        reader = PdfReader(str(pdf_path))
    except Exception as e:  # noqa: BLE001
        print(f"  [pdf ilegible] {pdf_path.name}: {e}")
        return None
    hits = []
    for i, page in enumerate(reader.pages, start=1):
        try:
            text = page.extract_text() or ""
        except Exception:  # noqa: BLE001
            continue
        low = text.lower()
        if "universidad" in low or "ciclov" in low or "río querétaro" in low or "rio queretaro" in low:
            hits.append(f"\n===== PAGINA {i}/{len(reader.pages)} =====\n{text[:6000]}")
    dest = OUT / "pdf_text_hits" / (pdf_path.stem + "_hits.txt")
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(f"{pdf_path.name}: {len(reader.pages)} paginas, {len(hits)} con hits\n" + "\n".join(hits), encoding="utf-8")
    print(f"  hits: {len(hits)} paginas -> {dest.relative_to(OUT)}")
    return dest


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for sub in ("pdf", "html", "img"):
        (OUT / sub).mkdir(exist_ok=True)

    original = Path.home() / "Downloads" / "avenida_universidad_queretaro_3d.md"
    if original.exists():
        shutil.copyfile(original, OUT / "avenida_universidad_original.md")
        manifest.append({"file": "avenida_universidad_original.md", "url": "(local: ~/Downloads)",
                         "kind": "md", "status": "ok (copia local del md del usuario)", "note": "Investigación original del usuario; las fuentes de abajo la verifican/descargan."})
    else:
        manifest.append({"file": "avenida_universidad_original.md", "url": "~/Downloads/avenida_universidad_queretaro_3d.md",
                         "kind": "md", "status": "missing", "note": "No estaba en ~/Downloads al correr el script."})

    for rel, url, kind, note in DOWNLOADS:
        fetch(url, OUT / rel, kind, note)

    for pdf in sorted((OUT / "pdf").glob("*.pdf")):
        rec = next((m for m in manifest if m["file"] == f"pdf/{pdf.name}"), None)
        if rec and rec["status"] == "ok":
            hits = pdf_text_hits(pdf)
            rec["text_hits"] = str(hits.relative_to(OUT)) if hits else None

    # ---------- Overpass -> game coordinates ----------
    city = json.loads((ROOT / "public" / "data" / "queretaro.json").read_text(encoding="utf-8"))
    lat0, lon0 = city["origin"]["lat"], city["origin"]["lon"]
    cos0 = math.cos(math.radians(lat0))

    def to_game(lat, lon):
        return [(lon - lon0) * 111320.0 * cos0, -(lat - lat0) * 111320.0]

    def classify(e):
        t = e.get("tags", {})
        if "waterway" in t:
            return f"waterway:{t['waterway']}"
        if t.get("natural") == "water":
            return "natural:water"
        if t.get("natural") == "tree":
            return "natural:tree"
        if "leisure" in t:
            return f"leisure:{t['leisure']}"
        if "bridge" in t:
            return f"bridge:{t.get('highway', '?')}"
        if "highway" in t:
            return f"highway:{t['highway']}"
        if "barrier" in t:
            return f"barrier:{t['barrier']}"
        if "name" in t:
            return "named"
        return "other"

    for label, bbox in OVERPASS_BBOXES.items():
        q = OVERPASS_TMPL.format(bbox=",".join(str(v) for v in bbox))
        raw_path = OUT / f"overpass_corridor_{label}.json"
        try:
            r = requests.post("https://overpass-api.de/api/interpreter", data={"data": q},
                              headers={**UA, "User-Agent": "Queretaro3D-source-fetch/1.0 (local dev)"}, timeout=300)
            r.raise_for_status()
            raw_path.write_bytes(r.content)
            data = r.json()
        except Exception as e:  # noqa: BLE001
            manifest.append({"file": raw_path.name, "url": "https://overpass-api.de/api/interpreter",
                             "kind": "overpass", "status": f"error: {e}",
                             "note": f"bbox {bbox}. Reintentar; curl a Overpass devolvió 406 una vez, requests POST funcionó."})
            print(f"overpass {label}: ERROR {e}")
            continue

        nodes = {e["id"]: (e["lat"], e["lon"]) for e in data["elements"] if e["type"] == "node"}
        features, counts = [], {}
        for e in data["elements"]:
            cls = classify(e)
            counts[cls] = counts.get(cls, 0) + 1
            geom = None
            if "geometry" in e:
                geom = [to_game(p["lat"], p["lon"]) for p in e["geometry"]]
            elif "nodes" in e and all(n in nodes for n in e["nodes"]):
                geom = [list(to_game(*nodes[n])) for n in e["nodes"]]
            elif e["type"] == "node":
                geom = [list(to_game(e["lat"], e["lon"]))]
            features.append({"osm_type": e["type"], "osm_id": e["id"], "class": cls,
                             "tags": e.get("tags", {}), "game_xy": geom})
        game_path = OUT / f"osm_corridor_{label}_game.json"
        game_path.write_text(json.dumps({
            "source": "OpenStreetMap via Overpass (ODbL)", "bbox_s_w_n_e": bbox,
            "osm_base_UTC": data.get("osm3s", {}).get("timestamp_osm_base"),
            "origin": {"lat": lat0, "lon": lon0},
            "counts": counts, "features": features,
        }, ensure_ascii=False, indent=1), encoding="utf-8")
        manifest.append({"file": f"osm_corridor_{label}_game.json", "url": "https://overpass-api.de/api/interpreter",
                         "kind": "overpass", "status": "ok", "bytes": game_path.stat().st_size,
                         "sha256": hashlib.sha256(game_path.read_bytes()).hexdigest()[:16],
                         "note": f"{len(features)} elementos {counts}. Crudo en overpass_corridor_{label}.json. "
                                 "Coords [x=este, z(game)] en metros; tags completos (lanes/cycleway:left/sidewalk/width/layer) preservados."})
        print(f"overpass {label}: {len(features)} elementos -> {game_path.name}")

    # ---------- What the game already has ----------
    uni = [r for r in city["roads"] if "Universidad" in r["n"]]
    uni_line = unary_union([LineString(r["p"]) for r in uni]) if uni else None
    xs = [p[0] for r in uni for p in r["p"]]
    zs = [p[1] for r in uni for p in r["p"]]
    cross = sorted({r["n"] for r in city["roads"] if r["n"] and "Universidad" not in r["n"]
                    and uni_line is not None and LineString(r["p"]).intersects(uni_line.buffer(3))})
    canopy = json.loads((ROOT / "public" / "data" / "queretaro_canopy_trees.json").read_text(encoding="utf-8"))
    from shapely.geometry import Point
    near_trees = 0
    frontage_buildings = 0
    near_denue = 0
    near_qrobus = 0
    if uni_line is not None:
        near_trees = sum(1 for t in canopy.get("trees", []) if uni_line.distance(Point(t[0], t[1])) < 80)
        frontage_buildings = sum(1 for b in city["buildings"] if Polygon(b["p"]).distance(uni_line) < 40)
        denue = json.loads((ROOT / "public" / "data" / "denue_queretaro.json").read_text(encoding="utf-8"))
        near_denue = sum(1 for s in denue.get("stores", []) if uni_line.distance(Point(s["x"], s["z"])) < 80)
        stops = json.loads((ROOT / "public" / "data" / "qrobus_stops.json").read_text(encoding="utf-8"))
        near_qrobus = sum(1 for s in stops.get("stops", stops if isinstance(stops, list) else [])
                          if uni_line.distance(Point(s["x"], s["z"])) < 60)
    snapshot = {
        "universidad_segments_in_game": len(uni),
        "game_bounds": {"x": [round(min(xs)), round(max(xs))], "z": [round(min(zs)), round(max(zs))]},
        "segment_widths": sorted({r["w"] for r in uni}),
        "cross_streets_intersecting_O": cross,
        "canopy_trees_within_80m": near_trees,
        "buildings_within_40m_of_axis": frontage_buildings,
        "denue_stores_within_80m": near_denue,
        "qrobus_stops_within_60m": near_qrobus,
        "river_in_game": "none: public/data/queretaro.json has no waterway layer at all",
        "thesis_endpoints_game": {k: [round(v[0]), round(v[1])] for k, v in
                                  ((name, to_game(lat, lon)) for name, (lat, lon) in THESIS_ENDPOINTS.items())},
        "note": "OSM tag richness (lanes 2-3/calzada, oneway, cycleway:left=track, sidewalk, lit, maxspeed 40) "
                "exists in the Overpass extraction but was stripped by the queretaro.json build (name/k/w only).",
    }
    snap_path = OUT / "current_game_corridor.json"
    snap_path.write_text(json.dumps(snapshot, ensure_ascii=False, indent=1), encoding="utf-8")
    manifest.append({"file": "current_game_corridor.json", "url": "(derivado local)", "kind": "derived",
                     "status": "ok", "note": f"Estado actual en el juego: {snapshot['universidad_segments_in_game']} segmentos Universidad, "
                     f"bounds x{snapshot['game_bounds']['x']} z{snapshot['game_bounds']['z']}, {near_trees} árboles de dosel a <80 m."})

    (OUT / "MANIFEST.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    lines = ["# refs/avenida_universidad — paquete de fuentes Av. Universidad + Río Querétaro",
             "",
             "> LOCAL ONLY (gitignored). No commitear PDFs/fotos/video. Re-descargar con:",
             "> `python3 scripts/fetch_avenida_universidad_sources.py`",
             "> Resumen versionado para agentes: `AVENIDA_UNIVERSIDAD_FUENTES.md` (raíz) y CONTEXTO_PROYECTO.md §6.",
             ""]
    for m in manifest:
        lines.append(f"- **{m['file']}** — `{m['status']}` · {m.get('note', '')} · {m['url']}")
    (OUT / "README.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"\nManifiesto: {len(manifest)} entradas -> refs/avenida_universidad/MANIFEST.json")


if __name__ == "__main__":
    main()
