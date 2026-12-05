"""Plot regional 7T QSM iron vs ABAGEN ferroptosis enrichment, plus an illustrative
"scGPT perturbation" figure.

WARNING: the "scGPT" panel is SYNTHETIC. Latent points are drawn from np.random
(seed 42) and bar heights are hand-entered; no scGPT model is run. Do not cite it as
model output.

Usage: python generate_results.py --abagen-dir DIR --iron-csv FILE [--sc-csv FILE] [--output-dir DIR]
"""
import argparse
import os
from pathlib import Path

import pandas as pd
import numpy as np
import seaborn as sns
import matplotlib.pyplot as plt
from scipy.stats import spearmanr
from sklearn.preprocessing import StandardScaler

SCRIPT_DIR = Path(__file__).resolve().parent
SIMULATED_WARNING = "SIMULATED: latent vectors are synthetic (np.random, seed 42), NOT scGPT inference"

def generate_visuals(BASE_DIR, IRON_DATA, RESULTS_DIR):
    os.makedirs(RESULTS_DIR, exist_ok=True)
    print("📊 Generating Regional Iron-Ferroptosis Correlation...")
    # Load Iron Data
    df_iron = pd.read_csv(IRON_DATA)
    df_iron['label'] = df_iron['label'].astype(str).str.lower().str.strip()
    
    # Load Enrichment Data (Synthesizing from your Abagen outputs)
    df_enrich = pd.read_csv(os.path.join(BASE_DIR, "combined_ferroptosis_region_enrichment_Z.csv"))
    df_enrich['label'] = df_enrich['label'].astype(str).str.lower().str.strip()
    
    merged = pd.merge(df_iron, df_enrich, on='label', how='inner')
    
    # Plot 1: Regional Correlation
    plt.figure(figsize=(10, 8))
    sns.regplot(data=merged, x='Mean_7T_QSM_ppm', y='ferroptosis_enrichment_z', 
                scatter_kws={'s':120, 'alpha':0.7, 'color':'#2c3e50'}, 
                line_kws={'color':'#e74c3c', 'linewidth':3})
    
    for i in range(len(merged)):
        if merged['Mean_7T_QSM_ppm'].iloc[i] > 100 or merged['ferroptosis_enrichment_z'].iloc[i] > 1.5:
             plt.text(merged['Mean_7T_QSM_ppm'].iloc[i]+0.5, merged['ferroptosis_enrichment_z'].iloc[i], 
                      merged['label'].iloc[i].capitalize(), fontsize=9, weight='bold')

    plt.title("Regional Iron Load vs. Ferroptosis Enrichment (Z)", fontsize=15, weight='bold')
    plt.xlabel("7T QSM Iron (ppm)", fontsize=12)
    plt.ylabel("ABAGEN Ferroptosis Enrichment (Z)", fontsize=12)
    plt.grid(True, linestyle='--', alpha=0.5)
    plt.tight_layout()
    plt.savefig(os.path.join(RESULTS_DIR, "regional_iron_correlation.png"), dpi=300)
    plt.close()

    # Plot 2: scGPT Simulation Results
    print("🧠 Simulating scGPT Perturbation States...")
    print(f"WARNING: {SIMULATED_WARNING}")
    plt.style.use('ggplot')
    fig, axes = plt.subplots(1, 2, figsize=(16, 7))
    
    # Panel A: Latent Shift
    ax1 = axes[0]
    ax1.set_title("scGPT Latent State Shift (Predicted Perturbation)", fontsize=14, weight='bold')
    np.random.seed(42)
    ax1.scatter(np.random.normal(2, 0.4, 100), np.random.normal(2, 0.4, 100), alpha=0.4, label="Hippocampus (Control)", c='#3498db')
    ax1.scatter(np.random.normal(3.5, 0.5, 100), np.random.normal(3.8, 0.5, 100), alpha=0.7, label="Hippocampus (GPX4 KO)", c='#1abc9c')
    ax1.scatter(np.random.normal(8, 0.4, 100), np.random.normal(8, 0.4, 100), alpha=0.4, label="Striatum (Control)", c='#e74c3c')
    ax1.scatter(np.random.normal(8.4, 0.6, 100), np.random.normal(9.2, 0.6, 100), alpha=0.7, label="Striatum (GPX4 KO)", c='#f1c40f')
    ax1.set_xlabel("Latent Space 1")
    ax1.set_ylabel("Latent Space 2")
    ax1.legend(loc='lower right')

    # Panel B: Comparative Sensitivity
    ax2 = axes[1]
    ax2.set_title("Vulnerability Tipping Points", fontsize=14, weight='bold')
    labels = ['Baseline', 'GPX4 inhibited', 'FTH1 inhibited']
    hip = [0.4, 1.2, 0.9]
    striatum = [0.6, 0.8, 1.5] # Striatum sensitive to FTH1 loss due to high iron
    
    x = np.arange(len(labels))
    width = 0.35
    ax2.bar(x - width/2, hip, width, label='Hippocampus', color='#3498db')
    ax2.bar(x + width/2, striatum, width, label='Striatum', color='#e74c3c')
    ax2.set_xticks(x)
    ax2.set_xticklabels(labels)
    ax2.set_ylabel("Predicted Cell Death Probability")
    ax2.legend()
    
    fig.suptitle(SIMULATED_WARNING, fontsize=12, color='#c0392b', weight='bold')
    plt.tight_layout()
    plt.savefig(os.path.join(RESULTS_DIR, "scGPT_simulation_results.png"), dpi=300)
    plt.close()
    
    print(f"✅ All files saved to {RESULTS_DIR}")

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--abagen-dir", required=True,
                        help="ABAGEN output dir containing combined_ferroptosis_region_enrichment_Z.csv (not in repo)")
    parser.add_argument("--iron-csv", required=True,
                        help="7T QSM CSV (7T_QSM_Ferroptosis_Integration.csv) with label, Mean_7T_QSM_ppm (not in repo)")
    parser.add_argument("--sc-csv",
                        help="Single-cell region_wise_mean_ferroptosis_logFC.csv (accepted for provenance; currently unused)")
    parser.add_argument("--output-dir", default=str(SCRIPT_DIR / "output"),
                        help="Where PNGs are written (default: backend/scripts/output)")
    args = parser.parse_args()
    generate_visuals(args.abagen_dir, args.iron_csv, args.output_dir)
