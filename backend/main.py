from contextlib import asynccontextmanager
from pathlib import Path
from io import BytesIO
import json
import math
import hashlib
import os
import re
import threading
from itertools import combinations

from urllib.parse import urlencode

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import pandas as pd
import numpy as np
import nibabel as nib
from nilearn.datasets import fetch_surf_fsaverage
from nilearn.image import resample_to_img, smooth_img
from PIL import Image, ImageDraw
from scipy.stats import spearmanr

@asynccontextmanager
async def lifespan(_app):
    # Warm the lazy caches so the first user request doesn't pay the CSV/atlas load.
    get_data()
    get_catalog()
    get_gene_groups()
    yield

app = FastAPI(title="FerroMap-API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in os.environ.get("CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000").split(",")
        if origin.strip()
    ],
    allow_methods=["*"],
    allow_headers=["*"],
)

APP_VERSION = "1.1.0"
BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
ASSETS_DIR = BASE_DIR / "assets"
DATA_PATH = DATA_DIR / "unified_ferroptosis_atlas.csv"
CATALOG_PATH = DATA_DIR / "combined_ferr_D(H)_M(all)_S(H).csv"
FERRO_GENE_FILES = {
    "driver": {"path": DATA_DIR / "driver_human_genes.csv", "column": "symbol"},
    "suppressor": {"path": DATA_DIR / "suppressor_human_genes.csv", "column": "symbol"},
    "marker": {"path": DATA_DIR / "marker_ferroptosis_matched_AHBA.csv", "column": "gene"},
}
ABAGEN_SOURCE_FILES = {
    "combined": {
        "path": DATA_DIR / "combined_top_enriched_genes_per_region.csv",
        "gene_column": "Top_Drivers_Genes",
    },
    "driver": {
        "path": DATA_DIR / "driver_top_enriched_genes_per_region.csv",
        "gene_column": "Top_Drivers_Genes",
    },
    "marker": {
        "path": DATA_DIR / "Marker_top_enriched_genes_per_region.csv",
        "gene_column": "Top_Marker_Genes",
    },
    "suppressor": {
        "path": DATA_DIR / "suppressor_top_enriched_genes_per_region.csv",
        "gene_column": "Top_Suppressor_Genes",
    },
}
SCGPT_REPO_PATH = ASSETS_DIR / "scgpt"
SCGPT_VOCAB_PATH = SCGPT_REPO_PATH / "default_gene_vocab.json"
MNI_TEMPLATE_DIR = ASSETS_DIR / "mni_templates"
CACHE_DIR = BASE_DIR / ".cache"
GENE_MAP_DIR = CACHE_DIR / "gene_maps"
TEMPLATE_EXPORT_DIR = CACHE_DIR / "brainbrowser_templates"
ATLAS_DIR = ASSETS_DIR / "atlas"
DK_ATLAS_PATH = ATLAS_DIR / "atlas-desikankilliany.nii.gz"
DK_LABELS_PATH = ATLAS_DIR / "atlas-desikankilliany.csv"
DK_SURFACE_LABEL_PATHS = {hemi: ATLAS_DIR / f"atlas-desikankilliany-{hemi}.label.gii.gz" for hemi in ("lh", "rh")}
SURFACE_HEMIS = {"lh": "left", "rh": "right"}
SURFACE_GAP_MM = 5.0
DK_ATLAS_SOURCE = "Desikan-Killiany (abagen)"
MAX_GENE_MAPS = int(os.environ.get("MAX_GENE_MAPS", "64"))
FRONTEND_DIST = os.environ.get("FRONTEND_DIST")
LAYER_DIR = DATA_DIR / "layers"
AHBA_PATH = LAYER_DIR / "ahba_expression_dk.csv.gz"
AHBA_STABLE_PATH = LAYER_DIR / "ahba_stable_genes_r0.2.txt"
ENIGMA_PATH = LAYER_DIR / "enigma_atrophy_dk.csv"
QSM_PATH = LAYER_DIR / "qsm_susceptibility_dk.csv"
LAYERS_MANIFEST_PATH = LAYER_DIR / "layers_manifest.json"
MAX_GENESET_GENES = 500
LAYERS = [
    {"id": "enrichment", "label": "Set enrichment (Region Z)"},
    {"id": "expression", "label": "Gene expression (AHBA)"},
    {"id": "geneset", "label": "Gene-set score (AHBA)"},
    {"id": "iron", "label": "Iron (7T QSM)"},
    {"id": "atrophy", "label": "Disease atrophy (ENIGMA)"},
]
LAYER_LABELS = {item["id"]: item["label"] for item in LAYERS}
REGION_LAYER_PATTERN = "^(expression|geneset|iron|atrophy)$"
SURFACE_LAYER_PATTERN = "^(enrichment|expression|geneset|iron|atrophy)$"

MNI_TEMPLATES = {
    "t1_2mm": {
        "label": "MNI152 T1 2mm",
        "path": MNI_TEMPLATE_DIR / "MNI152_T1_2mm.nii.gz",
        "kind": "intensity",
    },
    "brain_2mm": {
        "label": "MNI152 brain 2mm",
        "path": MNI_TEMPLATE_DIR / "MNI152_T1_2mm_Brain.nii.gz",
        "kind": "intensity",
    },
    "mask_2mm": {
        "label": "MNI152 brain mask 2mm",
        "path": MNI_TEMPLATE_DIR / "MNI152_T1_2mm_Brain_Mask.nii.gz",
        "kind": "mask",
    },
    "seg_2mm": {
        "label": "MNI152 FAST segmentation 2mm",
        "path": MNI_TEMPLATE_DIR / "MNI152_T1_2mm_Brain_FAST_seg.nii.gz",
        "kind": "segmentation",
    },
    "brain_1mm": {
        "label": "MNI152 brain 1mm",
        "path": MNI_TEMPLATE_DIR / "MNI152_T1_1mm_Brain.nii.gz",
        "kind": "intensity",
    },
}

REQUIRED_COLUMNS = {
    "gene",
    "category",
    "z_score",
    "atlas_region",
    "x",
    "y",
    "z",
    "atlas_source",
}

_data_cache = None
_catalog_cache = None
_group_cache = None
_vocab_cache = None
_dk_atlas_cache = None
_atlas_grid_cache = {}
_mni_cache = {}
_template_file_cache = {}
_gene_map_cache = {}
_network_cache = None
_layer_cache = {}
_surface_cache = {}
# Re-entrant: getters call each other while building (get_data -> get_catalog -> get_gene_groups).
_cache_lock = threading.RLock()
# Separate so a slow gene-map build doesn't block cached data reads.
_gene_map_lock = threading.Lock()

# The legacy unified_ferroptosis_atlas.csv used these names for two Desikan-Killiany parcels.
FALLBACK_REGION_ALIASES = {
    "nucleus accumbens": "accumbensarea",
    "thalamus": "thalamusproper",
}

MOLECULAR_PROGRAMS = {
    "lipid_peroxidation": {
        "label": "Lipid peroxidation",
        "genes": {
            "ACSL4", "ALOX5", "ALOX12", "ALOX15", "ALOX15B", "LPCAT3", "PEBP1",
            "GPX4", "GCLC", "GCLM", "SLC7A11", "HMOX1",
        },
    },
    "iron_handling": {
        "label": "Iron handling",
        "genes": {
            "FTH1", "FTL", "TFRC", "SLC40A1", "SLC11A2", "IREB2", "HMOX1",
            "NCOA4", "CP", "HEPH",
        },
    },
    "mitochondrial_stress": {
        "label": "Mitochondrial stress",
        "genes": {
            "CISD1", "CISD2", "CISD3", "NFS1", "ISCU", "ACO1", "CS", "PDK4",
            "DECR1", "MIOX",
        },
    },
    "antioxidant_defense": {
        "label": "Antioxidant defense",
        "genes": {
            "GPX4", "GCLC", "GCLM", "NFE2L2", "KEAP1", "PRDX1", "PRDX6",
            "TXNRD1", "SOD1", "SOD2", "FSP1", "AIFM2",
        },
    },
    "inflammatory_stress": {
        "label": "Inflammatory stress",
        "genes": {
            "SOCS1", "TGFBR1", "CD44", "AKT1S1", "STAT3", "TNF", "IL6",
            "NFKB1", "PARP9", "PARP12",
        },
    },
    "protein_rna_stress": {
        "label": "Protein/RNA stress",
        "genes": {
            "ELAVL1", "ZFP36", "RB1", "MDM4", "BRD7", "ZEB1", "PARP9",
            "PARP12", "SIAH2",
        },
    },
}

