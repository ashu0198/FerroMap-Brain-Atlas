# Repository Guidelines

## Project Overview
FerroMap Brain Atlas is a web viewer for ferroptosis genes (driver / suppressor / marker / combined) mapped onto MNI152 brain anatomy. It shows:
- ABAGEN regional enrichment on Desikan-Killiany (DK) parcels
- gene-network context
- heuristic regional vulnerability scores
- a local knowledge search, shown in the UI as "FerroMap AI".

There are two apps: a FastAPI backend (`backend/`) and a React + Vite frontend (`frontend/`). Read `README.md` → **Methods & limitations** before changing anything that computes or labels values.

## Architecture & Data Flow
```
backend/data/*_top_enriched_genes_per_region.csv ─┐
backend/assets/atlas/atlas-desikankilliany.*      ├► main.py get_data() (preloaded in lifespan, locked cache) ─► FastAPI JSON / PNG / .nii.gz
backend/assets/mni_templates/*.nii.gz ────────────┘
frontend (Vite :3000) ─ fetch(`${API_BASE}/...`), API_BASE = VITE_API_BASE ?? '/api' ─ Vite proxy strips /api ─► :8000
frontend/public/data/*.json ─► utils/loadFerroData.js ─► lib/knowledge.js (searchFerroMap / generateAIAnswer) ─► KnowledgeExplorer / AIAssistantPanel
```
- **The backend is one file**: `backend/main.py` (~1275 lines). Keep it that way unless asked. Its layers, from the top:
  1. **Constants and paths**, all relative to `BASE_DIR`: `ABAGEN_SOURCE_FILES`, `DK_ATLAS_PATH`/`DK_LABELS_PATH`, `MNI_TEMPLATES`, `REQUIRED_COLUMNS`, `MOLECULAR_PROGRAMS`, `REGION_PRIORS`, `CATEGORY_WEIGHTS`, `OVERLAY_COLORS`. The env settings `MAX_GENE_MAPS` and `FRONTEND_DIST` are read here; `CORS_ORIGINS` is read near the top of the file.
  2. **Lazy loaders** that store results in module-level `_xxx_cache` variables, guarded by `_cache_lock` (an RLock); gene maps use `_gene_map_lock`. The loaders are `get_data`, `get_catalog`, `get_gene_groups`, `get_dk_atlas`, `get_atlas_grid`, `get_mni_image`, `export_template_nifti`, `get_gene_map` and `build_gene_network`. `lifespan` preloads data, the catalog and the gene groups.
  3. **`@app.get` handlers**, all sync `def`. If `FRONTEND_DIST` exists, the built frontend is mounted at `/` after all routes.
- **Atlas build**: `build_atlas_from_sources()` matches each ABAGEN row's (`Region_Name`, `hemisphere`) to a DK parcel via `atlas_parcels()` and uses the parcel centroid as x/y/z. Rows that don't match are dropped; nothing is ever placed at (0,0,0).
  - Fallback: if the source CSVs are missing, it reads `data/unified_ferroptosis_atlas.csv`. That file has no hemisphere column, so rows get the mean of the left and right centroids, using `FALLBACK_REGION_ALIASES`.
  - **`z_score` is region-level enrichment** (`Mean_Zscore`) shared by every gene listed for that region. It is not per-gene expression. The UI calls it "Region Z", and the label must stay honest.
- **Gene maps**: `/gene-map/{name}` resamples the DK atlas to the template grid and fills each parcel with its z_score (the maximum when several rows hit the same parcel). It then smooths (`nilearn.image.smooth_img`) and z-scores inside the brain mask.
  - It writes `backend/.cache/gene_maps/<map_id>.nii.gz`, which is served by `/gene-map-file/{map_id}.nii.gz` (hex ids only).
  - Files beyond the newest `MAX_GENE_MAPS` (by last use) are deleted. If you add a map parameter, bump the version tag in `map_cache_id`.
