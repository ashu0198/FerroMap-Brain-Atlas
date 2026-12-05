from io import BytesIO

import nibabel as nib
import numpy as np
import pytest
from PIL import Image
from fastapi.testclient import TestClient

import main

needs_qsm = pytest.mark.skipif(not main.QSM_PATH.exists(), reason="QSM layer data not generated yet")


@pytest.fixture(scope="module")
def client():
    with TestClient(main.app) as test_client:
        yield test_client


@pytest.fixture(autouse=True)
def isolated_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "GENE_MAP_DIR", tmp_path / "gene_maps")
    monkeypatch.setattr(main, "_gene_map_cache", {})


def test_layers_listing(client):
    body = client.get("/layers").json()
    assert [layer["id"] for layer in body["layers"]] == ["enrichment", "expression", "geneset", "iron", "atrophy"]
    assert {item["id"] for item in body["diseases"]} == {"parkinsons", "epilepsy", "schizophrenia", "bipolar", "depression"}
    assert body["expression_gene_count"] > body["stable_gene_count"] > 0
    assert body["sources"]


def test_expression_layer(client):
    body = client.get("/layer", params={"layer": "expression", "gene": "gpx4"}).json()
    # R frontal pole and R temporal pole have no AHBA samples.
    assert len(body["regions"]) == 80
    scores = np.array([region["score"] for region in body["regions"]])
    assert abs(scores.mean()) < 1e-3 and abs(scores.std() - 1) < 1e-3
    assert list(scores) == sorted(scores, reverse=True)
    assert body["low_stability_genes"] == ["GPX4"]
    assert all(len(region["centroid"]) == 3 for region in body["regions"])
    assert client.get("/layer", params={"layer": "expression", "gene": "NOTAGENE1"}).status_code == 404
    assert client.get("/layer", params={"layer": "bogus", "gene": "GPX4"}).status_code == 422


def test_geneset_layer(client):
    body = client.get("/layer", params={"layer": "geneset", "genes": "gpx4, ACSL4\nNOTAGENE1 acsl4"}).json()
    assert body["used_genes"] == ["GPX4", "ACSL4"]
    assert body["missing_genes"] == ["NOTAGENE1"]
    assert body["regions"]
    assert client.get("/layer", params={"layer": "geneset", "genes": "NOTAGENE1 NOTAGENE2"}).status_code == 400
    too_many = " ".join(f"G{i}" for i in range(main.MAX_GENESET_GENES + 1))
    assert client.get("/layer", params={"layer": "geneset", "genes": too_many}).status_code == 400


def test_atrophy_layer_scores_negative_d_high(client):
    body = client.get("/layer", params={"layer": "atrophy", "disease": "parkinsons"}).json()
    regions = body["regions"]
    assert len(regions) == 82
    assert client.get("/layer", params={"layer": "atrophy", "disease": "alzheimers"}).status_code == 404
    lowest_d = min(region["value"] for region in regions)
    assert regions[0]["value"] == lowest_d and regions[0]["score"] > 0


@needs_qsm
def test_iron_layer_pallidum_is_high(client):
    body = client.get("/layer", params={"layer": "iron"}).json()
    assert body["unit"].startswith("a.u.") and len(body["regions"]) >= 82
    assert "pallidum" in {region["label"] for region in body["regions"][:5]}


def test_layer_map_and_slice_overlay(client):
    meta = client.get("/layer-map", params={"layer": "expression", "gene": "GPX4"}).json()
    assert meta["nifti_url"] == f"/gene-map-file/{meta['map_id']}.nii.gz"
    assert (main.GENE_MAP_DIR / f"{meta['map_id']}.nii.gz").exists()
    assert meta["value_range"]["max"] > 0 > meta["value_range"]["min"]
    assert meta["layer"] == "expression" and meta["title"]
    assert client.get("/layer-map", params={"layer": "expression", "gene": "GPX4"}).json()["cached"] is True

    with_map = client.get("/mni/slice", params={"map_id": meta["map_id"], "threshold": 0})
    without_map = client.get("/mni/slice")
    assert with_map.status_code == 200 and with_map.content.startswith(b"\x89PNG")
    assert without_map.status_code == 200 and with_map.content != without_map.content
    assert client.get("/mni/slice", params={"map_id": "../main"}).status_code == 422

    # The same map drawn as the cool (iron) overlay paints blue pixels; as the warm overlay, red ones.
    def channel_dominance(response):
        rgb = np.asarray(Image.open(BytesIO(response.content)).convert("RGB")).astype(int)
        return int(((rgb[..., 2] - rgb[..., 0]) > 80).sum()), int(((rgb[..., 0] - rgb[..., 2]) > 80).sum())

    cool = client.get("/mni/slice", params={"cool_map_id": meta["map_id"], "threshold": 0})
    both = client.get("/mni/slice", params={"map_id": meta["map_id"], "cool_map_id": meta["map_id"], "threshold": 0})
    assert cool.status_code == 200 and both.status_code == 200
    assert channel_dominance(cool)[0] > 0 and channel_dominance(with_map)[1] > 0
    assert client.get("/mni/slice", params={"cool_map_id": "../main"}).status_code == 422