REGION_PRIORS = {
    "accumbensarea": 0.16,
    "pallidum": 0.14,
    "putamen": 0.13,
    "caudate": 0.12,
    "thalamusproper": 0.08,
    "hippocampus": 0.09,
    "amygdala": 0.05,
}

CATEGORY_WEIGHTS = {
    "driver": 0.16,
    "combined": 0.11,
    "marker": 0.08,
    "suppressor": -0.05,
}

ORIENTATION_AXES = {
    "sagittal": {"axis": 0, "label": "X", "plane": "YZ"},
    "coronal": {"axis": 1, "label": "Y", "plane": "XZ"},
    "axial": {"axis": 2, "label": "Z", "plane": "XY"},
}

OVERLAY_COLORS = {
    "driver": "#ff6b4a",
    "suppressor": "#31d0aa",
    "marker": "#ffd166",
    "combined": "#6aa7ff",
}

def clean_text(value):
    if pd.isna(value):
        return ""
    text = str(value).strip()
    return "" if text.upper() in {"_NA_", "NA", "NAN", "NONE"} else text

def split_genes(value):
    if pd.isna(value):
        return []
    return [gene.strip().upper() for gene in str(value).replace(",", ";").split(";") if gene.strip()]

def ensure_cache_dirs():
    GENE_MAP_DIR.mkdir(parents=True, exist_ok=True)
    TEMPLATE_EXPORT_DIR.mkdir(parents=True, exist_ok=True)

def normalize_category_filters(category: str | None = None, categories: str | None = None):
    if category:
        clean = category.lower().strip()
        return [clean] if clean else []
    if not categories:
        return []
    return sorted({
        value.strip().lower()
        for value in str(categories).split(",")
        if value.strip()
    })

def build_gene_filter(name: str, category: str | None = None, categories: str | None = None):
    df = get_data()
    filtered = df[df["gene"] == name.upper().strip()]
    allowed = normalize_category_filters(category, categories)
    if allowed:
        filtered = filtered[filtered["category"].isin(allowed)]
    return filtered.sort_values(["z_score", "atlas_region"], ascending=[False, True]).copy()

def category_key(category: str | None = None, categories: str | None = None):
    allowed = normalize_category_filters(category, categories)
    return "-".join(allowed) if allowed else "all"

def smoothing_key(smoothing_fwhm: float):
    value = max(0.0, float(smoothing_fwhm))
    return f"{value:.2f}".replace(".", "p")

def map_cache_id(gene: str, template: str, category: str | None = None, categories: str | None = None, smoothing_fwhm: float = 6.0):
    # v3: parcel-painted, gzip-compressed maps; older v2 seed maps must not be reused.
    raw = f"v3|{gene.upper().strip()}|{template}|{category_key(category, categories)}|{smoothing_key(smoothing_fwhm)}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]

def get_gene_groups():
    global _group_cache

    with _cache_lock:
        if _group_cache is None:
            groups = {}
            for category, config in FERRO_GENE_FILES.items():
                path = config["path"]
                if not path.exists():
                    groups[category] = set()
                    continue

                df = pd.read_csv(path)
                column = config["column"]
                if column not in df.columns and len(df.columns):
                    column = df.columns[0]
                groups[category] = {
                    str(value).upper().strip()
                    for value in df[column].fillna("").tolist()
                    if str(value).strip()
                }
            _group_cache = groups

        return {key: set(value) for key, value in _group_cache.items()}

def get_catalog():
    global _catalog_cache

    with _cache_lock:
        if _catalog_cache is not None:
            return _catalog_cache.copy()

        rows = []
        for category, genes in get_gene_groups().items():
            for gene in sorted(genes):
                rows.append({"symbol": gene, "Ferr_Category": category})

        if CATALOG_PATH.exists():
            combined = pd.read_csv(CATALOG_PATH)
            symbol_column = "symbol" if "symbol" in combined.columns else combined.columns[0]
            for gene in {
                str(value).upper().strip()
                for value in combined[symbol_column].fillna("").tolist()
                if str(value).strip()
            }:
                rows.append({"symbol": gene, "Ferr_Category": "combined"})

        catalog = pd.DataFrame(rows)
        if catalog.empty:
            _catalog_cache = catalog
            return catalog.copy()

        catalog["symbol"] = catalog["symbol"].fillna("").astype(str).str.upper().str.strip()
        catalog["Ferr_Category"] = catalog["Ferr_Category"].fillna("").astype(str).str.lower().str.strip()
        for column in ["pathway", "evidence", "confidence", "pmid", "remark", "rcd", "datasource", "uniformgenetype"]:
            if column not in catalog.columns:
                catalog[column] = ""
            catalog[column] = catalog[column].map(clean_text)
        _catalog_cache = catalog
        return catalog.copy()

def catalog_lookup(symbol):
    catalog = get_catalog()
    if catalog.empty:
        return {
            "ferr_categories": [],
            "pathways": [],
            "evidence": "",
            "confidence": "",
            "pmids": [],
            "remarks": [],
            "catalog_match": False,
        }

    rows = catalog[catalog["symbol"] == symbol.upper().strip()]
    if rows.empty:
        return {
            "ferr_categories": [],
            "pathways": [],
            "evidence": "",
            "confidence": "",
            "pmids": [],
            "remarks": [],
            "catalog_match": False,
        }

    def unique_values(column):
        if column not in rows:
            return []
        return sorted({clean_text(value) for value in rows[column].tolist() if clean_text(value)})

    evidence = " ".join(unique_values("evidence")[:2])
    return {
        "ferr_categories": unique_values("Ferr_Category"),
        "pathways": unique_values("pathway"),
        "evidence": evidence[:700],
        "confidence": ", ".join(unique_values("confidence")),
        "pmids": unique_values("pmid")[:6],
        "remarks": unique_values("remark")[:3],
        "catalog_match": True,
    }

def get_dk_atlas():
    global _dk_atlas_cache

    with _cache_lock:
        if _dk_atlas_cache is not None:
            return _dk_atlas_cache
        if not DK_ATLAS_PATH.exists() or not DK_LABELS_PATH.exists():
            raise HTTPException(status_code=500, detail=f"Desikan-Killiany atlas files not found in {ATLAS_DIR}")

        image = nib.load(str(DK_ATLAS_PATH))
        labels = np.asarray(image.dataobj).astype(np.int32)
        table = pd.read_csv(DK_LABELS_PATH)
        table["label"] = table["label"].astype(str).str.lower().str.strip()
        table["hemisphere"] = table["hemisphere"].astype(str).str.upper().str.strip()

        # Parcel centroid = mean voxel index of each label, mapped to MNI mm through the atlas affine.
        voxels = np.nonzero(labels)
        ids = labels[voxels]
        counts = np.bincount(ids, minlength=int(table["id"].max()) + 1)
        sums = np.stack([np.bincount(ids, weights=axis, minlength=counts.size) for axis in voxels], axis=1)
        centroids = nib.affines.apply_affine(image.affine, sums / np.maximum(counts, 1)[:, None])
        table[["x", "y", "z"]] = np.round(centroids[table["id"].to_numpy()], 2)

        _dk_atlas_cache = {"image": nib.Nifti1Image(labels, image.affine), "table": table}
        return _dk_atlas_cache

def atlas_parcels(label, hemisphere=""):
    """DK atlas rows for a label; an empty hemisphere matches every hemisphere."""
    table = get_dk_atlas()["table"]
    rows = table[table["label"] == str(label).lower().strip()]
    hemisphere = str(hemisphere or "").upper().strip()
    if hemisphere:
        rows = rows[rows["hemisphere"] == hemisphere]
    return rows

def get_atlas_grid(template: str):
    """DK labels resampled (nearest) onto a template's voxel grid."""
    with _cache_lock:
        if template not in _atlas_grid_cache:
            resampled = resample_to_img(get_dk_atlas()["image"], get_mni_image(template)["image"], interpolation="nearest")
            _atlas_grid_cache[template] = np.rint(resampled.get_fdata()).astype(np.int32)
        return _atlas_grid_cache[template]