- **`/prediction`** is a heuristic (`method: "heuristic"`), not a trained model. `assets/scgpt/default_gene_vocab.json` is only used for coverage counts.
- **Frontend**:
  - **`App.jsx`** holds all UI state (`useState`/`useMemo`; no Context or store). It reads and writes the shareable URL query (`gene, view, orientation, template, z, slice`) with `history.replaceState`.
  - **`hooks/useFerroAtlas.js`** is the API layer. It exports `readJson`; other components fetch through it.
  - **`components/NiivueViewer.jsx`** is the interactive multiplanar + 3D viewer. It is lazy-loaded with `React.lazy`, because Niivue adds about 900 kB. It loads `template.file_url` and `geneMap.nifti_url` and syncs the crosshair with the `slicePositions` voxel indices. It uses the **radiological convention**, matching the backend PNG from `/mni/slice`. If WebGL or a load fails, it falls back to that PNG.
  - **`components/GeneNetworkPanel.jsx`** imports Cytoscape (npm) lazily and renders `/network`.
  - **`components/RightSidebar.jsx`** holds:
    - the region list (click a row → `/region` ranked genes);
    - the "Compare with" table (two `/gene` calls);
    - the "About these values" panel (from `/summary` `atlas` and `sources`).
  - **`components/AIAssistantPanel.jsx`** searches the local knowledge base (`lib/knowledge.js`). If the knowledge base has no match but the query is a known atlas gene, it falls back to `/gene/details` (`formatAtlasAnswer`). It calls no external AI services and has no login.

## Key Directories
| Path | Purpose |
|---|---|
| `backend/main.py` | The entire API |
| `backend/tests/` | pytest suite (`test_api.py`, `TestClient`); `pytest.ini` sets `pythonpath = .` |
| `backend/data/` | ABAGEN source CSVs, gene category lists, catalog `combined_ferr_D(H)_M(all)_S(H).csv`, and the legacy `unified_ferroptosis_atlas.csv` fallback |
| `backend/assets/atlas/` | DK parcellation NIfTI + label CSV, taken from abagen 0.1.3 (BSD-3) |
| `backend/assets/mni_templates/` | 18 FSL MNI152 `.nii.gz` files (~22 MB) |
| `backend/scripts/` | Offline research scripts, not imported by the app. They take argparse paths, need `scripts/requirements.txt`, and write to `scripts/output/` (gitignored) |
| `backend/.cache/` | Runtime output (`gene_maps/`, `brainbrowser_templates/`). Gitignored and safe to delete |
| `frontend/src/components/` | PascalCase `.jsx` UI panels |
| `frontend/src/lib/` | `brain.js` (MNI↔voxel/slice maths, `formatRegionName` with DK display names) and `knowledge.js`, each with a `*.test.js` |
| `frontend/public/data/` | The 8 knowledge-base JSON files loaded by `utils/loadFerroData.js` |

## Development Commands
```bash
# Backend: cwd MUST be backend/ (paths resolve from main.py; the module is main:app)
cd backend && python -m pip install -r requirements.txt -r requirements-dev.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000 --reload   # docs: /docs
python -m pytest -q                                                # ~3 s

# Frontend
cd frontend && npm install
npm run dev -- --host 127.0.0.1 --port 3000
npm test             # vitest run
npm run build        # vite build → frontend/dist (gitignored)

# Production: one container; FastAPI serves the API and the built frontend
docker build -t ferromap . && docker run -p 8000:8000 ferromap
```
After switching dependencies, the Vite dev server can serve stale pre-bundled deps; fix it with `rm -rf frontend/node_modules/.vite` and restart.

## Code Conventions & Common Patterns
- **Python**: snake_case, 4-space indent, double quotes, `str | None` hints. Use `pathlib.Path` from `BASE_DIR` and never absolute paths. Raise errors as `HTTPException(status_code=404|500, detail=f"...")`.
- **Backend caching**:
  - Build each cache inside `with _cache_lock:` and give getters the same shape as `get_data`.
  - Getters return `.copy()` of DataFrames.
  - Caches never invalidate, so restart after changing CSVs or constants.
