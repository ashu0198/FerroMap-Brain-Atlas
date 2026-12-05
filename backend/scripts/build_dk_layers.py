"""Build the Desikan-Killiany (DK) research layers in backend/data/layers/.

Steps (run any subset):
  --ahba    AHBA per-gene regional expression (abagen DK matrices from the ENIGMA Toolbox author)
  --enigma  ENIGMA case-control Cohen's d per DK region (downloaded from GitHub, cached locally)
  --qsm     Regional mean magnetic susceptibility from the 7T QSM average model (Bollmann et al. 2017)

Example:
  backend/.venv/bin/python backend/scripts/build_dk_layers.py --all
"""

import argparse
import json
import re
import urllib.request
from datetime import date
from pathlib import Path

import nibabel as nib
import numpy as np
import pandas as pd

BASE_DIR = Path(__file__).resolve().parents[1]
ATLAS_NII = BASE_DIR / "assets" / "atlas" / "atlas-desikankilliany.nii.gz"
ATLAS_CSV = BASE_DIR / "assets" / "atlas" / "atlas-desikankilliany.csv"
MNI_T1 = BASE_DIR / "assets" / "mni_templates" / "MNI152_T1_2mm_Brain.nii.gz"
MNI_MASK = BASE_DIR / "assets" / "mni_templates" / "MNI152_T1_2mm_Brain_Mask.nii.gz"
OUT_DIR = BASE_DIR / "data" / "layers"
MANIFEST = OUT_DIR / "layers_manifest.json"
CACHE = Path.home() / ".cache"

ENIGMA_URL = "https://raw.githubusercontent.com/MICA-MNI/ENIGMA/master/enigmatoolbox/datasets/summary_statistics/{}"
QSM_URL = "https://imaging.org.au/uploads/Human7T/qsmModel_L14_gre-7T-weightedMeanOfAllEchoes-asym-mincanon_v0.8.nii"
QSM_SIZE = 677_600_352

# sign: multiplier giving d = patients - controls (negative = smaller/thinner in patients).
# The toolbox schizophrenia files use the opposite convention: they report hippocampus/thalamus/cortex
# as positive and pallidum/putamen as negative, the reverse of van Erp et al. 2016/2018.
DISEASES = [
    {"id": "parkinsons", "label": "Parkinson's disease",
     "thickness_file": "parkinsons_case-controls_CortThick_PDvsCN.csv",
     "volume_file": "parkinsons_case-controls_Subvol_PDvsCN.csv", "sign": 1},
    {"id": "epilepsy", "label": "Epilepsy (all)",
     "thickness_file": "allepi_case-controls_CortThick.csv",
     "volume_file": "allepi_case-controls_SubVol.csv", "sign": 1},
    {"id": "schizophrenia", "label": "Schizophrenia",
     "thickness_file": "Schizophrenia_case-controls_CortThick.csv",
     "volume_file": "Schizophrenia_case-control_SubVol.csv", "sign": -1},
    {"id": "bipolar", "label": "Bipolar disorder (adult / type I)",
     "thickness_file": "bd_case-controls_CortThick_adult.csv",
     "volume_file": "bd_case-controls_SubVol_typeI.csv", "sign": 1},
    {"id": "depression", "label": "Major depressive disorder (adult)",
     "thickness_file": "mddadult_case-controls_CortThick.csv",
     "volume_file": "mdd_case-controls_SubVol.csv", "sign": 1},
]

SUBCORTICAL = {"accumb": "accumbensarea", "amyg": "amygdala", "caud": "caudate", "hippo": "hippocampus",
               "pal": "pallidum", "put": "putamen", "thal": "thalamusproper"}