def build_atlas_from_sources():
    rows = []
    for category, config in ABAGEN_SOURCE_FILES.items():
        path = config["path"]
        if not path.exists():
            continue

        df = pd.read_csv(path)
        gene_col = config["gene_column"]
        if gene_col not in df.columns:
            possible = [column for column in df.columns if column.startswith("Top_") and column.endswith("_Genes")]
            if not possible:
                continue
            gene_col = possible[0]

        for _, row in df.iterrows():
            region_name = str(row.get("Region_Name", "")).lower().strip()
            hemisphere = clean_text(row.get("hemisphere", "")).upper()
            parcels = atlas_parcels(region_name, hemisphere)
            if parcels.empty:
                # Never invent coordinates for a region the atlas doesn't know.
                continue
            coords = parcels[["x", "y", "z"]].mean()
            genes = split_genes(row.get(gene_col, ""))
            # Mean_Zscore is the region's enrichment for this category's top-gene set, shared by every gene listed.
            z_score = float(pd.to_numeric(row.get("Mean_Zscore", 0), errors="coerce") or 0)
            for rank, gene in enumerate(genes, start=1):
                meta = catalog_lookup(gene)
                rows.append({
                    "gene": gene,
                    "category": category,
                    "ferr_categories": "; ".join(meta["ferr_categories"]),
                    "pathways": "; ".join(meta["pathways"]),
                    "primary_pathway": meta["pathways"][0] if meta["pathways"] else "Unannotated",
                    "evidence": meta["evidence"],
                    "confidence": meta["confidence"],
                    "pmids": "; ".join(meta["pmids"]),
                    "remarks": "; ".join(meta["remarks"]),
                    "catalog_match": meta["catalog_match"],
                    "z_score": z_score,
                    "gene_rank": rank,
                    "atlas_region": region_name,
                    "raw_region": row.get("Region_Name", region_name),
                    "hemisphere": hemisphere,
                    "structure": clean_text(row.get("structure", "")),
                    "x": float(coords["x"]),
                    "y": float(coords["y"]),
                    "z": float(coords["z"]),
                    "atlas_source": DK_ATLAS_SOURCE,
                    "source_file": str(path),
                })

    return pd.DataFrame(rows)

def load_fallback_atlas():
    df = pd.read_csv(DATA_PATH)
    df["atlas_region"] = df["atlas_region"].astype(str).str.lower().str.strip().replace(FALLBACK_REGION_ALIASES)
    # The legacy file has no hemisphere, so use the mean of the label's parcel centroids; drop unknown labels.
    centroids = get_dk_atlas()["table"].groupby("label")[["x", "y", "z"]].mean().round(2)
    df = df[df["atlas_region"].isin(centroids.index)].copy()
    df[["x", "y", "z"]] = centroids.loc[df["atlas_region"]].to_numpy()
    df["atlas_source"] = DK_ATLAS_SOURCE
    df["hemisphere"] = ""
    return df

def get_data():
    global _data_cache

    with _cache_lock:
        if _data_cache is not None:
            return _data_cache.copy()

        df = build_atlas_from_sources()
        if df.empty:
            if not DATA_PATH.exists():
                raise HTTPException(status_code=500, detail=f"Atlas file not found and ABAGEN source files unavailable: {DATA_PATH}")
            df = load_fallback_atlas()

        missing = REQUIRED_COLUMNS.difference(df.columns)
        if missing:
            raise HTTPException(status_code=500, detail=f"Atlas file is missing columns: {sorted(missing)}")

        df["gene"] = df["gene"].fillna("").astype(str).str.upper().str.strip()
        df["category"] = df["category"].fillna("").astype(str).str.lower().str.strip()
        df["atlas_region"] = df["atlas_region"].fillna("Unknown").astype(str)
        df["atlas_source"] = df["atlas_source"].fillna("Unknown").astype(str)
        for column in ["pathways", "primary_pathway", "evidence", "confidence", "pmids", "remarks", "ferr_categories", "hemisphere", "structure"]:
            if column not in df.columns:
                df[column] = ""
            df[column] = df[column].fillna("").astype(str)
        if "catalog_match" not in df.columns:
            df["catalog_match"] = False
        if "gene_rank" not in df.columns:
            df["gene_rank"] = 0
        df["gene_rank"] = pd.to_numeric(df["gene_rank"], errors="coerce").fillna(0).astype(int)

        for column in ["z_score", "x", "y", "z"]:
            df[column] = pd.to_numeric(df[column], errors="coerce").fillna(0)

        _data_cache = df
        return df.copy()

def get_scgpt_vocab():
    global _vocab_cache

    with _cache_lock:
        if _vocab_cache is not None:
            return _vocab_cache

        if not SCGPT_VOCAB_PATH.exists():
            _vocab_cache = set()
            return _vocab_cache

        with open(SCGPT_VOCAB_PATH, "r", encoding="utf-8") as handle:
            raw_vocab = json.load(handle)

        _vocab_cache = {str(gene).upper() for gene in raw_vocab.keys()}
        return _vocab_cache

def get_mni_image(template: str):
    if template not in MNI_TEMPLATES:
        raise HTTPException(status_code=404, detail=f"Unknown MNI template: {template}")

    config = MNI_TEMPLATES[template]
    path = config["path"]
    if not path.exists():
        raise HTTPException(status_code=500, detail=f"MNI template file not found: {path}")

    with _cache_lock:
        if template not in _mni_cache:
            image = nib.load(str(path))
            data = np.asanyarray(image.dataobj)
            _mni_cache[template] = {
                "image": image,
                "data": data,
                "affine": image.affine,
                "inverse_affine": np.linalg.inv(image.affine),
            }

        return _mni_cache[template]

def export_template_nifti(template: str):
    global _template_file_cache

    ensure_cache_dirs()
    with _cache_lock:
        if template in _template_file_cache and Path(_template_file_cache[template]).exists():
            return Path(_template_file_cache[template])

        meta = get_mni_image(template)
        export_path = TEMPLATE_EXPORT_DIR / f"{template}.nii"
        if not export_path.exists():
            image = nib.Nifti1Image(np.asarray(meta["data"]), meta["affine"])
            nib.save(image, str(export_path))

        _template_file_cache[template] = str(export_path)
        return export_path

def evict_gene_maps():
    """Keep only the MAX_GENE_MAPS most recently used map files on disk."""
    files = sorted(
        (path for path in GENE_MAP_DIR.iterdir() if path.is_file()),
        key=lambda path: path.stat().st_mtime,
        reverse=True,
    )
    for path in files[MAX_GENE_MAPS:]:
        path.unlink(missing_ok=True)
        _gene_map_cache.pop(path.name.split(".")[0], None)

def zscore_masked_data(data, mask):
    normalized = np.zeros_like(data, dtype=np.float32)
    masked = np.asarray(data[mask], dtype=np.float32)
    if masked.size == 0:
        return normalized

    mean = float(masked.mean())
    std = float(masked.std())
    if std <= 1e-6:
        normalized[mask] = masked
    else:
        normalized[mask] = (masked - mean) / std
    return normalized

def build_parcel_map(map_id: str, template: str, parcel_scores, smoothing_fwhm: float, extra: dict, zscore_support: bool):
    """Paint one value per DK parcel id onto the template grid, smooth, save as map_id and cache its metadata."""
    export_path = GENE_MAP_DIR / f"{map_id}.nii.gz"
    meta = get_mni_image(template)

    with _gene_map_lock:
        ensure_cache_dirs()
        if map_id in _gene_map_cache and export_path.exists():
            export_path.touch()  # mtime marks recent use for eviction
            cached = dict(_gene_map_cache[map_id])
            cached["cached"] = True
            return cached

        painted = parcel_scores[get_atlas_grid(template)]
        if float(smoothing_fwhm) > 0:
            smoothed = smooth_img(nib.Nifti1Image(painted, meta["affine"]), float(smoothing_fwhm))
            map_data = np.asarray(smoothed.get_fdata(), dtype=np.float32)
        else:
            map_data = painted

        brain_mask = np.asarray(meta["data"]) > 0
        if zscore_support:
            support_mask = brain_mask & (map_data > 0)
            map_data = zscore_masked_data(map_data, support_mask)
        else:
            support_mask = brain_mask & (painted != 0)
        nib.save(nib.Nifti1Image(map_data, meta["affine"]), str(export_path))

        metadata = {
            "map_id": map_id,
            **extra,
            "template": template,
            "voxel_seed_count": int(np.count_nonzero(painted)),
            "smoothing_fwhm": float(smoothing_fwhm),
            "value_range": {
                "min": float(map_data[support_mask].min()) if np.any(support_mask) else 0.0,
                "max": float(map_data[support_mask].max()) if np.any(support_mask) else 0.0,
            },
            "nifti_path": str(export_path),
            "nifti_url": f"/gene-map-file/{map_id}.nii.gz",
            "template_url": f"/mni/template-file/{template}.nii",
            "cached": False,
        }
        _gene_map_cache[map_id] = metadata
        evict_gene_maps()
        return metadata

