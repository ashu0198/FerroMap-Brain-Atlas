"""Generate the frontend knowledge base for every catalog and atlas gene.

Writes frontend/public/data/atlas_gene_knowledge.json, merged by utils/loadFerroData.js
(curated integrated_gene_ferroptosis_dataset.json entries win on duplicate symbols).

Run from backend/:
  .venv/bin/python scripts/build_knowledge_base.py
"""

import argparse
import json
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BASE_DIR))

import main  # noqa: E402

DEFAULT_OUTPUT = BASE_DIR.parent / "frontend" / "public" / "data" / "atlas_gene_knowledge.json"
MAX_REGIONS = 5
MAX_PMIDS = 10


def build_entries():
    catalog = main.get_catalog()
    atlas = main.get_data()
    genes = sorted((set(catalog["symbol"]) | set(atlas["gene"])) - {""})
    entries = []
    for gene in genes:
        info = main.catalog_lookup(gene)
        rows = atlas[atlas["gene"] == gene].sort_values("z_score", ascending=False)
        categories = info["ferr_categories"] or sorted(set(rows["category"]))
        entries.append({
            "gene": gene,
            "category": "; ".join(categories),
            "pathways": info["pathways"],
            "evidence": info["evidence"],
            "confidence": info["confidence"],
            "pmids": info["pmids"][:MAX_PMIDS],
            "remarks": info["remarks"],
            "top_regions": [
                {"label": row.atlas_region, "hemisphere": row.hemisphere, "category": row.category, "region_z": round(float(row.z_score), 3)}
                for row in rows.head(MAX_REGIONS).itertuples()
            ],
            "source": "catalog",
        })
    return entries


def main_cli():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()
    entries = build_entries()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(entries, separators=(",", ":"), ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(entries)} genes to {args.output} ({args.output.stat().st_size} bytes)")


if __name__ == "__main__":
    main_cli()