SOURCES = {
    "ahba": {
        "id": "ahba",
        "title": "Allen Human Brain Atlas gene expression (abagen, Desikan-Killiany)",
        "url": "https://github.com/saratheriver/enigma-extra/tree/master/ahba",
        "citation": "Hawrylycz MJ et al. (2012) An anatomically comprehensive atlas of the adult human brain "
                    "transcriptome. Nature 489:391-399. Processed with abagen (Markello RD et al. (2021) eLife "
                    "10:e72129) as distributed by the ENIGMA Toolbox (Lariviere S et al. (2021) Nature Methods "
                    "18:698-700).",
        "license": "Allen Institute for Brain Science terms of use (https://alleninstitute.org/terms-of-use/)",
        "notes": "Six donors, abagen-normalised expression (0-1 scaled) per DK parcel. R frontal pole and "
                 "R temporal pole have no samples (empty). Genes with differential stability r <= 0.2 are "
                 "flagged as low stability.",
    },
    "enigma": {
        "id": "enigma",
        "title": "ENIGMA case-control cortical thickness and subcortical volume (ENIGMA Toolbox)",
        "url": "https://github.com/MICA-MNI/ENIGMA/tree/master/enigmatoolbox/datasets/summary_statistics",
        "citation": "Lariviere S et al. (2021) The ENIGMA Toolbox: multiscale neural contextualization of "
                    "multisite neuroimaging datasets. Nature Methods 18:698-700; and the per-disorder ENIGMA "
                    "working-group meta-analyses (Parkinson's, Epilepsy, Schizophrenia, Bipolar, MDD).",
        "license": "BSD-3-Clause (ENIGMA Toolbox repository)",
        "notes": "d = ICV-corrected Cohen's d, patients minus controls (negative = thinner/smaller in "
                 "patients); schizophrenia signs flipped to this convention. Lateral ventricles dropped. "
                 "se/n are passed through as published: missing for schizophrenia and not on the d scale "
                 "for the Parkinson's subcortical file. The ENIGMA Toolbox has no Alzheimer's data.",
    },
    "qsm": {
        "id": "qsm",
        "title": "7T QSM average model (magnetic susceptibility)",
        "url": QSM_URL,
        "citation": "Bollmann S et al. (2017) GRE and QSM average 7T model. The University of Queensland. "
                    "doi:10.14264/uql.2017.178",
        "license": "Not verified",
        "notes": "Average of young healthy adults (n=29, 26.6 +/- 3.8 y). Units: model units, not ppm (the MINC file "
                 "has valid_range 0..250 and no units; the ppm scale is unknown). Values are relative to the constant "
                 "background (88.73), which stands for zero susceptibility, so sign and ranking are preserved. "
                 "The model is in its own native space, not MNI: it was aligned to MNI152 (FSL 2 mm T1 brain) with "
                 "an approximate 9-dof mutual-information affine computed by the build script "
                 "(mni_to_model_affine, MNI mm -> model mm), then resampled to the DK atlas grid (continuous "
                 "interpolation). Per-parcel mean/median over voxels inside the model's brain mask; the 120 mm "
                 "axial field of view truncates the vertex and inferior brain (see voxels).",
    },
}


def dk_table():
    return pd.read_csv(ATLAS_CSV)


def assert_dk(df, expected_rows, what):
    keys = set(zip(dk_table()["label"], dk_table()["hemisphere"]))
    bad = [k for k in zip(df["label"], df["hemisphere"]) if k not in keys]
    dupes = df.duplicated(["label", "hemisphere"]).sum()
    if bad or dupes or len(df) != expected_rows:
        raise SystemExit(f"{what}: expected {expected_rows} unique DK rows, got {len(df)} "
                         f"(unmatched {bad[:5]}, duplicates {dupes})")


def parse_structure(name):
    """'L_bankssts', 'L_bankssts_asy_thick.csv', 'Lthal' -> (label, hemisphere); None for non-DK rows."""
    name = name.strip()
    match = re.fullmatch(r"([LR])_([a-z]+)(_.*)?", name, flags=re.I) or re.fullmatch(r"([LR])([a-z]+)", name, flags=re.I)
    if not match:
        return None
    hemi, label = match.group(1).upper(), match.group(2).lower()
    label = SUBCORTICAL.get(label, label)
    return (label, hemi) if (label, hemi) in set(zip(dk_table()["label"], dk_table()["hemisphere"])) else None