def gene_parcel_scores(gene: str, category: str | None = None, categories: str | None = None):
    """The gene's atlas rows and, per DK parcel id, its highest region enrichment Z (404 when it has no rows)."""
    filtered = build_gene_filter(gene, category=category, categories=categories)
    if filtered.empty:
        raise HTTPException(status_code=404, detail=f"No atlas rows found for gene {gene}.")

    # One value per parcel; a parcel listed by several categories keeps its highest region enrichment Z.
    parcel_scores = np.zeros(int(get_dk_atlas()["table"]["id"].max()) + 1, dtype=np.float32)
    for row in filtered.to_dict(orient="records"):
        for parcel_id in atlas_parcels(row["atlas_region"], row["hemisphere"])["id"]:
            parcel_scores[parcel_id] = max(parcel_scores[parcel_id], float(row["z_score"]))
    return filtered, parcel_scores

def layer_parcel_scores(scores: pd.Series):
    """Per DK parcel id: the layer score (0 where missing) and whether the parcel has one."""
    table = get_dk_atlas()["table"]
    parcel_ids = table.set_index(["label", "hemisphere"])["id"].reindex(scores.index)
    known = parcel_ids.notna().to_numpy()
    ids = parcel_ids[known].astype(int).to_numpy()
    parcel_scores = np.zeros(int(table["id"].max()) + 1, dtype=np.float32)
    parcel_scores[ids] = scores.to_numpy()[known]
    has_value = np.zeros(parcel_scores.size, dtype=bool)
    has_value[ids] = True
    return parcel_scores, has_value

def get_gene_map(name: str, template: str = "brain_2mm", category: str | None = None, categories: str | None = None, smoothing_fwhm: float = 6.0):
    gene = name.upper().strip()
    filtered, parcel_scores = gene_parcel_scores(gene, category=category, categories=categories)
    if not np.any(parcel_scores > 0):
        raise HTTPException(status_code=404, detail=f"No atlas parcels with positive enrichment found for gene {gene}.")

    extra = {
        "gene": gene,
        "categories": normalize_category_filters(category, categories) or sorted(filtered["category"].dropna().unique().tolist()),
        "row_count": int(len(filtered)),
    }
    map_id = map_cache_id(gene, template, category=category, categories=categories, smoothing_fwhm=smoothing_fwhm)
    return build_parcel_map(map_id, template, parcel_scores, smoothing_fwhm, extra, zscore_support=True)

def get_layer_file(name: str):
    """Research-layer tables from data/layers/, read once; shared objects, so callers must not mutate them."""
    path = {"ahba": AHBA_PATH, "stable": AHBA_STABLE_PATH, "enigma": ENIGMA_PATH, "qsm": QSM_PATH, "manifest": LAYERS_MANIFEST_PATH}[name]
    with _cache_lock:
        if name in _layer_cache:
            return _layer_cache[name]
        if not path.exists():
            raise HTTPException(status_code=500, detail=f"Layer data file not found: {path.name}")
        if name == "ahba":
            value = pd.read_csv(path, index_col=["label", "hemisphere"])
        elif name == "stable":
            value = frozenset(line.strip().upper() for line in path.read_text().splitlines() if line.strip())
        elif name == "manifest":
            value = json.loads(path.read_text())
        elif name == "qsm":
            value = pd.read_csv(path, index_col=["label", "hemisphere"])
        else:
            value = pd.read_csv(path)
        _layer_cache[name] = value
        return value

def zscore_series(values: pd.Series):
    values = values.dropna()
    std = float(values.std(ddof=0))
    return (values - values.mean()) / std if std > 0 else values * 0.0

def parse_gene_list(text: str | None):
    genes = list(dict.fromkeys(gene for gene in re.split(r"[\s,;]+", str(text or "").upper()) if gene))
    if len(genes) > MAX_GENESET_GENES:
        raise HTTPException(status_code=400, detail=f"Gene sets are limited to {MAX_GENESET_GENES} genes ({len(genes)} given).")
    return genes

def compute_layer(layer: str, gene: str | None = None, genes: str | None = None, disease: str | None = None):
    """Per-region (label, hemisphere) raw values and cross-region z scores for one research layer."""
    info = {"layer": layer, "title": LAYER_LABELS[layer], "used_genes": [], "missing_genes": [], "low_stability_genes": []}
    if layer in {"expression", "geneset"}:
        ahba = get_layer_file("ahba")
        stable = get_layer_file("stable")
        if layer == "expression":
            symbol = str(gene or "").upper().strip()
            if not symbol:
                raise HTTPException(status_code=400, detail="The expression layer needs a gene.")
            if symbol not in ahba.columns:
                raise HTTPException(status_code=404, detail=f"No AHBA expression data for gene {symbol}.")
            used = [symbol]
            values = ahba[symbol]
            info.update(
                title=f"{symbol} expression (AHBA)",
                unit="normalised expression (0-1)",
                description="Allen Human Brain Atlas microarray expression summarised per Desikan-Killiany region with abagen. Score = z across regions.",
            )
        else:
            requested = parse_gene_list(genes)
            used = [symbol for symbol in requested if symbol in ahba.columns]
            info["missing_genes"] = [symbol for symbol in requested if symbol not in ahba.columns]
            if not used:
                raise HTTPException(status_code=400, detail="None of the given genes have AHBA expression data.")
            subset = ahba[used]
            values = ((subset - subset.mean()) / subset.std(ddof=0)).mean(axis=1)
            info.update(
                title=f"Gene-set score ({len(used)} genes, AHBA)",
                unit="mean gene z",
                description="Mean of each gene's AHBA expression z-scored across Desikan-Killiany regions. Score = z of that mean across regions.",
            )
        info["used_genes"] = used
        info["low_stability_genes"] = [symbol for symbol in used if symbol not in stable]
        return info, values, zscore_series(values)

    if layer == "iron":
        values = get_layer_file("qsm")["mean_au"]
        info.update(
            unit="a.u. (relative to background)",
            description="Regional mean magnetic susceptibility from the 7T QSM average model (Bollmann et al. 2017), in model units relative to background (0 = background); the ppm scale is unknown, so only the regional ranking is meaningful. Higher susceptibility mostly reflects more iron, though myelin and calcium also contribute. Score = z across regions.",
        )
        return info, values, zscore_series(values)

    diseases = {item["id"]: item["label"] for item in get_layer_file("manifest")["diseases"]}
    if disease not in diseases:
        raise HTTPException(status_code=404, detail=f"Unknown disease: {disease}. Known: {', '.join(diseases)}.")
    enigma = get_layer_file("enigma")
    values = enigma[enigma["disease"] == disease].set_index(["label", "hemisphere"])["d"]
    info.update(
        title=f"{diseases[disease]} atrophy (ENIGMA)",
        unit="Cohen's d",
        description="ENIGMA case-control Cohen's d (ICV-corrected) for cortical thickness and subcortical volume; negative d = smaller in patients. Score = z of -d, so higher = more atrophy.",
    )
    return info, values, zscore_series(-values)

def get_surface(hemi: str):
    """fsaverage5 inflated mesh (GIfTI bytes) and per-vertex DK parcel ids for one hemisphere."""
    if hemi not in SURFACE_HEMIS:
        raise HTTPException(status_code=404, detail=f"Unknown hemisphere: {hemi}. Use lh or rh.")
    with _cache_lock:
        if hemi not in _surface_cache:
            mesh = nib.load(fetch_surf_fsaverage("fsaverage5")[f"infl_{SURFACE_HEMIS[hemi]}"])
            points = mesh.get_arrays_from_intent("NIFTI_INTENT_POINTSET")[0]
            coords = np.array(points.data, dtype=np.float32)
            # Both inflated hemispheres are centred on x=0; shift them apart so they sit side by side.
            coords[:, 0] -= coords[:, 0].max() + SURFACE_GAP_MM if hemi == "lh" else coords[:, 0].min() - SURFACE_GAP_MM
            points.data = coords
            labels = np.asarray(nib.load(str(DK_SURFACE_LABEL_PATHS[hemi])).darrays[0].data, dtype=np.int32)
            _surface_cache[hemi] = {"mesh": mesh.to_bytes(), "labels": labels}
        return _surface_cache[hemi]

def surface_parcel_scores(layer: str, gene: str | None, genes: str | None, disease: str | None, categories: str | None):
    """Title, per-parcel-id scores and has-value mask for a surface layer."""
    if layer == "enrichment":
        symbol = str(gene or "").upper().strip()
        if not symbol:
            raise HTTPException(status_code=400, detail="The enrichment layer needs a gene.")
        _rows, scores = gene_parcel_scores(symbol, categories=categories)
        return f"{symbol} ferroptosis enrichment (region Z)", scores, scores > 0
    info, _values, layer_scores = compute_layer(layer, gene=gene, genes=genes, disease=disease)
    return (info["title"], *layer_parcel_scores(layer_scores))

