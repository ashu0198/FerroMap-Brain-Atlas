import gzip

import numpy as np
import pytest
from fastapi.testclient import TestClient

import main


@pytest.fixture(scope="module")
def client():
    with TestClient(main.app) as test_client:  # context manager runs the lifespan preload
        yield test_client


@pytest.fixture(autouse=True)
def isolated_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "GENE_MAP_DIR", tmp_path / "gene_maps")
    monkeypatch.setattr(main, "TEMPLATE_EXPORT_DIR", tmp_path / "templates")
    monkeypatch.setattr(main, "_gene_map_cache", {})
    monkeypatch.setattr(main, "_template_file_cache", {})


def test_atlas_rows_have_real_parcel_coordinates():
    df = main.get_data()
    assert main.REQUIRED_COLUMNS.issubset(df.columns)
    assert not ((df["x"] == 0) & (df["y"] == 0) & (df["z"] == 0)).any()
    assert set(df["hemisphere"]) <= {"L", "R"}

    centroids = df.groupby(["atlas_region", "hemisphere"])["x"].first().unstack()
    both = centroids.dropna()
    assert not both.empty
    assert (both["L"] < 0).all() and (both["R"] > 0).all()


def test_mni_to_voxel_shared_cases():
    meta = main.get_mni_image("brain_2mm")
    expected_affine = [[-2, 0, 0, 90], [0, 2, 0, -126], [0, 0, 2, -72], [0, 0, 0, 1]]
    assert np.allclose(meta["affine"], expected_affine)
    assert main.mni_to_voxel(meta, [0, 0, 0]).tolist() == [45, 63, 36]
    assert main.mni_to_voxel(meta, [10, 12, -10]).tolist() == [40, 69, 31]


def test_status_and_summary(client):
    assert client.get("/status").json()["status"] == "ready"
    summary = client.get("/summary").json()
    assert summary["atlas"]["name"] == "Desikan-Killiany"
    assert summary["sources"] and all(len(item["sha256"]) == 12 and item["rows"] > 0 for item in summary["sources"])
    assert summary["version"] == main.APP_VERSION == "1.1.0"
    assert summary["data_generated"]


def test_gene(client):
    rows = client.get("/gene", params={"name": "gpx4"}).json()
    assert rows and all(row["gene"] == "GPX4" for row in rows)
    assert all(row["atlas_source"] == main.DK_ATLAS_SOURCE for row in rows)


def test_region(client):
    response = client.get("/region", params={"name": "accumbensarea", "hemisphere": "R"})
    assert response.status_code == 200
    body = response.json()
    assert body["hemisphere"] == "R" and body["x"] > 0
    ordered = [(-gene["z_score"], gene["gene_rank"]) for gene in body["genes"]]
    assert body["genes"] and ordered == sorted(ordered)
    assert client.get("/region", params={"name": "not-a-region"}).status_code == 404


def test_region_profile(client):
    profile = client.get("/region", params={"name": "pallidum", "hemisphere": "R", "gene": "gpx4"}).json()["profile"]
    if main.QSM_PATH.exists():
        assert profile["iron"]["score"] > 0 and profile["iron"]["unit"]
    assert {row["disease"] for row in profile["atrophy"]} == {"parkinsons", "epilepsy", "schizophrenia", "bipolar", "depression"}
    assert profile["expression"]["gene"] == "GPX4" and profile["expression"]["low_stability"] is True
    assert client.get("/region", params={"name": "pallidum", "hemisphere": "R"}).json()["profile"]["expression"] is None
    # R frontal pole has no AHBA samples.
    assert client.get("/region", params={"name": "frontalpole", "hemisphere": "R", "gene": "GPX4"}).json()["profile"]["expression"] is None


def test_gene_map_file_round_trip(client):
    meta = client.get("/gene-map/GPX4", params={"smoothing_fwhm": 0}).json()
    assert meta["nifti_url"] == f"/gene-map-file/{meta['map_id']}.nii.gz"
    assert meta["value_range"]["max"] >= meta["value_range"]["min"]
    response = client.get(meta["nifti_url"])
    assert response.status_code == 200
    assert gzip.decompress(response.content)[344:348] == b"n+1\x00"  # NIfTI-1 magic
    assert client.get("/gene-map-file/..%2Fmain.nii.gz").status_code == 404


def test_templates_expose_file_url(client):
    templates = client.get("/mni/templates").json()["templates"]
    assert templates and all(item["file_url"].endswith(".nii") for item in templates)


def test_mni_slice_png(client):
    response = client.get("/mni/slice", params={"gene": "GPX4", "orientation": "axial"})
    assert response.status_code == 200
    assert response.content.startswith(b"\x89PNG")


def test_prediction_is_labelled_heuristic(client):
    body = client.get("/prediction", params={"name": "GPX4"}).json()
    assert body["method"] == "heuristic" and body["regions"]


def test_gene_map_eviction(monkeypatch):
    monkeypatch.setattr(main, "MAX_GENE_MAPS", 2)
    ids = [main.get_gene_map("GPX4", smoothing_fwhm=fwhm)["map_id"] for fwhm in (0.0, 1.0, 2.0)]
    remaining = sorted(path.name for path in main.GENE_MAP_DIR.iterdir())
    assert remaining == sorted(f"{map_id}.nii.gz" for map_id in ids[1:])
    assert ids[0] not in main._gene_map_cache