# ---------------------------------------------------------------- AHBA
def build_ahba(args):
    expr = pd.read_csv(args.ahba_csv)
    parsed = expr.pop("label").map(parse_structure)
    if parsed.isna().any():
        raise SystemExit(f"AHBA: unmapped regions {expr.index[parsed.isna()].tolist()}")
    expr.insert(0, "hemisphere", [p[1] for p in parsed])
    expr.insert(0, "label", [p[0] for p in parsed])
    assert_dk(expr, 82, "AHBA")
    out = OUT_DIR / "ahba_expression_dk.csv.gz"
    expr.round(4).to_csv(out, index=False, compression={"method": "gzip", "mtime": 0})

    stable = pd.read_csv(args.ahba_stable_csv, nrows=0).columns.drop("label")
    (OUT_DIR / "ahba_stable_genes_r0.2.txt").write_text("\n".join(stable) + "\n")
    empty = expr.loc[expr.iloc[:, 2:].isna().all(axis=1), ["label", "hemisphere"]].values.tolist()
    print(f"AHBA: {len(expr)} regions x {expr.shape[1] - 2} genes -> {out.name} "
          f"({out.stat().st_size / 1e6:.1f} MB); {len(stable)} stable genes; regions without samples: {empty}")


# ---------------------------------------------------------------- ENIGMA
def enigma_file(name, cache):
    path = cache / name
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        print(f"  downloading {name}")
        with urllib.request.urlopen(ENIGMA_URL.format(name), timeout=600) as response:
            path.write_bytes(response.read())
    return path


def read_enigma(path, disease, measure):
    text = path.read_text()
    sep = ";" if text.splitlines()[0].count(";") > text.splitlines()[0].count(",") else ","
    raw = pd.read_csv(path, sep=sep, dtype=str).dropna(subset=["Structure"])
    patients = next(c for c in raw.columns if c.startswith("n_") and c != "n_controls")  # n_patients / n_typeI
    num = lambda col: pd.to_numeric(raw[col].str.strip(), errors="coerce")
    parsed = raw["Structure"].map(parse_structure)
    keep = parsed.notna()
    se = num("se_icv")
    df = pd.DataFrame({
        "disease": disease["id"],
        "label": [p[0] for p in parsed[keep]],
        "hemisphere": [p[1] for p in parsed[keep]],
        "measure": measure,
        "d": (num("d_icv") * disease["sign"])[keep].values,
        "se": se.where(se > 0)[keep].values,
        "n_patients": num(patients)[keep].values,
        "n_controls": num("n_controls")[keep].values,
        "source_file": path.name,
    })
    if df["d"].isna().any():
        raise SystemExit(f"ENIGMA {path.name}: missing d for {df.loc[df['d'].isna(), 'label'].tolist()}")
    return df


def build_enigma(args):
    cortex = set(dk_table().query("structure == 'cortex'")["label"])
    frames = []
    for disease in DISEASES:
        thick = read_enigma(enigma_file(disease["thickness_file"], args.enigma_cache), disease, "thickness")
        vol = read_enigma(enigma_file(disease["volume_file"], args.enigma_cache), disease, "volume")
        assert_dk(thick, 68, f"ENIGMA {disease['id']} thickness")
        assert_dk(vol, 14, f"ENIGMA {disease['id']} volume")
        assert set(thick["label"]) <= cortex and not set(vol["label"]) & cortex, disease["id"]
        frames += [thick, vol]
        both = pd.concat([thick, vol])
        print(f"ENIGMA {disease['id']}: {len(thick)} thickness + {len(vol)} volume rows; "
              f"d range {both['d'].min():.2f}..{both['d'].max():.2f}; "
              f"hippocampus d {vol.query('label == \"hippocampus\"')['d'].round(2).tolist()}")
    out = OUT_DIR / "enigma_atrophy_dk.csv"
    pd.concat(frames).to_csv(out, index=False)
    print(f"ENIGMA: {sum(map(len, frames))} rows -> {out.name}")


# ---------------------------------------------------------------- QSM
def brain_mask(data, background):
    """Largest filled component that differs from the constant background (outside head and outside the 120 mm FOV)."""
    from scipy import ndimage

    mask = ndimage.binary_closing(ndimage.uniform_filter(np.abs(data - background), 3) > 1.0, iterations=2)
    components, _ = ndimage.label(mask)
    return ndimage.binary_fill_holes(components == np.argmax(np.bincount(components.ravel())[1:]) + 1)