def layer_map_id(info: dict, disease: str | None, template: str, smoothing_fwhm: float):
    key = ",".join(sorted(info["used_genes"])) or (disease if info["layer"] == "atrophy" else "")
    raw = f"layer-v1|{info['layer']}|{key}|{template}|{smoothing_key(smoothing_fwhm)}"
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]

def voxel_to_mni(meta, voxel):
    return nib.affines.apply_affine(meta["affine"], np.asarray(voxel, dtype=float))

def mni_to_voxel(meta, xyz):
    voxel = nib.affines.apply_affine(meta["inverse_affine"], np.asarray(xyz, dtype=float))
    return np.round(voxel).astype(int)

def slice_to_display(data, orientation, index):
    if orientation == "axial":
        raw = data[:, :, index]
    elif orientation == "coronal":
        raw = data[:, index, :]
    elif orientation == "sagittal":
        raw = data[index, :, :]
    else:
        raise HTTPException(status_code=404, detail=f"Unknown orientation: {orientation}")
    return raw, np.rot90(raw)

def display_point_for_voxel(voxel, data_shape, orientation):
    vx, vy, vz = [int(v) for v in voxel]
    if orientation == "axial":
        return vx, data_shape[1] - 1 - vy
    if orientation == "coronal":
        return vx, data_shape[2] - 1 - vz
    return vy, data_shape[2] - 1 - vz

def normalize_slice(display, kind):
    if kind == "segmentation":
        colors = np.zeros((*display.shape, 3), dtype=np.uint8)
        labels = np.rint(display).astype(int)
        colors[labels == 1] = (57, 129, 196)
        colors[labels == 2] = (185, 211, 238)
        colors[labels == 3] = (245, 213, 117)
        return colors

    if kind == "mask":
        mask = (display > 0).astype(np.uint8) * 210
        return np.dstack([mask, mask, mask])

    finite = display[np.isfinite(display)]
    if finite.size == 0:
        scaled = np.zeros(display.shape, dtype=np.uint8)
    else:
        low, high = np.percentile(finite, [1, 99.6])
        if high <= low:
            high = low + 1
        scaled = np.clip((display - low) / (high - low), 0, 1)
        scaled = (scaled * 255).astype(np.uint8)
    return np.dstack([scaled, scaled, scaled])

def hex_to_rgb(value):
    value = value.lstrip("#")
    return tuple(int(value[i : i + 2], 16) for i in (0, 2, 4))

def clamp(value: float, low: float = 0.0, high: float = 1.0):
    return max(low, min(high, value))

def sigmoid(value: float):
    return 1 / (1 + math.exp(-value))

def gene_program_hits(genes):
    upper_genes = {str(gene).upper() for gene in genes if str(gene).strip()}
    hits = []
    for key, program in MOLECULAR_PROGRAMS.items():
        matched = sorted(upper_genes.intersection(program["genes"]))
        if matched:
            hits.append({"key": key, "label": program["label"], "genes": matched})
    return hits

def risk_label(score: float):
    if score >= 0.72:
        return "high"
    if score >= 0.48:
        return "moderate"
    return "low"

def z_enrichment_label(z_score: float):
    if z_score >= 3.5:
        return "high regional enrichment"
    if z_score >= 2.3:
        return "moderate regional enrichment"
    return "low regional enrichment"

def neurodegeneration_sentence(gene, region, z_score, pathways, category):
    pathway_text = ", ".join([pathway for pathway in pathways if pathway and pathway != "Unannotated"][:3])
    if not pathway_text:
        pathway_text = "ferroptosis-associated biology"
    direction = "higher vulnerability signal" if z_score >= 2.3 else "lower vulnerability signal"
    category_text = category if category != "combined" else "combined ferroptosis"
    return (
        f"{region} shows {z_enrichment_label(z_score)} (region enrichment Z {z_score:.2f}) for the "
        f"{category_text} gene set that lists {gene} among its top genes. Linked to {pathway_text}, this "
        f"heuristically suggests a {direction} for oxidative/iron-stress neurodegeneration in this region; "
        f"it is not a per-gene expression measurement."
    )

def primary_gene_category(rows: pd.DataFrame, gene_categories: dict[str, list[str]], gene: str):
    atlas_rows = rows[rows["gene"] == gene]
    if not atlas_rows.empty:
        ranked = (
            atlas_rows.groupby("category")["z_score"]
            .mean()
            .sort_values(ascending=False)
            .index
            .tolist()
        )
        for category in ranked:
            if category in {"driver", "suppressor", "marker", "combined"}:
                return category
    categories = gene_categories.get(gene, [])
    for option in ["driver", "suppressor", "marker", "combined"]:
        if option in categories:
            return option
    return "combined"

def build_gene_network():
    global _network_cache

    with _cache_lock:
        if _network_cache is None:
            _network_cache = compute_gene_network()
        return _network_cache

def compute_gene_network():
    df = get_data()
    group_lookup = get_gene_groups()
    gene_categories = {}
    for category, genes in group_lookup.items():
        for gene in genes:
            gene_categories.setdefault(gene, []).append(category)

    atlas_genes = sorted(df["gene"].dropna().astype(str).str.upper().unique().tolist())
    edge_map = {}
    program_lookup = {
        gene: [program["label"] for program in gene_program_hits([gene])]
        for gene in atlas_genes
    }

    for region_name, region_rows in df.sort_values("z_score", ascending=False).groupby("atlas_region"):
        unique_rows = (
            region_rows.sort_values("z_score", ascending=False)
            .drop_duplicates(subset=["gene"])
            .head(8)
        )
        genes = unique_rows["gene"].tolist()
        scores = dict(zip(unique_rows["gene"], unique_rows["z_score"]))

        for left, right in combinations(sorted(genes), 2):
            pair = (left, right)
            edge = edge_map.setdefault(pair, {
                "source": left,
                "target": right,
                "region_support": set(),
                "shared_programs": set(),
                "weight": 0.0,
            })
            edge["region_support"].add(region_name)
            edge["weight"] += float(scores[left] + scores[right]) / 2

    for left, right in combinations(atlas_genes, 2):
        shared_programs = set(program_lookup.get(left, [])).intersection(program_lookup.get(right, []))
        if not shared_programs:
            continue
        pair = (left, right)
        edge = edge_map.setdefault(pair, {
            "source": left,
            "target": right,
            "region_support": set(),
            "shared_programs": set(),
            "weight": 0.0,
        })
        edge["shared_programs"].update(shared_programs)
        edge["weight"] += 1.15 * len(shared_programs)

    edges = []
    for edge in edge_map.values():
        region_count = len(edge["region_support"])
        program_count = len(edge["shared_programs"])
        if region_count == 0 and program_count == 0:
            continue
        edges.append({
            "data": {
                "id": f"{edge['source']}__{edge['target']}",
                "source": edge["source"],
                "target": edge["target"],
                "weight": round(edge["weight"], 3),
                "region_support": sorted(edge["region_support"]),
                "shared_programs": sorted(edge["shared_programs"]),
                "interaction_type": "co-enrichment" if region_count else "shared-program",
            }
        })

    edges = sorted(edges, key=lambda item: item["data"]["weight"], reverse=True)[:650]
    degree = {}
    weighted_degree = {}
    for edge in edges:
        source = edge["data"]["source"]
        target = edge["data"]["target"]
        weight = float(edge["data"]["weight"])
        degree[source] = degree.get(source, 0) + 1
        degree[target] = degree.get(target, 0) + 1
        weighted_degree[source] = weighted_degree.get(source, 0.0) + weight
        weighted_degree[target] = weighted_degree.get(target, 0.0) + weight

    nodes = []
    for gene in atlas_genes:
        atlas_rows = df[df["gene"] == gene]
        categories = sorted(set(gene_categories.get(gene, [])))
        region_count = int(atlas_rows["atlas_region"].nunique()) if not atlas_rows.empty else 0
        max_z = float(atlas_rows["z_score"].max()) if not atlas_rows.empty else 0.0
        nodes.append({
            "data": {
                "id": gene,
                "label": gene,
                "categories": categories,
                "primary_category": primary_gene_category(df, gene_categories, gene),
                "region_count": region_count,
                "max_z": round(max_z, 3),
                "degree": int(degree.get(gene, 0)),
                "hub_score": round(weighted_degree.get(gene, 0.0), 3),
                "programs": program_lookup.get(gene, []),
            }
        })

    return {
        "nodes": nodes,
        "edges": edges,
        "stats": {
            "node_count": len(nodes),
            "edge_count": len(edges),
        },
    }

