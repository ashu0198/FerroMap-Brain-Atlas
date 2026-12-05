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

from fastapi import FastAPI, HTTPException, Query, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import pandas as pd
import numpy as np
import nibabel as nib
from nilearn.image import resample_to_img, smooth_img
from PIL import Image, ImageDraw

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
DK_ATLAS_SOURCE = "Desikan-Killiany (abagen)"
MAX_GENE_MAPS = int(os.environ.get("MAX_GENE_MAPS", "64"))
FRONTEND_DIST = os.environ.get("FRONTEND_DIST")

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

def get_gene_map(name: str, template: str = "brain_2mm", category: str | None = None, categories: str | None = None, smoothing_fwhm: float = 6.0):
    gene = name.upper().strip()
    filtered = build_gene_filter(gene, category=category, categories=categories)
    if filtered.empty:
        raise HTTPException(status_code=404, detail=f"No atlas rows found for gene {gene}.")

    map_id = map_cache_id(gene, template, category=category, categories=categories, smoothing_fwhm=smoothing_fwhm)
    export_path = GENE_MAP_DIR / f"{map_id}.nii.gz"
    allowed_categories = normalize_category_filters(category, categories)
    meta = get_mni_image(template)

    with _gene_map_lock:
        ensure_cache_dirs()
        if map_id in _gene_map_cache and export_path.exists():
            export_path.touch()  # mtime marks recent use for eviction
            cached = dict(_gene_map_cache[map_id])
            cached["cached"] = True
            return cached

        grid = get_atlas_grid(template)
        # One value per parcel; a parcel listed by several categories keeps its highest region enrichment Z.
        parcel_scores = np.zeros(int(get_dk_atlas()["table"]["id"].max()) + 1, dtype=np.float32)
        for row in filtered.to_dict(orient="records"):
            for parcel_id in atlas_parcels(row["atlas_region"], row["hemisphere"])["id"]:
                parcel_scores[parcel_id] = max(parcel_scores[parcel_id], float(row["z_score"]))
        painted = parcel_scores[grid]
        if not np.any(painted > 0):
            raise HTTPException(status_code=404, detail=f"No atlas parcels with positive enrichment found for gene {gene}.")

        if float(smoothing_fwhm) > 0:
            smoothed = smooth_img(nib.Nifti1Image(painted, meta["affine"]), float(smoothing_fwhm))
            map_data = np.asarray(smoothed.get_fdata(), dtype=np.float32)
        else:
            map_data = painted

        brain_mask = np.asarray(meta["data"]) > 0
        support_mask = brain_mask & (map_data > 0)
        normalized = zscore_masked_data(map_data, support_mask)
        nib.save(nib.Nifti1Image(normalized, meta["affine"]), str(export_path))

        metadata = {
            "map_id": map_id,
            "gene": gene,
            "template": template,
            "categories": allowed_categories or sorted(filtered["category"].dropna().unique().tolist()),
            "row_count": int(len(filtered)),
            "voxel_seed_count": int(np.count_nonzero(painted)),
            "smoothing_fwhm": float(smoothing_fwhm),
            "value_range": {
                "min": float(normalized[support_mask].min()) if np.any(support_mask) else 0.0,
                "max": float(normalized[support_mask].max()) if np.any(support_mask) else 0.0,
            },
            "nifti_path": str(export_path),
            "nifti_url": f"/gene-map-file/{map_id}.nii.gz",
            "template_url": f"/mni/template-file/{template}.nii",
            "cached": False,
        }
        _gene_map_cache[map_id] = metadata
        evict_gene_maps()
        return metadata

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

@app.get("/region")
def region_detail(name: str = Query(..., min_length=1), hemisphere: str | None = None):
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

@app.get("/mni/slice")
def mni_slice(
    template: str = "brain_2mm",
    orientation: str = Query("axial", pattern="^(axial|coronal|sagittal)$"),
    index: int | None = None,
    gene: str | None = None,
    category: str | None = None,
    categories: str | None = None,
    threshold: float | None = None,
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
