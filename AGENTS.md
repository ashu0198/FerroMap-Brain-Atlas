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
- **The backend is one file**: `backend/main.py` (~1600 lines). Keep it that way unless asked. Its layers, from the top:
  1. **Constants and paths**, all relative to `BASE_DIR`: `ABAGEN_SOURCE_FILES`, `DK_ATLAS_PATH`/`DK_LABELS_PATH`, `MNI_TEMPLATES`, `REQUIRED_COLUMNS`, `MOLECULAR_PROGRAMS`, `REGION_PRIORS`, `CATEGORY_WEIGHTS`, `OVERLAY_COLORS`. The env settings `MAX_GENE_MAPS` and `FRONTEND_DIST` are read here; `CORS_ORIGINS` is read near the top of the file.
  2. **Lazy loaders** that store results in module-level `_xxx_cache` variables, guarded by `_cache_lock` (an RLock); gene maps use `_gene_map_lock`. The loaders are `get_data`, `get_catalog`, `get_gene_groups`, `get_dk_atlas`, `get_atlas_grid`, `get_mni_image`, `export_template_nifti`, `get_gene_map` and `build_gene_network`. `lifespan` preloads data, the catalog and the gene groups.
  3. **`@app.get` handlers**, all sync `def`. If `FRONTEND_DIST` exists, the built frontend is mounted at `/` after all routes.
- **Atlas build**: `build_atlas_from_sources()` matches each ABAGEN row's (`Region_Name`, `hemisphere`) to a DK parcel via `atlas_parcels()` and uses the parcel centroid as x/y/z. Rows that don't match are dropped; nothing is ever placed at (0,0,0).
  - Fallback: if the source CSVs are missing, it reads `data/unified_ferroptosis_atlas.csv`. That file has no hemisphere column, so rows get the mean of the left and right centroids, using `FALLBACK_REGION_ALIASES`.
  - **`z_score` is region-level enrichment** (`Mean_Zscore`) shared by every gene listed for that region. It is not per-gene expression. The UI calls it "Region Z", and the label must stay honest.
- **Gene maps**: `/gene-map/{name}` resamples the DK atlas to the template grid and fills each parcel with its z_score (the maximum when several rows hit the same parcel). It then smooths (`nilearn.image.smooth_img`) and z-scores inside the brain mask.
  - It writes `backend/.cache/gene_maps/<map_id>.nii.gz`, which is served by `/gene-map-file/{map_id}.nii.gz` (hex ids only).
  - Files beyond the newest `MAX_GENE_MAPS` (by last use) are deleted. If you add a map parameter, bump the version tag in `map_cache_id`.
- **Research layers** (`backend/data/layers/`, built by `backend/scripts/build_dk_layers.py`; provenance in `layers_manifest.json`). All are per DK region:
  - `expression`: Allen Human Brain Atlas gene expression, 82 regions × 15,633 genes, from the ENIGMA Toolbox abagen matrix. The right frontal and temporal poles have no samples. Genes not in `ahba_stable_genes_r0.2.txt` come back in `low_stability_genes`.
  - `geneset`: mean of the per-gene z-scores across regions.
  - `atrophy`: ENIGMA case-control Cohen's d for 5 diseases. score = z of −d, so higher = more atrophy. The schizophrenia toolbox files were sign-flipped to patients − controls.
  - `iron`: the 7T QSM average model, registered to MNI with a 9-dof mutual-information fit (affine stored in the manifest). Values are model units relative to background, not ppm.
  - Endpoints: `/layers`, `/layer` (region `value` + `score` = z across regions), `/layer-map` (paints the scores; no re-normalisation, so the threshold applies to the score), `/correlations` (Spearman across regions; `p_naive` has no spin test). `/mni/slice?map_id=` paints a cached map in warm colours under the markers; `cool_map_id=` adds a second map in blue (used for iron).