def test_correlations(client):
    body = client.get("/correlations", params={"gene": "GPX4"}).json()
    assert body["x"]["layer"] == "expression"
    targets = [result["target"] for result in body["results"]]
    assert targets.count("iron") == int(main.QSM_PATH.exists())
    assert sum(target.startswith("atrophy:") for target in targets) == 5
    assert all(-1 <= result["r"] <= 1 and result["n"] >= 60 for result in body["results"])
    assert client.get("/correlations", params={"genes": "GPX4 ACSL4"}).json()["x"]["layer"] == "geneset"


def surface_values(client, hemi, **params):
    response = client.get(f"/surface/values/{hemi}.func.gii", params=params)
    assert response.status_code == 200
    return nib.GiftiImage.from_bytes(response.content).darrays[0].data


def test_surface_layer(client):
    body = client.get("/surface", params={"layer": "expression", "gene": "GPX4"}).json()
    assert body["mesh_urls"] == {"lh": "/surface/mesh/lh.gii", "rh": "/surface/mesh/rh.gii"}
    assert body["value_urls"]["rh"] == "/surface/values/rh.func.gii?layer=expression&gene=GPX4"
    assert body["value_range"]["min"] < 0 < body["value_range"]["max"]

    lh = nib.GiftiImage.from_bytes(client.get(body["mesh_urls"]["lh"]).content)
    rh = nib.GiftiImage.from_bytes(client.get(body["mesh_urls"]["rh"]).content)
    lh_points, rh_points = (mesh.agg_data("NIFTI_INTENT_POINTSET") for mesh in (lh, rh))
    assert lh_points.shape == rh_points.shape == (10242, 3)
    assert lh_points[:, 0].max() < 0 < rh_points[:, 0].min()  # hemispheres side by side

    labels = main.get_surface("lh")["labels"]
    values = surface_values(client, "lh", layer="expression", gene="GPX4")
    assert values.dtype == np.float32 and values.shape == (10242,)
    assert np.all(values[labels == 0] == 0)
    assert np.count_nonzero(values[labels > 0]) > 9000
    assert values.min() >= body["value_range"]["min"] and values.max() <= body["value_range"]["max"]

    assert client.get("/surface/mesh/xx.gii").status_code == 404
    assert client.get("/surface", params={"layer": "nope"}).status_code == 422
    assert client.get("/surface", params={"layer": "enrichment"}).status_code == 400
    assert client.get("/surface", params={"layer": "expression"}).status_code == 400


def test_surface_enrichment_honours_categories(client):
    rows = main.get_data()
    table = main.get_dk_atlas()["table"]
    cortical = set(table.loc[table["structure"] == "cortex", "label"])
    rows = rows[rows["atlas_region"].isin(cortical)]
    # A gene with cortical rows in several categories, so filtering changes the painted parcels.
    counts = rows.groupby("gene")["category"].nunique()
    gene = counts[counts > 1].index[0]
    category = rows[rows["gene"] == gene]["category"].iloc[0]

    every = np.concatenate([surface_values(client, hemi, layer="enrichment", gene=gene) for hemi in ("lh", "rh")])
    single = np.concatenate([surface_values(client, hemi, layer="enrichment", gene=gene, categories=category) for hemi in ("lh", "rh")])
    assert np.count_nonzero(single) > 0 and np.all(single <= every)
    assert np.count_nonzero(single) < np.count_nonzero(every) or np.any(single < every)
    body = client.get("/surface", params={"layer": "enrichment", "gene": gene, "categories": category}).json()
    assert body["value_range"]["max"] == pytest.approx(float(single.max()))