@app.get("/gene")
def get_gene_spatial_data(name: str = Query(..., min_length=1), category: str | None = None):
    filtered = build_gene_filter(name, category=category)
    return filtered.to_dict(orient="records")

@app.get("/gene/details")
def get_gene_details(name: str = Query(..., min_length=1)):
    gene = name.upper().strip()
    catalog = get_catalog()
    atlas = get_data()
    rows = catalog[catalog["symbol"] == gene] if not catalog.empty else pd.DataFrame()
    atlas_rows = atlas[atlas["gene"] == gene]

    if rows.empty and atlas_rows.empty:
        return {"gene": gene, "catalog_match": False, "atlas_match": False}

    pathways = sorted({clean_text(value) for value in rows.get("pathway", pd.Series(dtype=str)).tolist() if clean_text(value)})
    categories = sorted({clean_text(value) for value in rows.get("Ferr_Category", pd.Series(dtype=str)).tolist() if clean_text(value)})
    return {
        "gene": gene,
        "catalog_match": not rows.empty,
        "atlas_match": not atlas_rows.empty,
        "ferr_categories": categories,
        "pathways": pathways,
        "confidence": sorted({clean_text(value) for value in rows.get("confidence", pd.Series(dtype=str)).tolist() if clean_text(value)}),
        "evidence": " ".join([clean_text(value) for value in rows.get("evidence", pd.Series(dtype=str)).tolist() if clean_text(value)])[:1200],
        "pmids": sorted({clean_text(value) for value in rows.get("pmid", pd.Series(dtype=str)).tolist() if clean_text(value)})[:8],
        "region_count": int(atlas_rows["atlas_region"].nunique()) if not atlas_rows.empty else 0,
        "top_regions": atlas_rows.sort_values("z_score", ascending=False).head(8).to_dict(orient="records"),
    }

@app.get("/regions")
def get_all_regions():
    df = get_data()
    return (
        df[["atlas_region", "hemisphere", "x", "y", "z", "atlas_source"]]
        .drop_duplicates()
        .sort_values(["atlas_region", "hemisphere"])
        .to_dict(orient="records")
    )

def region_profile(label: str, hemi: str | None, gene: str | None):
    """Iron, per-disease atrophy and the gene's expression for one region; empty when the region lacks data."""
    key = (label, hemi)
    profile = {"iron": None, "atrophy": [], "expression": None}
    if not hemi:
        return profile
    if QSM_PATH.exists():
        info, values, scores = compute_layer("iron")
        if key in scores.index:
            profile["iron"] = {"value": round(float(values[key]), 4), "score": round(float(scores[key]), 4), "unit": info["unit"]}
    for item in get_layer_file("manifest")["diseases"]:
        _info, values, scores = compute_layer("atrophy", disease=item["id"])
        if key in scores.index:
            profile["atrophy"].append({"disease": item["id"], "label": item["label"], "d": round(float(values[key]), 4), "score": round(float(scores[key]), 4)})
    symbol = str(gene or "").upper().strip()
    if symbol and symbol in get_layer_file("ahba").columns:
        info, values, scores = compute_layer("expression", gene=symbol)
        if key in scores.index:
            profile["expression"] = {
                "gene": symbol,
                "value": round(float(values[key]), 4),
                "score": round(float(scores[key]), 4),
                "low_stability": symbol in info["low_stability_genes"],
            }
    return profile

@app.get("/region")
def region_detail(name: str = Query(..., min_length=1), hemisphere: str | None = None, gene: str | None = None):
    label = name.lower().strip()
    hemi = hemisphere.upper().strip() if hemisphere and hemisphere.strip() else None
    parcels = atlas_parcels(label, hemi)
    if parcels.empty:
        raise HTTPException(status_code=404, detail=f"Unknown atlas region: {name}")

    df = get_data()
    rows = df[df["atlas_region"] == label]
    if hemi:
        rows = rows[rows["hemisphere"].isin([hemi, ""])]
    rows = rows.sort_values(["z_score", "gene_rank"], ascending=[False, True])
    centroid = parcels[["x", "y", "z"]].mean()
    return {
        "region": label,
        "hemisphere": hemi,
        "x": float(centroid["x"]),
        "y": float(centroid["y"]),
        "z": float(centroid["z"]),
        "genes": rows[["gene", "category", "z_score", "gene_rank"]].to_dict(orient="records"),
        "profile": region_profile(label, hemi, gene),
    }

@app.get("/genes")
def get_genes(limit: int = Query(200, ge=1, le=5000), q: str | None = None, category: str | None = None):
    df = get_data()
    genes = df["gene"]
    if category and category.lower().strip() != "all":
        group = get_gene_groups().get(category.lower().strip(), set())
        genes = genes[genes.isin(group)]
    if q:
        genes = genes[genes.str.contains(q.upper().strip(), na=False)]
    return sorted(genes.dropna().unique().tolist())[:limit]

@app.get("/catalog/groups")
def catalog_groups():
    atlas = get_data()
    atlas_genes = set(atlas["gene"].dropna().astype(str).str.upper().tolist())
    groups = {}
    gene_categories = {}

    for category, genes in get_gene_groups().items():
        available = sorted(set(genes).intersection(atlas_genes))
        groups[category] = {
            "label": category.title(),
            "gene_count": len(genes),
            "available_gene_count": len(available),
            "genes": available,
        }
        for gene in available:
            gene_categories.setdefault(gene, []).append(category)

    return {
        "groups": groups,
        "gene_categories": {gene: sorted(categories) for gene, categories in gene_categories.items()},
    }

@app.get("/network")
def network():
    return build_gene_network()

@app.get("/gene-map/{name}")
def gene_map(
    name: str,
    template: str = Query("brain_2mm"),
    category: str | None = None,
    categories: str | None = None,
    smoothing_fwhm: float = Query(6.0, ge=0.0, le=18.0),
):
    return get_gene_map(name, template=template, category=category, categories=categories, smoothing_fwhm=smoothing_fwhm)

@app.get("/gene-map-file/{map_id}.nii.gz")
def gene_map_file(map_id: str):
    # map_id becomes a file name, so only accept the hex ids map_cache_id produces.
    if not re.fullmatch(r"[0-9a-f]+", map_id):
        raise HTTPException(status_code=404, detail=f"Gene map file not found: {map_id}")
    path = GENE_MAP_DIR / f"{map_id}.nii.gz"
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Gene map file not found: {map_id}")
    return FileResponse(path, media_type="application/octet-stream", filename=path.name)

@app.get("/layers")
def layers():
    manifest = get_layer_file("manifest")
    return {
        "layers": LAYERS,
        "diseases": [{"id": item["id"], "label": item["label"]} for item in manifest["diseases"]],
        "expression_gene_count": int(get_layer_file("ahba").shape[1]),
        "stable_gene_count": len(get_layer_file("stable")),
        "sources": manifest["sources"],
    }

@app.get("/layer")
def layer_regions(
    layer: str = Query(..., pattern=REGION_LAYER_PATTERN),
    gene: str | None = None,
    genes: str | None = None,
    disease: str | None = None,
):
    info, values, scores = compute_layer(layer, gene=gene, genes=genes, disease=disease)
    centroids = get_dk_atlas()["table"].set_index(["label", "hemisphere"])[["x", "y", "z"]]
    regions = [
        {
            "label": label,
            "hemisphere": hemisphere,
            "value": round(float(values[(label, hemisphere)]), 4),
            "score": round(float(score), 4),
            "centroid": centroids.loc[(label, hemisphere)].tolist() if (label, hemisphere) in centroids.index else None,
        }
        for (label, hemisphere), score in scores.sort_values(ascending=False).items()
    ]
    return {**info, "regions": regions}

@app.get("/layer-map")
def layer_map(
    layer: str = Query(..., pattern=REGION_LAYER_PATTERN),
    gene: str | None = None,
    genes: str | None = None,
    disease: str | None = None,
    template: str = Query("brain_2mm"),
    smoothing_fwhm: float = Query(6.0, ge=0.0, le=18.0),
):
    info, _values, scores = compute_layer(layer, gene=gene, genes=genes, disease=disease)
    get_mni_image(template)  # 404 for an unknown template before anything is cached
    parcel_scores, _has_value = layer_parcel_scores(scores)
    map_id = layer_map_id(info, disease, template, smoothing_fwhm)
    return build_parcel_map(map_id, template, parcel_scores, smoothing_fwhm, {"layer": layer, "title": info["title"]}, zscore_support=False)