- **`/prediction`** is a heuristic (`method: "heuristic"`), not a trained model. `assets/scgpt/default_gene_vocab.json` is only used for coverage counts.
- **Frontend**:
  - **`App.jsx`** holds all UI state (`useState`/`useMemo`; no Context or store). It reads and writes the shareable URL query (`gene, view, orientation, template, z, slice, layer, disease, genes, iron, view3d`) with `history.replaceState`. When `layer !== 'enrichment'`, the map comes from `/layer-map` and the region lists from `/layer` (see `lib/layers.js`). `view3d` is `''` (static PNG), `volume` (NiivueViewer) or `surface` (SurfaceViewer); the two viewers are mutually exclusive.
  - **Show on DK atlas** (the Map Overlay toggles "Gene enrichment" / "Iron (QSM)") shows either map alone or both together. Iron is always the cool overlay (`coolMap` in `NiivueViewer`, `cool_map_id` on the PNG); the selected layer is the warm one. Both alone = `layer=enrichment` or `layer=iron`; both = `layer=enrichment` + `ironOverlay`. At least one stays on, and one threshold applies to both.
  - **`hooks/useFerroAtlas.js`** is the API layer. It exports `readJson`; other components fetch through it.
  - **`components/NiivueViewer.jsx`** is the interactive multiplanar + 3D viewer. It is lazy-loaded with `React.lazy`, because Niivue adds about 900 kB. It loads `template.file_url` and `geneMap.nifti_url` and syncs the crosshair with the `slicePositions` voxel indices. It uses the **radiological convention**, matching the backend PNG from `/mni/slice`. If WebGL or a load fails, it falls back to that PNG.
  - **`components/SurfaceViewer.jsx`** (lazy-loaded Niivue meshes) shows the cortex only. It draws `/surface` value layers on the fsaverage5 inflated hemispheres; the backend shifts them apart by ±5 mm. Iron is a second, blue layer.
  - **`components/GeneNetworkPanel.jsx`** imports Cytoscape (npm) lazily and renders `/network`.
  - **`components/RightSidebar.jsx`** holds:
    - the region list (click a row → `/region?…&gene=`: ranked genes plus the region `profile` with iron, atrophy per disease and the current gene's expression);
    - the "Compare with" table (two `/gene` calls);
    - Gene Context, with curated DOI links from `evidence_layer.json` and catalog evidence/PMIDs when present;
    - the "About these values" panel (from `/summary` `atlas` and `sources`).
  - **`components/AIAssistantPanel.jsx`** searches the local knowledge base only (`lib/knowledge.js`; curated JSON merged with the generated `atlas_gene_knowledge.json` in `utils/loadFerroData.js`). It renders `[text](https://…)` links, http/https only. It calls no external services and has no login.

## Key Directories
| Path | Purpose |
|---|---|
| `backend/main.py` | The entire API |
| `backend/tests/` | pytest suite (`test_api.py`, `test_layers.py`, `TestClient`); `pytest.ini` sets `pythonpath = .` |
| `backend/data/` | ABAGEN source CSVs, gene category lists, catalog `combined_ferr_D(H)_M(all)_S(H).csv`, and the legacy `unified_ferroptosis_atlas.csv` fallback |
| `backend/data/layers/` | Generated research-layer data (AHBA expression gz, stable-gene list, ENIGMA atrophy, QSM iron) and `layers_manifest.json`. Rebuild with `build_dk_layers.py --all`; the raw downloads are cached under `~/.cache/ferromap-*` and never committed |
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
env -u CI E2E_PYTHON=../backend/.venv/bin/python npm run e2e   # Playwright; reuses running :8000/:3000 servers

# Rebuild generated data (run from backend/)
python scripts/build_dk_layers.py --all          # research layers → data/layers/
python scripts/build_knowledge_base.py           # → frontend/public/data/atlas_gene_knowledge.json

# Production: one container; FastAPI serves the API and the built frontend (honours $PORT)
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
- `backend/main.py` routes: `/status`, `/summary` (incl. `atlas`, `sources`, `version`, `data_generated`), `/genes`, `/catalog/groups`, `/gene`, `/gene/details`, `/regions`, `/region` (`profile`), `/network`, `/gene-map/{name}`, `/gene-map-file/{map_id}.nii.gz`, `/layers`, `/layer`, `/layer-map`, `/correlations`, `/surface`, `/surface/mesh/{lh|rh}.gii`, `/surface/values/{lh|rh}.func.gii`, `/mni/templates` (`file_url`), `/mni/template-file/{template}.nii`, `/mni/slice` (`map_id`, `cool_map_id` optional), `/prediction`.
- `backend/requirements.txt` (pinned), `backend/requirements-dev.txt` (pytest, httpx).
- `frontend/src/App.jsx` (root state, URL sync, CSV/PNG export), `hooks/useFerroAtlas.js`, `components/NiivueViewer.jsx`, `lib/knowledge.js`, `utils/loadFerroData.js`.
- `frontend/vite.config.js`: dev port 3000, proxies `/api` → `http://localhost:8000` with the prefix stripped.
- `Dockerfile`, `render.yaml` (Render blueprint), `.github/workflows/ci.yml` (backend, frontend, e2e, docker → GHCR on `main`), `frontend/.nvmrc` (Node 20).
- `CITATION.cff` + `.zenodo.json`: release metadata. Keep `version` equal to `APP_VERSION` in `main.py` and `frontend/package.json`; a test checks `/summary` `version`.

## Runtime/Tooling Preferences
- **Python** ≥3.10 (CI and Docker use 3.12). Pinned: fastapi, uvicorn[standard], pandas, numpy, nibabel, nilearn, Pillow. Nothing downloads at runtime.
- **Node** 20 with **npm** (`package-lock.json`); don't switch package managers. Vite 4, React 18, plain JS. Viewer: `@niivue/niivue`; graph: `cytoscape` from npm (the old `vendor/` checkout was removed).
- **Env vars**: `CORS_ORIGINS` (default localhost:3000 and 127.0.0.1:3000), `MAX_GENE_MAPS` (default 64), `FRONTEND_DIST`, `VITE_API_BASE` (set it empty for same-origin production builds).
- **Scripts**: `generate_results.py` and `scgpt_top3_region_simulation.py` use **synthetic** latent vectors (seed 42) and label their outputs as simulated. `atlas_mapping_engine.py` still uses the legacy centroid table; the API no longer depends on it.

## Testing & QA
- **Backend**: `cd backend && python -m pytest -q`. It covers data invariants (no (0,0,0) rows, L/R x signs, required columns), the shared coordinate cases, and these endpoints: status, gene, region (200/404), gene-map `.nii.gz` + file route, slice PNG, prediction method and map eviction (uses a temporary folder). It also covers every layer endpoint; the iron test checks that pallidum ranks in the top 5.
- **Frontend**: `cd frontend && npm test` (vitest: `lib/brain.test.js`, `lib/knowledge.test.js`, `lib/layers.test.js`) and `npm run build`.
- **E2E**: `frontend/e2e/app.e2e.js` (Playwright, chromium) covers load, top-bar search, region click, Compare, the Show-on-DK-atlas toggles, CSV export and the AI panel. Run it as shown in Development Commands; this shell exports `CI=true`, which makes Playwright try to start its own servers.
- **CI** (`.github/workflows/ci.yml`) runs backend, frontend, e2e and the Docker build on push/PR.
- **UI changes**: run both servers and check http://127.0.0.1:3000 in a browser: the static slice and markers, the 3D volume and cortical surface viewers, the region list → gene ranking + profile, Compare, CSV/PNG export, the network panel, and the AI panel.
- There are no coverage targets. Add tests for new invariants or endpoints.
