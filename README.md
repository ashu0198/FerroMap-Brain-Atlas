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
    e2e/
    package.json
    playwright.config.js
    vite.config.js
  .github/workflows/ci.yml
  Dockerfile
  render.yaml
  CITATION.cff
  .zenodo.json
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
- `GET /summary` (includes the app `version`)
- `GET /genes?limit=80`
- `GET /catalog/groups`
- `GET /regions`
- `GET /gene?name=GPX4`
- `GET /gene/details?name=GPX4`
- `GET /network`
- `GET /region?name=caudalmiddlefrontal&hemisphere=L&gene=GPX4` (ranked genes plus the region's iron, atrophy and gene-expression profile)
- `GET /surface?layer=enrichment&gene=GPX4` (cortical surface view: fsaverage5 mesh and per-vertex DK values)
- `GET /mni/templates`
- `GET /mni/slice?template=brain_2mm&orientation=axial&index=31&gene=GPX4`
- `GET /prediction?name=GPX4`

## Tests

```powershell
cd backend
python -m pytest -q

cd ../frontend
npm test

# End-to-end (Playwright, Chromium). Starts both servers, or reuses ones already on :8000 / :3000.
npx playwright install chromium     # once
E2E_PYTHON=../backend/.venv/bin/python npm run e2e
```

`E2E_PYTHON` is the Python that runs the backend (default `python`); specs live in `frontend/e2e/*.e2e.js`. CI (`.github/workflows/ci.yml`) runs the backend tests, the frontend tests plus `npm run build`, the end-to-end tests, and a Docker image build.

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

Open [http://127.0.0.1:8000](http://127.0.0.1:8000); the image serves the built frontend and the API from one origin. The container listens on `$PORT` (default `8000`).

## Deploy

**Prebuilt image.** Every push to `main` publishes `ghcr.io/ashu0198/ferromap-brain-atlas:latest` and `:<commit sha>` to the GitHub Container Registry. Pull requests only build the image.

```sh
docker pull ghcr.io/ashu0198/ferromap-brain-atlas:latest
docker run -p 8000:8000 ghcr.io/ashu0198/ferromap-brain-atlas:latest
```

The first published package is private. To allow anonymous pulls, the repository owner opens GitHub → Packages → `ferromap-brain-atlas` → Package settings → Change visibility → Public.

**Render (free).** [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/ashu0198/FerroMap-Brain-Atlas)

1. Sign in to [Render](https://render.com) with GitHub. Then either click the button above, or choose New → Blueprint and select this repository.
2. Render reads `render.yaml`: one free Docker web service built from the root `Dockerfile`, health check `/status`, redeploy on every push to `main`.
3. Click Apply. The first build takes several minutes. The app is then served at `https://ferromap-brain-atlas.onrender.com` (or the name Render assigns).

Free Render services sleep when idle, so the first request after a pause takes about a minute.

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

- **Enrichment Z is region-level.** Each row's `z_score` is the ABAGEN region `Mean_Zscore`: the enrichment of that category's top-gene set in the region. Every gene listed for a region shares that value; it is not per-gene expression. The UI labels it "region enrichment Z". Per-gene expression is a separate layer (see Research layers).
- **Parcellation.** Regions are Desikan-Killiany parcels from abagen 0.1.3 (1 mm MNI152, BSD-3-Clause). Coordinates are parcel centroids per hemisphere. Display templates are FSL MNI152 brains, so parcel and template registration are close but not identical.
- **Gene maps** paint the whole parcels where a gene is listed, then optionally smooth them for display. They are not voxel-level expression.
- **Display convention** is radiological (the subject's right hemisphere is drawn on the left) in both the slice image and the interactive viewer.
- **`/prediction` is a heuristic.** It is a hand-tuned rule (sigmoid of region Z weighted by category, region priors and program hits), not a trained model. The response states `"method": "heuristic"`.
- **scGPT outputs are simulated.** `backend/scripts/generate_results.py` and `scgpt_top3_region_simulation.py` draw "latent vectors" from `np.random` (seed 42); no scGPT model is run. Their figures and CSVs are stamped as simulated. The bundled scGPT vocabulary is used only for gene-coverage counts.
- **Knowledge base** (`frontend/public/data/`): curated, detailed entries for 8 genes and 8 regions, plus `atlas_gene_knowledge.json` with a generated entry for every catalog and atlas gene (396), built by `backend/scripts/build_knowledge_base.py`. Curated entries win where both exist. The catalog CSV is a symbol list only, so generated entries contain just the ferroptosis category and top atlas regions. The pathway, evidence and PubMed fields stay empty until the catalog gains those columns, and the UI shows them only when present. Literature links currently come from the curated evidence file as DOIs (13 genes).
- **Data pipeline.** `backend/data/*_top_enriched_genes_per_region.csv` are ABAGEN outputs. The abagen version and parameters used to produce them were not recorded. `backend/scripts/atlas_mapping_engine.py --input-dir ... --output ...` rebuilds the legacy unified CSV; the API now derives coordinates from the DK parcellation directly. Analysis scripts need `pip install -r backend/scripts/requirements.txt`, and outputs go to `backend/scripts/output/`. Run any script with `--help` to see its inputs. The 7T QSM and ABAGEN enrichment inputs are not in the repo.

### Research layers

Extra region-level layers on the same 82 DK parcels (68 cortical + 14 subcortical; brainstem only for iron), built into `backend/data/layers/` (sources and citations in `layers_manifest.json`). Every layer's `score` is a z-score across regions, so higher always means "more" of the quantity named below.

In the app, **Map Overlay → Show on DK atlas** has two buttons, **Gene enrichment** (warm colours) and **Iron (QSM)** (blue). Turn on either one, or both to overlay them on the same atlas view. The selected threshold applies to both maps.

- **Gene expression (AHBA).** Per-gene abagen-normalised Allen Human Brain Atlas expression (Hawrylycz et al. 2012; abagen, Markello et al. 2021), as distributed by the ENIGMA Toolbox. Values are unitless (0–1 scaled) and come from 6 adult donors. Right frontal pole and right temporal pole have no samples. Genes with differential stability r ≤ 0.2 across donors (for example GPX4) are flagged as low stability: their regional pattern is not reproducible across donors.
- **Gene-set score (AHBA).** The mean of each gene's regional expression z-score over the genes you enter. Unknown genes are listed and skipped.
- **Disease atrophy (ENIGMA).** ICV-corrected Cohen's d (patients minus controls) for cortical thickness and subcortical volume from the ENIGMA Toolbox meta-analyses (Larivière et al. 2021). Covers Parkinson's disease, epilepsy (all), schizophrenia, bipolar disorder and major depressive disorder. A negative d means thinner or smaller in patients, so the layer score is z(−d): higher means more atrophy. The toolbox schizophrenia files use the opposite sign and are flipped to match. The ENIGMA Toolbox has no Alzheimer's disease data.
- **Iron (7T QSM).** Mean magnetic susceptibility per parcel from the 7T QSM average model (Bollmann et al. 2017, doi:10.14264/uql.2017.178). Units are model units (`mean_au`), not ppm: the file has an intensity range of 0–250 and no units, so values are stored relative to its background (88.73 ≈ zero susceptibility). Sign and ranking are meaningful; the ppm scale is unknown. The model is in its own native space, not MNI. The build script aligns it to the MNI152 T1 with an approximate 9-parameter mutual-information affine (recorded in `layers_manifest.json`) before averaging per DK parcel. Its 120 mm axial field of view truncates the vertex and the inferior brain (brainstem ~60% covered). Pallidum and caudate rank highest; the putamen is near background in this model. Susceptibility is a proxy for iron, with myelin as a confound. The model averages healthy young adults (n=29, 26.6 ± 3.8 years), so it does not reflect aging or disease iron.
- **Spatial correlations** are Spearman r across DK regions between the gene (or gene-set) score and each iron and atrophy layer. The reported p-value ignores spatial autocorrelation (no spin/variogram null model), so it overstates significance. Treat r as descriptive.

Rebuild the layer files (downloads the ENIGMA CSVs; needs the AHBA matrices and QSM volume named in `--help`):

```bash
backend/.venv/bin/python backend/scripts/build_dk_layers.py --all
```

## Cite

If you use FerroMap Brain Atlas, cite the software (metadata in [`CITATION.cff`](CITATION.cff); GitHub's "Cite this repository" button reads it) and the data sources below.

> Singh A, Singh A. *FerroMap Brain Atlas* (version 1.1.0, 2026). https://github.com/ashu0198/FerroMap-Brain-Atlas

No DOI has been minted yet. To get one, the repository owner:

1. Signs in to [Zenodo](https://zenodo.org) with GitHub and opens Account → GitHub.
2. Switches on `ashu0198/FerroMap-Brain-Atlas` in the repository list (click Sync now if it is missing).
3. Creates a GitHub release with tag `v1.1.0`. Zenodo archives that release and mints a DOI, using the metadata in `.zenodo.json`.
4. Copies the DOI badge from the Zenodo record (or from Account → GitHub) to the top of this README, and adds the DOI as `doi:` in `CITATION.cff`. Each later release gets its own version DOI under one concept DOI.

Data sources:

- **Gene expression:** Hawrylycz MJ et al. (2012) An anatomically comprehensive atlas of the adult human brain transcriptome. *Nature* 489:391–399. doi:10.1038/nature11405. Processed with abagen: Markello RD et al. (2021) *eLife* 10:e72129. doi:10.7554/eLife.72129.
- **Disease atrophy and AHBA matrix:** Larivière S et al. (2021) The ENIGMA Toolbox: multiscale neural contextualization of multisite neuroimaging datasets. *Nature Methods* 18:698–700. doi:10.1038/s41592-021-01186-4. Also cite the ENIGMA working-group meta-analysis for each disease you use.
- **Iron:** Bollmann S et al. (2017) GRE and QSM average 7T model. The University of Queensland. doi:10.14264/uql.2017.178.
- **Parcellation:** Desikan RS et al. (2006) An automated labeling system for subdividing the human cerebral cortex on MRI scans into gyral based regions of interest. *NeuroImage* 31:968–980. doi:10.1016/j.neuroimage.2006.01.021.

The repository has no license file yet. Until the owner adds one, the code is not licensed for reuse.