@app.get("/surface")
def surface(
    layer: str = Query(..., pattern=SURFACE_LAYER_PATTERN),
    gene: str | None = None,
    genes: str | None = None,
    disease: str | None = None,
    categories: str | None = None,
):
    title, scores, has_value = surface_parcel_scores(layer, gene, genes, disease, categories)
    # Range over the parcels drawn on the cortical surface (subcortical parcels have no vertices).
    ids = np.unique(np.concatenate([get_surface(hemi)["labels"] for hemi in SURFACE_HEMIS]))
    shown = scores[ids[has_value[ids]]]
    query = urlencode({key: value for key, value in {"layer": layer, "gene": gene, "genes": genes, "disease": disease, "categories": categories}.items() if value})
    return {
        "title": title,
        "value_range": {"min": float(shown.min()) if shown.size else 0.0, "max": float(shown.max()) if shown.size else 0.0},
        "mesh_urls": {hemi: f"/surface/mesh/{hemi}.gii" for hemi in SURFACE_HEMIS},
        "value_urls": {hemi: f"/surface/values/{hemi}.func.gii?{query}" for hemi in SURFACE_HEMIS},
    }

@app.get("/surface/mesh/{hemi}.gii")
def surface_mesh(hemi: str):
    return Response(get_surface(hemi)["mesh"], media_type="application/octet-stream")

@app.get("/surface/values/{hemi}.func.gii")
def surface_values(
    hemi: str,
    layer: str = Query(..., pattern=SURFACE_LAYER_PATTERN),
    gene: str | None = None,
    genes: str | None = None,
    disease: str | None = None,
    categories: str | None = None,
):
    labels = get_surface(hemi)["labels"]
    _title, scores, has_value = surface_parcel_scores(layer, gene, genes, disease, categories)
    values = np.where(has_value[labels], scores[labels], 0.0).astype(np.float32)  # label 0 (medial wall) has no value
    image = nib.gifti.GiftiImage(darrays=[nib.gifti.GiftiDataArray(values, intent="NIFTI_INTENT_SHAPE", datatype="NIFTI_TYPE_FLOAT32")])
    return Response(image.to_bytes(), media_type="application/octet-stream")

@app.get("/correlations")
def correlations(gene: str | None = None, genes: str | None = None):
    x_info, _values, x_scores = compute_layer("geneset" if genes else "expression", gene=gene, genes=genes)
    targets = [("iron", LAYER_LABELS["iron"], None)] if QSM_PATH.exists() else []
    targets += [(f"atrophy:{item['id']}", f"{item['label']} atrophy", item["id"]) for item in get_layer_file("manifest")["diseases"]]
    results = []
    for target, label, disease in targets:
        _info, _target_values, target_scores = compute_layer("atrophy" if disease else "iron", disease=disease)
        common = x_scores.index.intersection(target_scores.index)
        r, p = spearmanr(x_scores[common], target_scores[common])
        results.append({"target": target, "label": label, "r": round(float(r), 4), "n": int(len(common)), "p_naive": float(p)})
    return {
        "x": {"layer": x_info["layer"], "label": x_info["title"]},
        "results": results,
        "note": "Spearman r across Desikan-Killiany regions; atrophy uses -d, so positive r means higher x where atrophy is stronger. p_naive ignores spatial autocorrelation and overstates significance.",
    }

@app.get("/summary")
def summary():
    df = get_data()
    source_paths = [config["path"] for config in ABAGEN_SOURCE_FILES.values() if config["path"].exists()] or [DATA_PATH]
    catalog = get_catalog()
    vocab = get_scgpt_vocab()
    atlas_genes = set(df["gene"].dropna().unique())
    scgpt_overlap = len(atlas_genes.intersection(vocab)) if vocab else 0
    return {
        "status": "ready",
        "version": APP_VERSION,
        "data_generated": get_layer_file("manifest").get("generated") if LAYERS_MANIFEST_PATH.exists() else None,
        "data_loaded": DATA_PATH.exists(),
        "data_path": str(DATA_PATH),
        "catalog_path": str(CATALOG_PATH),
        "cache_dir": str(CACHE_DIR),
        "catalog_sources": {key: str(value["path"]) for key, value in FERRO_GENE_FILES.items()},
        "catalog_genes": int(catalog["symbol"].nunique()) if not catalog.empty else 0,
        "catalog_matched_rows": int(df["catalog_match"].sum()) if "catalog_match" in df else 0,
        "source_files": {key: str(value["path"]) for key, value in ABAGEN_SOURCE_FILES.items()},
        "scgpt_repo_found": SCGPT_REPO_PATH.exists(),
        "scgpt_vocab_found": SCGPT_VOCAB_PATH.exists(),
        "scgpt_vocab_coverage": scgpt_overlap,
        "nilearn_available": True,
        "rows": int(len(df)),
        "genes": int(df["gene"].nunique()),
        "regions": int(df["atlas_region"].nunique()),
        "categories": sorted(df["category"].dropna().unique().tolist()),
        "z_score": {
            "min": float(df["z_score"].min()),
            "max": float(df["z_score"].max()),
        },
        "sources": [
            {
                "file": path.name,
                "sha256": hashlib.sha256(path.read_bytes()).hexdigest()[:12],
                "rows": int(len(pd.read_csv(path))),
            }
            for path in source_paths
        ],
        "atlas": {"name": "Desikan-Killiany", "source": "abagen 0.1.3 (BSD-3-Clause)"},
    }

@app.get("/status")
def status():
    return {"status": "ready", "data_loaded": DATA_PATH.exists()}

