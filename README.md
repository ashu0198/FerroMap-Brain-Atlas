# FerroMap Brain Atlas

FerroMap Brain Atlas is a full-stack project for exploring ferroptosis-linked gene expression, MNI152 brain anatomy, regional enrichment, and network context.

This repository is organized for direct upload to GitHub and contains:

- `frontend/`: React + Vite application
- `backend/`: FastAPI service and atlas-processing logic

Requirements: Python >= 3.10 and Node 20 (see `frontend/.nvmrc`).

## Project Structure

```text
FerroMap-Brain-Atlas/
  backend/
    main.py
    requirements.txt
    data/
    assets/
      atlas/
      mni_templates/
      scgpt/
    scripts/
    tests/
  frontend/
    src/
    public/
    index.html
    package.json
    vite.config.js
  .github/workflows/ci.yml
  Dockerfile
  .gitignore
  README.md
```

## Backend Setup

From the repository root:

```powershell
cd backend
python -m pip install -r requirements.txt -r requirements-dev.txt
python -m uvicorn main:app --host 127.0.0.1 --port 8000
```

## Frontend Setup

Open a second terminal from the repository root:

```powershell
cd frontend
npm install
npm run dev -- --host 127.0.0.1 --port 3000
```

Open:

- Frontend: [http://127.0.0.1:3000](http://127.0.0.1:3000)
- Backend docs: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

## Main API Endpoints

- `GET /status`
- `GET /summary`
- `GET /genes?limit=80`
- `GET /catalog/groups`
- `GET /regions`
- `GET /gene?name=GPX4`
- `GET /gene/details?name=GPX4`
- `GET /network`
- `GET /region?name=caudalmiddlefrontal&hemisphere=L`
- `GET /mni/templates`
- `GET /mni/slice?template=brain_2mm&orientation=axial&index=31&gene=GPX4`
- `GET /prediction?name=GPX4`

## Tests

```powershell
cd backend
python -m pytest -q

cd ../frontend
npm test
```

CI (`.github/workflows/ci.yml`) runs both plus `npm run build`.

## Configuration

| Variable | Side | Default | Purpose |
|---|---|---|---|
| `CORS_ORIGINS` | backend | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed origins |
| `MAX_GENE_MAPS` | backend | `64` | Cached gene-map NIfTI files kept on disk; oldest evicted beyond this |
| `FRONTEND_DIST` | backend | unset | If set to an existing dir, FastAPI serves the built frontend at `/` |
| `VITE_API_BASE` | frontend (build time) | `/api` | API prefix; set empty when served by FastAPI |

## Docker

```sh
docker build -t ferromap .
docker run -p 8000:8000 ferromap
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000); the image serves the built frontend and the API from one origin.

## Included Local Assets

- MNI152 template files under `backend/assets/mni_templates/`
- Desikan-Killiany parcellation (`backend/assets/atlas/`) from abagen 0.1.3, BSD-3-Clause
- scGPT tokenizer vocabulary under `backend/assets/scgpt/default_gene_vocab.json`
- Ferroptosis atlas CSV sources under `backend/data/`
- Frontend JSON datasets under `frontend/public/data/`

## Notes

- `frontend/node_modules/` and `frontend/dist/` are intentionally excluded from Git.
- Backend cache output is ignored through `.gitignore`.
- The frontend expects the backend on port `8000` and proxies `/api` requests through Vite.
- The 3D viewer uses Niivue; the network panel uses Cytoscape from npm.

## Methods & limitations

- **Enrichment Z is region-level.** Each row's `z_score` is the ABAGEN region `Mean_Zscore`: the enrichment of that category's top-gene set in the region. Every gene listed for a region shares that value; it is not per-gene expression. The UI labels it "region enrichment Z". Recomputing per-gene values needs the raw AHBA microarray data, which is not bundled.
- **Parcellation.** Regions are Desikan-Killiany parcels from abagen 0.1.3 (1 mm MNI152, BSD-3-Clause). Coordinates are parcel centroids per hemisphere. Display templates are FSL MNI152 brains, so parcel and template registration are close but not identical.
- **Gene maps** paint the whole parcels where a gene is listed, then optionally smooth them for display. They are not voxel-level expression.
- **Display convention** is radiological (the subject's right hemisphere is drawn on the left) in both the slice image and the interactive viewer.
- **`/prediction` is a heuristic.** It is a hand-tuned rule (sigmoid of region Z weighted by category, region priors and program hits), not a trained model. The response states `"method": "heuristic"`.
- **scGPT outputs are simulated.** `backend/scripts/generate_results.py` and `scgpt_top3_region_simulation.py` draw "latent vectors" from `np.random` (seed 42); no scGPT model is run. Their figures and CSVs are stamped as simulated. The bundled scGPT vocabulary is used only for gene-coverage counts.
- **Knowledge base** (`frontend/public/data/`) is a small curated set (8 genes / 8 regions). Other queries fall back to atlas data.
- **Data pipeline.** `backend/data/*_top_enriched_genes_per_region.csv` are ABAGEN outputs. The abagen version and parameters used to produce them were not recorded. `backend/scripts/atlas_mapping_engine.py --input-dir ... --output ...` rebuilds the legacy unified CSV; the API now derives coordinates from the DK parcellation directly. Analysis scripts need `pip install -r backend/scripts/requirements.txt`, and outputs go to `backend/scripts/output/`. Run any script with `--help` to see its inputs. The 7T QSM and ABAGEN enrichment inputs are not in the repo.
