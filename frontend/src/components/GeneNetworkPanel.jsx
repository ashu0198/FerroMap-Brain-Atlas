import { useEffect, useMemo, useRef, useState } from 'react';
import { LoaderCircle, Network } from 'lucide-react';
import { GROUP_META } from '../constants';

function nodeColor(category) {
  return GROUP_META[category]?.color || GROUP_META.combined.color;
}

function isNodeVisible(nodeData, activeCategories, includeCombined) {
  const categories = Array.isArray(nodeData.categories) ? nodeData.categories : [];
  if (categories.some((category) => activeCategories.has(category))) {
    return true;
  }

  if (!categories.length || nodeData.primary_category === 'combined') {
    return includeCombined;
  }

  return false;
}

function applyNetworkState(cy, selectedGene, activeCategories, includeCombined) {
  if (!cy) return null;

  const enabled = new Set(
    Object.entries(activeCategories)
      .filter(([, isActive]) => Boolean(isActive))
      .map(([category]) => category),
  );

  cy.batch(() => {
    cy.nodes().forEach((node) => {
      const visible = isNodeVisible(node.data(), enabled, includeCombined) || node.id() === selectedGene;
      node.toggleClass('is-dimmed', !visible);
      node.toggleClass('is-selected', node.id() === selectedGene);
    });

    cy.edges().forEach((edge) => {
      const endpointsVisible = !edge.source().hasClass('is-dimmed') && !edge.target().hasClass('is-dimmed');
      const connectedToSelection = !selectedGene
        || edge.data('source') === selectedGene
        || edge.data('target') === selectedGene;

      edge.toggleClass('is-dimmed', !endpointsVisible || !connectedToSelection);
      edge.toggleClass(
        'is-selected',
        Boolean(selectedGene)
          && endpointsVisible
          && (edge.data('source') === selectedGene || edge.data('target') === selectedGene),
      );
    });
  });

  const selectedNode = selectedGene ? cy.getElementById(selectedGene) : null;
  if (selectedNode?.length) {
    selectedNode.removeClass('is-dimmed');
    selectedNode.connectedEdges().forEach((edge) => {
      if (!edge.source().hasClass('is-dimmed') && !edge.target().hasClass('is-dimmed')) {
        edge.removeClass('is-dimmed');
      }
    });
  }

  return selectedNode?.length ? selectedNode.data() : null;
}