def register_to_mni(data, affine):
    """9-dof affine (MNI mm -> QSM mm) maximising mutual information with the MNI152 2 mm T1 brain.

    The model is in its own native space (MINC spacetype 'native'), not MNI: without this the brain sits
    ~15 mm anterior and ~9 degrees pitched relative to the DK atlas.
    """
    from scipy import ndimage, optimize
    from scipy.spatial.transform import Rotation

    mni = nib.load(str(MNI_T1))
    in_brain = np.asarray(nib.load(str(MNI_MASK)).dataobj) > 0
    ijk = np.argwhere(in_brain)
    points = (mni.affine @ np.c_[ijk, np.ones(len(ijk))].T)
    t1 = np.asarray(mni.dataobj, dtype=np.float32)[in_brain]
    to_voxel = np.linalg.inv(affine)
    upper = np.array(data.shape)[:, None] - 1

    def transform(p):
        matrix = np.eye(4)
        matrix[:3, :3] = Rotation.from_rotvec(np.radians(p[3:6])).as_matrix() @ np.diag(p[6:9])
        matrix[:3, 3] = p[:3]
        return matrix

    def cost(p):
        voxels = (to_voxel @ transform(p) @ points)[:3]
        inside = np.all((voxels >= 0) & (voxels <= upper), axis=0)
        qsm = np.clip(ndimage.map_coordinates(data, voxels[:, inside], order=1), 60, 120)
        joint, _, _ = np.histogram2d(qsm, t1[inside], bins=32)
        joint /= joint.sum()
        nz = joint > 0
        mi = (joint[nz] * np.log(joint[nz] / np.outer(joint.sum(1), joint.sum(0))[nz])).sum()
        return -mi * inside.mean()  # discourage sliding the brain out of the QSM field of view

    # coarse grid over the large offsets (y/z shift, pitch) before the local search
    starts = [np.array([0, ty, tz, rx, 0, 0, 1, 1, 1.0]) for ty in (5, 12, 20) for tz in (0, 8, 16) for rx in (-10, 0, 10)]
    start = min(starts, key=cost)
    result = optimize.minimize(cost, start, method="Powell", options={"xtol": 1e-2, "ftol": 1e-5, "maxfev": 3000})
    print(f"  registration: shift {result.x[:3].round(2)} mm, rotation {result.x[3:6].round(2)} deg, "
          f"scale {result.x[6:9].round(3)}, MI {-result.fun:.4f}")
    return transform(result.x)