@app.get("/mni/templates")
def mni_templates():
    templates = []
    for key, config in MNI_TEMPLATES.items():
        if not config["path"].exists():
            continue
        meta = get_mni_image(key)
        shape = list(meta["data"].shape)
        slices = {}
        for orientation, axis_info in ORIENTATION_AXES.items():
            axis = axis_info["axis"]
            center = shape[axis] // 2
            center_voxel = [shape[0] // 2, shape[1] // 2, shape[2] // 2]
            center_voxel[axis] = center
            slices[orientation] = {
                "axis": axis_info["label"],
                "plane": axis_info["plane"],
                "max": shape[axis] - 1,
                "default": center,
                "mni": round(float(voxel_to_mni(meta, center_voxel)[axis]), 2),
            }
        templates.append({
            "id": key,
            "label": config["label"],
            "kind": config["kind"],
            "shape": shape,
            "affine": meta["affine"].tolist(),
            "inverse_affine": meta["inverse_affine"].tolist(),
            "file_url": f"/mni/template-file/{key}.nii",
            "slices": slices,
        })
    return {"templates": templates}

@app.get("/mni/template-file/{template}.nii")
def mni_template_file(template: str):
    if template not in MNI_TEMPLATES:
        raise HTTPException(status_code=404, detail=f"Unknown MNI template: {template}")
    path = export_template_nifti(template)
    return FileResponse(path, media_type="application/octet-stream", filename=path.name)

def paint_map_slice(image, map_id, data_shape, orientation, slice_index, threshold, cool=False):
    """Blend one cached parcel map slice onto the PNG: warm (red->yellow) or cool (blue->cyan)."""
    map_path = GENE_MAP_DIR / f"{map_id}.nii.gz"
    if not map_path.exists():
        return
    map_image = nib.load(str(map_path))
    if map_image.shape != data_shape:
        return
    _map_raw, map_display = slice_to_display(np.asarray(map_image.dataobj, dtype=np.float32), orientation, slice_index)
    map_display = np.nan_to_num(map_display)
    floor = 0.0 if threshold is None else float(threshold)
    shown = (map_display >= floor) & (map_display != 0)
    if not shown.any():
        return
    # Semi-transparent so anatomy (and the other overlay) stays visible.
    t = np.clip((map_display - floor) / max(float(map_display[shown].max()) - floor, 1e-6), 0, 1)
    rgba = np.zeros((*map_display.shape, 4), dtype=np.uint8)
    if cool:
        rgba[..., 0] = (20 + 40 * t).astype(np.uint8)
        rgba[..., 1] = (110 + 140 * t).astype(np.uint8)
        rgba[..., 2] = 255
    else:
        rgba[..., 0] = 255
        rgba[..., 1] = (40 + 200 * t).astype(np.uint8)
        rgba[..., 2] = (30 * t).astype(np.uint8)
    rgba[..., 3] = np.where(shown, 150, 0)
    overlay = Image.fromarray(rgba, "RGBA").resize(image.size, Image.Resampling.NEAREST)
    image.paste(overlay, (0, 0), overlay)

@app.get("/mni/slice")
def mni_slice(
    template: str = "brain_2mm",
    orientation: str = Query("axial", pattern="^(axial|coronal|sagittal)$"),
    index: int | None = None,
    gene: str | None = None,
    category: str | None = None,
    categories: str | None = None,
    threshold: float | None = None,
    map_id: str | None = Query(None, pattern="^[0-9a-f]+$"),
    cool_map_id: str | None = Query(None, pattern="^[0-9a-f]+$"),
    annotations: bool = True,
):
    meta = get_mni_image(template)
    config = MNI_TEMPLATES[template]
    data = meta["data"]
    axis = ORIENTATION_AXES[orientation]["axis"]
    max_index = data.shape[axis] - 1
    slice_index = data.shape[axis] // 2 if index is None else int(index)
    slice_index = max(0, min(max_index, slice_index))

    raw, display = slice_to_display(data, orientation, slice_index)
    rgb = normalize_slice(display, config["kind"])
    scale = 3 if max(rgb.shape[:2]) <= 140 else 2
    image = Image.fromarray(rgb, "RGB").resize((rgb.shape[1] * scale, rgb.shape[0] * scale), Image.Resampling.NEAREST)
    if map_id:
        paint_map_slice(image, map_id, data.shape, orientation, slice_index, threshold)
    if cool_map_id:
        paint_map_slice(image, cool_map_id, data.shape, orientation, slice_index, threshold, cool=True)
    draw = ImageDraw.Draw(image, "RGBA")

    center_voxel = [data.shape[0] // 2, data.shape[1] // 2, data.shape[2] // 2]
    center_voxel[axis] = slice_index
    mni_coord = float(voxel_to_mni(meta, center_voxel)[axis])

    if annotations:
        draw.rectangle((0, 0, image.width - 1, image.height - 1), outline=(95, 225, 198, 130), width=2)
        draw.text(
            (12, 10),
            f"{config['label']} | {orientation} {ORIENTATION_AXES[orientation]['label']}={mni_coord:.1f} mm",
            fill=(255, 255, 255, 235),
        )

    overlay_rows = []
    if gene:
        df = get_data()
        overlay_rows = df[df["gene"] == gene.upper().strip()]
        if category:
            overlay_rows = overlay_rows[overlay_rows["category"] == category.lower().strip()]
        elif categories:
            allowed = {
                value.strip().lower()
                for value in str(categories).split(",")
                if value.strip()
            }
            if allowed:
                overlay_rows = overlay_rows[overlay_rows["category"].isin(allowed)]
        if threshold is not None:
            overlay_rows = overlay_rows[pd.to_numeric(overlay_rows["z_score"], errors="coerce").fillna(0) >= float(threshold)]
        overlay_rows = overlay_rows.to_dict(orient="records")

    tolerance = 2 if "2mm" in template else 4
    visible_count = 0
    for row in overlay_rows:
        voxel = mni_to_voxel(meta, [row["x"], row["y"], row["z"]])
        if np.any(voxel < 0) or np.any(voxel >= np.asarray(data.shape)):
            continue
        if abs(int(voxel[axis]) - slice_index) > tolerance:
            continue
        px, py = display_point_for_voxel(voxel, data.shape, orientation)
        px *= scale
        py *= scale
        color = hex_to_rgb(OVERLAY_COLORS.get(row["category"], "#ffffff"))
        radius = 7 + int(max(0, min(4, float(row["z_score"]) - 1)))
        draw.ellipse((px - radius, py - radius, px + radius, py + radius), fill=(*color, 225), outline=(255, 255, 255, 245), width=2)
        if annotations:
            draw.text((px + radius + 4, py - radius - 2), str(row["atlas_region"]), fill=(255, 255, 255, 235))
        visible_count += 1

    if annotations:
        draw.text((12, image.height - 24), f"{visible_count} gene-region marker(s) on this slice", fill=(255, 255, 255, 220))

    buffer = BytesIO()
    image.save(buffer, format="PNG")
    return Response(content=buffer.getvalue(), media_type="image/png")

@app.get("/prediction")
def molecular_prediction(name: str = Query(..., min_length=1), category: str | None = None):
    df = get_data()
    vocab = get_scgpt_vocab()
    query_gene = name.upper().strip()
    selected = df[df["gene"] == query_gene]

    if category:
        selected = selected[selected["category"] == category.lower().strip()]

    if selected.empty:
        return {
            "gene": query_gene,
            "category": category or "all",
            "model_mode": "rule-based heuristic",
            "method": "heuristic",
            "note": "No atlas rows were found for this gene/category, so no heuristic score was computed.",
            "summary": None,
            "regions": [],
        }

    z_min = float(df["z_score"].min())
    z_max = float(df["z_score"].max())
    z_span = max(z_max - z_min, 0.01)
    region_predictions = []

    for region_name, region_rows in selected.groupby("atlas_region"):
        related = df[df["atlas_region"] == region_name]
        if category:
            related = related[related["category"] == category.lower().strip()]
        local_genes = related.sort_values("z_score", ascending=False)["gene"].head(18).tolist()
        programs = gene_program_hits([query_gene, *local_genes])
        mean_z = float(region_rows["z_score"].mean())
        pathways = sorted({
            pathway.strip()
            for value in region_rows.get("pathways", pd.Series(dtype=str)).tolist()
            for pathway in str(value).split(";")
            if pathway.strip() and pathway.strip() != "Unannotated"
        })
        z_norm = clamp((mean_z - z_min) / z_span)
        categories = sorted(region_rows["category"].unique().tolist())
        category_signal = sum(CATEGORY_WEIGHTS.get(cat, 0.0) for cat in categories)
        pathway_signal = min(0.24, 0.06 * len(pathways))
        program_signal = min(0.28, 0.07 * len(programs)) + pathway_signal
        vocab_signal = 0.08 if query_gene in vocab else -0.04
        region_prior = REGION_PRIORS.get(str(region_name).lower(), 0.0)

        raw = -1.2 + 2.05 * z_norm + category_signal + program_signal + vocab_signal + region_prior
        vulnerability = sigmoid(raw)

        region_predictions.append({
            "region": region_name,
            "categories": categories,
            "z_score": mean_z,
            "vulnerability_score": vulnerability,
            "risk_label": risk_label(vulnerability),
            "z_enrichment_label": z_enrichment_label(mean_z),
            "scgpt_tokenized": query_gene in vocab if vocab else False,
            "pathways": pathways,
            "programs": programs,
            "co_enriched_genes": local_genes[:10],
            "interpretation": neurodegeneration_sentence(query_gene, region_name, mean_z, pathways, ", ".join(categories)),
        })

    region_predictions.sort(key=lambda item: item["vulnerability_score"], reverse=True)
    aggregate_score = sum(item["vulnerability_score"] for item in region_predictions) / len(region_predictions)
    aggregate_programs = gene_program_hits([query_gene, *selected["gene"].tolist()])
    aggregate_pathways = sorted({
        pathway.strip()
        for value in selected.get("pathways", pd.Series(dtype=str)).tolist()
        for pathway in str(value).split(";")
        if pathway.strip() and pathway.strip() != "Unannotated"
    })

    return {
        "gene": query_gene,
        "category": category or "all",
        "model_mode": "rule-based heuristic",
        "method": "heuristic",
        "note": (
            "Rule-based score, not a trained model: a sigmoid of the region enrichment Z (the ABAGEN region-level "
            "Mean_Zscore of each category's top-gene set, not per-gene expression), hand-set category weights and "
            "region priors, curated program/pathway hits and scGPT vocabulary membership. No scGPT inference is run. "
            "Research heuristic only, not a clinical diagnosis."
        ),
        "summary": {
            "risk_score": aggregate_score,
            "risk_label": risk_label(aggregate_score),
            "region_count": len(region_predictions),
            "scgpt_tokenized": query_gene in vocab if vocab else False,
            "pathways": aggregate_pathways,
            "programs": aggregate_programs,
            "mechanistic_axis": ", ".join(aggregate_pathways[:4]) or "ferroptosis, iron handling, oxidative stress, mitochondrial stress, and inflammatory/protein stress",
        },
        "regions": region_predictions,
    }

# Registered last so every API route above takes precedence over the static catch-all.
if FRONTEND_DIST and (BASE_DIR / FRONTEND_DIST).is_dir():
    app.mount("/", StaticFiles(directory=BASE_DIR / FRONTEND_DIST, html=True), name="frontend")