export default function GeneNetworkPanel({
  network,
  loading,
  error,
  selectedGene,
  activeCategories,
  includeCombined,
  onGeneSelect,
}) {
  const containerRef = useRef(null);
  const cyRef = useRef(null);
  const onGeneSelectRef = useRef(onGeneSelect);
  const [hoveredGene, setHoveredGene] = useState(null);

  useEffect(() => {
    onGeneSelectRef.current = onGeneSelect;
  }, [onGeneSelect]);

  const selectedNode = useMemo(
    () => network?.nodes?.find((node) => node.data.id === selectedGene)?.data || null,
    [network, selectedGene],
  );

  useEffect(() => {
    let disposed = false;

    async function initializeNetwork() {
      if (!containerRef.current || !network?.nodes?.length) return;

      const { default: cytoscape } = await import('cytoscape');
      if (disposed) return;

      cyRef.current?.destroy();
      cyRef.current = cytoscape({
        container: containerRef.current,
        elements: [...network.nodes, ...network.edges],
        // Keeps a lone or tiny neighborhood from zooming in to giant nodes when we frame it.
        maxZoom: 2.5,
        style: [
          {
            selector: 'node',
            style: {
              'background-color': (element) => nodeColor(element.data('primary_category')),
              label: 'data(label)',
              color: '#34556d',
              'font-size': 10,
              'font-weight': 700,
              'text-valign': 'bottom',
              'text-margin-y': 8,
              'text-outline-width': 3,
              'text-outline-color': 'rgba(255,255,255,0.88)',
              width: (element) => Math.max(18, Math.min(34, 16 + Number(element.data('degree') || 0) * 1.2)),
              height: (element) => Math.max(18, Math.min(34, 16 + Number(element.data('degree') || 0) * 1.2)),
              'border-width': 1.5,
              'border-color': '#ffffff',
            },
          },
          {
            selector: 'edge',
            style: {
              'curve-style': 'bezier',
              width: (element) => Math.max(0.9, Math.min(4.2, Number(element.data('weight') || 1) / 3)),
              'line-color': 'rgba(128, 177, 209, 0.72)',
              opacity: 0.42,
            },
          },
          {
            selector: 'node.is-selected',
            style: {
              'border-width': 3,
              'border-color': '#4b96ec',
            },
          },
          {
            selector: 'edge.is-selected',
            style: {
              'line-color': '#4b96ec',
              opacity: 0.9,
            },
          },
          {
            selector: '.is-dimmed',
            style: {
              opacity: 0.12,
              'text-opacity': 0.08,
            },
          },
        ],
        layout: {
          name: 'cose',
          animate: false,
          fit: true,
          padding: 16,
          nodeRepulsion: 9000,
          idealEdgeLength: 74,
          gravity: 0.12,
          numIter: 800,
        },
      });

      const cy = cyRef.current;

      cy.on('tap', 'node', (event) => {
        onGeneSelectRef.current?.(event.target.id());
      });

      cy.on('mouseover', 'node', (event) => {
        setHoveredGene(event.target.data());
      });

      cy.on('mouseout', 'node', () => {
        setHoveredGene(null);
      });

      const selected = applyNetworkState(cy, selectedGene, activeCategories, includeCombined);
      if (selected?.id) {
        cy.fit(cy.getElementById(selected.id).closedNeighborhood(), 24);
      }
    }

    initializeNetwork().catch(() => {
      // Surface network errors through the component prop instead.
    });

    return () => {
      disposed = true;
      cyRef.current?.destroy();
      cyRef.current = null;
    };
  }, [network]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;

    const selected = applyNetworkState(cy, selectedGene, activeCategories, includeCombined);
    if (selected?.id) {
      cy.stop();
      cy.animate({
        fit: { eles: cy.getElementById(selected.id).closedNeighborhood(), padding: 24 },
        duration: 220,
      });
    }
  }, [activeCategories, includeCombined, selectedGene]);

  const activeNode = hoveredGene || selectedNode;

  return (
    <div className="network-panel">
      <div className="network-panel__surface">
        <div ref={containerRef} className="network-panel__canvas" />

        {(loading || error || !network?.nodes?.length) && (
          <div className="network-panel__message">
            {error ? (
              <span>{error}</span>
            ) : loading ? (
              <span className="network-panel__loading">
                <LoaderCircle className="spin" size={16} strokeWidth={2} />
                Building ferroptosis interaction graph...
              </span>
            ) : (
              <span>No interaction graph is available yet.</span>
            )}
          </div>
        )}
      </div>

      <div className="network-panel__meta">
        <div className="panel__heading panel__heading--compact">
          <span className="panel__icon"><Network size={16} strokeWidth={2} /></span>
          <div>
            <h2>{hoveredGene?.label || selectedGene}</h2>
            <p>
              {network?.stats?.node_count || 0} genes and {network?.stats?.edge_count || 0} interactions from local
              atlas co-enrichment.
            </p>
          </div>
        </div>

        {activeNode ? (
          <>
            <div className="chip-row">
              {(activeNode.categories?.length ? activeNode.categories : [activeNode.primary_category]).map((category) => (
                <span
                  key={`${activeNode.id}-${category}`}
                  className="category-chip"
                  style={{ '--chip-color': GROUP_META[category]?.color || GROUP_META.combined.color }}
                >
                  {GROUP_META[category]?.shortLabel || category}
                </span>
              ))}
            </div>

            <div className="network-panel__stats">
              <div className="network-stat">
                <span>Connections</span>
                <strong>{activeNode.degree || 0}</strong>
              </div>
              <div className="network-stat">
                <span>Regions</span>
                <strong>{activeNode.region_count || 0}</strong>
              </div>
            </div>

            <div className="network-panel__programs">
              {(activeNode.programs?.length && activeNode.programs.join(' • ')) || 'No curated molecular program overlaps.'}
            </div>
          </>
        ) : (
          <p className="empty-note">Hover over a node for metadata, or click one to sync it with the brain viewer.</p>
        )}
      </div>
    </div>
  );
}
