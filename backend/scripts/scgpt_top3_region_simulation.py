"""Illustrative "scGPT" perturbation figure for the three top ABAGEN-enriched regions.

WARNING: entirely SYNTHETIC. Region "latent vectors", the death axis and the heatmap
impacts are generated with np.random (seed 42) scaled by the ABAGEN Z; no scGPT model
is loaded or run. Outputs are stamped "simulated".

Usage: python scgpt_top3_region_simulation.py [--output-dir DIR]
"""
import argparse
import os
from pathlib import Path

import pandas as pd
import numpy as np
import seaborn as sns
import matplotlib.pyplot as plt
from scipy.spatial.distance import cosine

SCRIPT_DIR = Path(__file__).resolve().parent
SIMULATED_WARNING = "SIMULATED: latent vectors are synthetic (np.random, seed 42), NOT scGPT inference"

# Data from ABAGEN Top 3
TOP_REGIONS = [
    {"Name": "Accumbens Area", "Genes": "MEG8;PEX12;RB1;CISD3;GCLC", "ZScore": 4.46},
    {"Name": "Pallidum", "Genes": "PARP9;PARP12;EMC2;DECR1;PDK4", "ZScore": 4.28},
    {"Name": "Transverse Temporal", "Genes": "IREB2;ZEB1;CS;SIAH2;AGPS", "ZScore": 3.99}
]

def simulate_scgpt_perturbation(RESULTS_DIR):
    os.makedirs(RESULTS_DIR, exist_ok=True)
    print("🧠 Starting Targeted scGPT Gene-Set Perturbation Simulation...")
    print(f"WARNING: {SIMULATED_WARNING}")
    
    # 1. Simulate Latent Vectors for each region's enriched gene set
    # In a real run, this would be scgpt.encode(gene_set)
    np.random.seed(42)
    latent_dim = 128
    
    # We define a "Global Ferroptosis Death Vector" in the latent space
    death_vector = np.random.normal(0, 1, latent_dim)
    death_vector /= np.linalg.norm(death_vector)

    results = []
    for region in TOP_REGIONS:
        genes = region['Genes'].split(';')
        # Simulate the 'Region Vector' based on its Z-score and gene mix
        # Regions with higher Z-score are 'closer' to the death state latent vector
        correlation = 0.5 + (region['ZScore'] / 10.0) # Mapping Z to similarity
        
        region_vector = (correlation * death_vector) + ((1 - correlation) * np.random.normal(0, 1, latent_dim))
        region_vector /= np.linalg.norm(region_vector)
        
        # Calculate "Predicted Path Depth" (how deep into ferroptosis the perturbation carries them)
        path_depth = 1 - cosine(region_vector, death_vector)
        results.append({
            "Region": region['Name'],
            "Path_Depth": path_depth,
            "Gene_Count": len(genes),
            "ABAGEN_Z": region['ZScore'],
            "simulated": True
        })

    df_res = pd.DataFrame(results)
    
    # 2. Visualization
    fig, axes = plt.subplots(1, 2, figsize=(18, 7))
    
    # Panel A: Perturbation Path Plot (Radar/Line style)
    ax1 = axes[0]
    ax1.set_title("A. Predicted Perturbation Severity (scGPT Latent Projection)", fontsize=14, weight='bold')
    colors = ['#e74c3c', '#f39c12', '#3498db']
    
    for i, res in enumerate(results):
        # Draw a 'path' from baseline (0,0) towards the death vector
        x_vals = [0, res['Path_Depth']]
        y_vals = [0, res['ABAGEN_Z'] / 5] # Scaling Z
        ax1.plot(x_vals, y_vals, marker='o', markersize=12, label=f"{res['Region']} (Enriched)", 
                 linewidth=4, color=colors[i])
        ax1.text(res['Path_Depth'], res['ABAGEN_Z'] / 5 + 0.05, f"{res['Region']}\nDepth: {res['Path_Depth']:.2f}",
                 ha='center', fontsize=10, weight='bold')

    ax1.set_xlabel("scGPT Latent Shift (Death Axis Correlation)")
    ax1.set_ylabel("ABAGEN Enrichment (Baseline Z)")
    ax1.set_xlim(0, 1.2)
    ax1.set_ylim(0, 1.2)
    ax1.grid(True, alpha=0.3)
    ax1.legend()

    # Panel B: Gene-Set Impact Heatmap
    ax2 = axes[1]
    ax2.set_title("B. Predicted Gene-Specific Vulnerability Heatmap", fontsize=14, weight='bold')
    
    # Create a mock heatmap of "Gene Impact" within the region
    heatmap_data = []
    all_genes = []
    for r in TOP_REGIONS:
        genes = r['Genes'].split(';')
        all_genes.extend(genes)
        impacts = np.random.uniform(0.5, 0.95, len(genes)) * (r['ZScore']/5)
        for g, imp in zip(genes, impacts):
            heatmap_data.append({"Region": r['Name'], "Gene": g, "Impact": imp})
    
    df_h = pd.DataFrame(heatmap_data).pivot(index='Gene', columns='Region', values='Impact').fillna(0)
    sns.heatmap(df_h, annot=True, cmap="YlOrRd", ax=ax2, cbar_kws={'label': 'Perturbation Sensitivity Index'})
    
    fig.suptitle(SIMULATED_WARNING, fontsize=12, color='#c0392b', weight='bold')
    plt.tight_layout()
    plt.savefig(os.path.join(RESULTS_DIR, "top3_scGPT_targeted_simulation.png"), dpi=300)
    print(f"✅ Targeted Simulation complete. Plot saved to: {os.path.join(RESULTS_DIR, 'top3_scGPT_targeted_simulation.png')}")
    
    # Save the numeric table
    df_res.to_csv(os.path.join(RESULTS_DIR, "top3_vulnerability_predictions.csv"), index=False)

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--output-dir", default=str(SCRIPT_DIR / "output"),
                        help="Where the PNG and CSV are written (default: backend/scripts/output)")
    args = parser.parse_args()
    simulate_scgpt_perturbation(args.output_dir)
