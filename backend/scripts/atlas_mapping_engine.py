"""Build the unified ferroptosis atlas CSV from ABAGEN top-enriched-genes-per-region tables.

Legacy pipeline: maps region names to a small hardcoded MNI centroid lookup (unmapped
regions get 0,0,0 / "Unknown"). The backend now derives centroids from the bundled
Desikan-Killiany parcellation instead; this script is kept to document provenance.

Usage: python atlas_mapping_engine.py [--input-dir DIR] [--output FILE]
"""
import argparse
import os
from pathlib import Path

import pandas as pd

SCRIPT_DIR = Path(__file__).resolve().parent

# Standard MNI152 Centroids for DK and Harvard-Oxford Subcortical regions
MNI_ATLAS_LOOKUP = {
    "nucleus accumbens": {"x": 10, "y": 12, "z": -10, "atlas": "Harvard-Oxford"},
    "putamen": {"x": 25, "y": 0, "z": 0, "atlas": "Harvard-Oxford"},
    "caudate": {"x": 13, "y": 10, "z": 10, "atlas": "Harvard-Oxford"},
    "pallidum": {"x": 19, "y": -3, "z": -1, "atlas": "Harvard-Oxford"},
    "hippocampus": {"x": 25, "y": -20, "z": -20, "atlas": "DK"},
    "amygdala": {"x": 23, "y": -1, "z": -18, "atlas": "DK"},
    "thalamus": {"x": 12, "y": -18, "z": 8, "atlas": "Harvard-Oxford"},
    "entorhinal": {"x": 25, "y": -5, "z": -30, "atlas": "DK"},
    "frontalpole": {"x": 20, "y": 50, "z": -10, "atlas": "DK"},
    "temporalpole": {"x": 30, "y": 15, "z": -35, "atlas": "DK"},
    "insula": {"x": 35, "y": 5, "z": 5, "atlas": "DK"}
}

MAPPING_RULES = {
    "accumbensarea": "nucleus accumbens",
    "pallidum": "pallidum",
    "thalamusproper": "thalamus",
    "caudate": "caudate",
    "putamen": "putamen",
    "hippocampus": "hippocampus",
    "amygdala": "amygdala"
}

def run_mapping(base_path, output_path):
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    
    files = {
        "driver": "driver_top_enriched_genes_per_region.csv",
        "marker": "Marker_top_enriched_genes_per_region.csv",
        "suppressor": "suppressor_top_enriched_genes_per_region.csv",
        "combined": "combined_top_enriched_genes_per_region.csv"
    }
    
    all_data = []
    for category, fname in files.items():
        path = os.path.join(base_path, fname)
        if not os.path.exists(path): continue
        
        df = pd.read_csv(path)
        
        # Dynamically find the gene and score columns
        gene_col = [c for c in df.columns if 'Top_' in c and '_Genes' in c][0]
        score_col = [c for c in df.columns if 'Zscore' in c or 'score' in c][0]
        
        df = df.rename(columns={'Region_Name': 'raw_region', gene_col: 'genes', score_col: 'score'})
        
        for idx, row in df.iterrows():
            raw_name = str(row['raw_region']).lower().strip()
            atlas_name = MAPPING_RULES.get(raw_name, raw_name)
            coords = MNI_ATLAS_LOOKUP.get(atlas_name, {"x": 0, "y": 0, "z": 0, "atlas": "Unknown"})
            
            gene_list = str(row['genes']).split(';')
            for gene in gene_list:
                all_data.append({
                    "gene": gene.strip().upper(),
                    "category": category,
                    "z_score": row['score'],
                    "atlas_region": atlas_name,
                    "x": coords['x'], "y": coords['y'], "z": coords['z'],
                    "atlas_source": coords['atlas']
                })
    
    master_df = pd.DataFrame(all_data)
    master_df.to_csv(output_path, index=False)
    print(f"✅ Mapping Complete: {len(master_df)} entries saved to {output_path}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--input-dir", default=str(SCRIPT_DIR.parent / "data"),
                        help="Directory with *_top_enriched_genes_per_region.csv (default: backend/data)")
    parser.add_argument("--output", default=str(SCRIPT_DIR / "output" / "unified_ferroptosis_atlas.csv"),
                        help="Output CSV path (default: backend/scripts/output/unified_ferroptosis_atlas.csv)")
    args = parser.parse_args()
    run_mapping(args.input_dir, args.output)