- **Category filters**: use `normalize_category_filters` / `build_gene_filter` (`category` or a comma-separated `categories`).
- **New endpoint**: add a sync `@app.get`, read data through `get_data()`, call it from the frontend via `readJson(`${API_BASE}/path`)`, and add a test in `backend/tests/test_api.py`. Backend routes have **no** `/api` prefix.
- **JS/JSX**: 2-space indent, single quotes, semicolons, ES modules. Components use default exports; hooks and lib modules use named exports. Use native `fetch`. Effects follow the `let active = true` + `AbortController` + cleanup pattern.
- **Coordinate maths is mirrored**: `lib/brain.js` (`mniToVoxel`, which takes the inverse affine and uses only its first 3 rows, and `displayPointForVoxel`) mirrors `mni_to_voxel` / `display_point_for_voxel` in `main.py`. Both test suites assert the same cases: on brain_2mm, MNI (0,0,0) → [45,63,36] and (10,12,-10) → [40,69,31].
- **Labels**: show z values as "Region Z" or "region enrichment Z". Show region names via `formatRegionName` plus `(L)`/`(R)`.
- **Shared constants** live in `frontend/src/constants.js`. `GROUP_META` colors must match the backend `OVERLAY_COLORS`.
- **Styling**: plain global CSS in `src/index.css` with BEM-ish classes and CSS custom properties. Viewer classes are `.volume-viewer*`; the stage wrapper is still named `.brainbrowser-stage`.
- **Data conventions**: gene symbols are uppercase, categories lowercase, hemispheres `L`/`R`.

## Important Files
- `backend/main.py` routes: `/status`, `/summary` (incl. `atlas`, `sources`), `/genes`, `/catalog/groups`, `/gene`, `/gene/details`, `/regions`, `/region`, `/network`, `/gene-map/{name}`, `/gene-map-file/{map_id}.nii.gz`, `/mni/templates` (`file_url`), `/mni/template-file/{template}.nii`, `/mni/slice`, `/prediction`.
- `backend/requirements.txt` (pinned), `backend/requirements-dev.txt` (pytest, httpx).
- `frontend/src/App.jsx` (root state, URL sync, CSV/PNG export), `hooks/useFerroAtlas.js`, `components/NiivueViewer.jsx`, `lib/knowledge.js`, `utils/loadFerroData.js`.
- `frontend/vite.config.js`: dev port 3000, proxies `/api` → `http://localhost:8000` with the prefix stripped.
- `Dockerfile`, `.github/workflows/ci.yml`, `frontend/.nvmrc` (Node 20).

## Runtime/Tooling Preferences
- **Python** ≥3.10 (CI and Docker use 3.12). Pinned: fastapi, uvicorn[standard], pandas, numpy, nibabel, nilearn, Pillow. Nothing downloads at runtime.
- **Node** 20 with **npm** (`package-lock.json`); don't switch package managers. Vite 4, React 18, plain JS. Viewer: `@niivue/niivue`; graph: `cytoscape` from npm (the old `vendor/` checkout was removed).
- **Env vars**: `CORS_ORIGINS` (default localhost:3000 and 127.0.0.1:3000), `MAX_GENE_MAPS` (default 64), `FRONTEND_DIST`, `VITE_API_BASE` (set it empty for same-origin production builds).
- **Scripts**: `generate_results.py` and `scgpt_top3_region_simulation.py` use **synthetic** latent vectors (seed 42) and label their outputs as simulated. `atlas_mapping_engine.py` still uses the legacy centroid table; the API no longer depends on it.

## Testing & QA
- **Backend**: `cd backend && python -m pytest -q`. It covers data invariants (no (0,0,0) rows, L/R x signs, required columns), the shared coordinate cases, and these endpoints: status, gene, region (200/404), gene-map `.nii.gz` + file route, slice PNG, prediction method, and map eviction (uses a temporary folder).
- **Frontend**: `cd frontend && npm test` (vitest: `lib/brain.test.js`, `lib/knowledge.test.js`) and `npm run build`.
- **CI** (`.github/workflows/ci.yml`) runs both on push/PR.
- **UI changes**: run both servers and check http://127.0.0.1:3000 in a browser: the static slice and markers, the interactive 3D viewer toggle, the region list → gene ranking, Compare, CSV/PNG export, the network panel, and the AI panel (knowledge-base hit and atlas fallback, e.g. `PEX12`).
- There are no coverage targets. Add tests for new invariants or endpoints.