def build_qsm(args):
    path = args.qsm_path
    if not path.exists() or path.stat().st_size != QSM_SIZE:
        size = path.stat().st_size if path.exists() else 0
        print(f"QSM: skipped, {path} missing or incomplete ({size}/{QSM_SIZE} bytes); rerun with --qsm later")
        return False
    from nilearn.image import resample_to_img

    qsm = nib.load(str(path))
    data = np.asarray(qsm.dataobj, dtype=np.float32)
    # Intensities are model units (MINC valid_range 0..250, no units attribute), not ppm; the constant
    # background outside the head (~88.73) stands for zero susceptibility, so values are stored relative to it.
    faces = np.concatenate([data[[0, -1]].ravel(), data[:, [0, -1]].ravel(), data[:, :, [0, -1]].ravel()])
    background = float(np.median(faces))
    print(f"QSM header: shape {qsm.shape}, zooms {qsm.header.get_zooms()}, units {qsm.header.get_xyzt_units()}, "
          f"origin {qsm.affine[:3, 3]}; intensity min/max {data.min():.2f}/{data.max():.2f}, "
          f"background {background:.3f}")

    step = 5  # 1.5 mm block means for the mask and the registration
    shape = [n // step * step for n in data.shape]
    coarse = data[: shape[0], : shape[1], : shape[2]].reshape(
        shape[0] // step, step, shape[1] // step, step, shape[2] // step, step).mean((1, 3, 5))
    coarse_affine = qsm.affine.copy()
    coarse_affine[:3, :3] *= step
    coarse_affine[:3, 3] += (step - 1) / 2 * qsm.header.get_zooms()[0]
    mni_to_qsm = register_to_mni(coarse, coarse_affine)
    to_mni = np.linalg.inv(mni_to_qsm)

    atlas = nib.load(str(ATLAS_NII))
    values = np.asarray(resample_to_img(nib.Nifti1Image(data - background, to_mni @ qsm.affine), atlas,
                                        interpolation="continuous", force_resample=True, copy_header=True).dataobj)
    mask = nib.Nifti1Image(brain_mask(coarse, background).astype(np.uint8), to_mni @ coarse_affine)
    valid = np.asarray(resample_to_img(mask, atlas, interpolation="nearest", force_resample=True,
                                       copy_header=True).dataobj) > 0
    valid &= np.isfinite(values)
    labels = np.asarray(atlas.dataobj).astype(int)

    rows = []
    for parcel in dk_table().itertuples():
        in_parcel = labels == parcel.id
        voxels = values[in_parcel & valid]
        if voxels.size:
            rows.append({"label": parcel.label, "hemisphere": parcel.hemisphere, "mean_au": round(float(voxels.mean()), 4),
                         "median_au": round(float(np.median(voxels)), 4), "voxels": int(voxels.size),
                         "coverage": round(voxels.size / in_parcel.sum(), 3)})
    df = pd.DataFrame(rows)
    out = OUT_DIR / "qsm_susceptibility_dk.csv"
    df.drop(columns="coverage").to_csv(out, index=False)
    print(f"QSM: {len(df)} parcels -> {out.name}; mean_au range {df['mean_au'].min():.3f}..{df['mean_au'].max():.3f}\n"
          f"  top 8:\n{df.sort_values('mean_au', ascending=False).head(8).to_string(index=False)}\n"
          f"  parcels with <90% FOV coverage:\n{df.query('coverage < 0.9').to_string(index=False)}")
    SOURCES["qsm"]["mni_to_model_affine"] = np.round(mni_to_qsm, 5).tolist()
    return True


# ---------------------------------------------------------------- manifest
def write_manifest(built):
    manifest = json.loads(MANIFEST.read_text()) if MANIFEST.exists() else {"sources": []}
    sources = {s["id"]: s for s in manifest["sources"]}
    sources.update({key: SOURCES[key] for key in built})
    manifest = {
        "generated": date.today().isoformat(),
        "sources": [sources[key] for key in ("ahba", "enigma", "qsm") if key in sources],
        "diseases": [{k: d[k] for k in ("id", "label", "thickness_file", "volume_file")} for d in DISEASES],
    }
    MANIFEST.write_text(json.dumps(manifest, indent=2) + "\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--ahba", action="store_true")
    parser.add_argument("--enigma", action="store_true")
    parser.add_argument("--qsm", action="store_true")
    parser.add_argument("--all", action="store_true")
    parser.add_argument("--ahba-csv", type=Path, default=CACHE / "ferromap-ahba" / "allgenes_stable_r-1.csv",
                        help="abagen DK matrix, all genes (enigma-extra/ahba/allgenes_stable_r-1.csv)")
    parser.add_argument("--ahba-stable-csv", type=Path, default=CACHE / "ferromap-ahba" / "allgenes_stable_r0.2.csv",
                        help="abagen DK matrix filtered to differential stability r>0.2")
    parser.add_argument("--enigma-cache", type=Path, default=CACHE / "ferromap-enigma")
    parser.add_argument("--qsm-path", type=Path, default=CACHE / "ferromap-qsm" / "qsm_7T.nii", help=QSM_URL)
    args = parser.parse_args()
    if not (args.ahba or args.enigma or args.qsm or args.all):
        parser.error("choose --ahba, --enigma, --qsm or --all")

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    built = []
    if args.ahba or args.all:
        build_ahba(args)
        built.append("ahba")
    if args.enigma or args.all:
        build_enigma(args)
        built.append("enigma")
    if (args.qsm or args.all) and build_qsm(args):
        built.append("qsm")
    write_manifest(built)


if __name__ == "__main__":
    main()
