# FerroMap Brain Atlas

FerroMap Brain Atlas is a full-stack project for exploring ferroptosis-linked gene expression, MNI152 brain anatomy, regional enrichment, and network context.

This repository is organized for direct upload to GitHub and contains:

- `frontend/`: React + Vite application
- `backend/`: FastAPI service and atlas-processing logic
- `vendor/`: local Cytoscape package required by the frontend

## Project Structure

```text
FerroMap-Brain-Atlas/
  backend/
    main.py
    requirements.txt
    data/
    assets/
      mni_templates/
      scgpt/
    scripts/
  frontend/
    src/
    public/
    index.html
    package.json
    vite.config.js
  vendor/
  .gitignore
  README.md
```

## Backend Setup

From the repository root:

```powershell
cd backend
python -m pip install -r requirements.txt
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
- `GET /mni/templates`
- `GET /mni/slice?template=brain_2mm&orientation=axial&index=31&gene=GPX4`
- `GET /prediction?name=GPX4`

## Included Local Assets

- MNI152 template files under `backend/assets/mni_templates/`
- scGPT tokenizer vocabulary under `backend/assets/scgpt/default_gene_vocab.json`
- Ferroptosis atlas CSV sources under `backend/data/`
- Frontend JSON datasets under `frontend/public/data/`

## Notes

- `frontend/node_modules/` and `frontend/dist/` are intentionally excluded from Git.
- Backend cache output is ignored through `.gitignore`.
- The frontend expects the backend on port `8000` and proxies `/api` requests through Vite.
