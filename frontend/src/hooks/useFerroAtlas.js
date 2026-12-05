import { useEffect, useRef, useState } from 'react';
import { API_BASE } from '../constants';

export async function readJson(path, signal) {
  const response = await fetch(path, { signal });
  if (!response.ok) {
    throw new Error(`Request failed: ${path}`);
  }
  return response.json();
}

export function useFerroAtlas(selectedGene, options = {}) {
  const {
    templateId = 'brain_2mm',
    categories = [],
    smoothingFwhm = 6,
    enableGeneMap = true,
  } = options;

  const [summary, setSummary] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [groups, setGroups] = useState({});
  const [geneCategories, setGeneCategories] = useState({});
  const [regions, setRegions] = useState([]);
  const [metadataLoading, setMetadataLoading] = useState(true);
  const [geneRows, setGeneRows] = useState([]);
  const [geneDetails, setGeneDetails] = useState(null);
  const [geneLoading, setGeneLoading] = useState(true);
  const [geneMap, setGeneMap] = useState(null);
  const [geneMapLoading, setGeneMapLoading] = useState(false);
  const [geneMapError, setGeneMapError] = useState('');
  const [network, setNetwork] = useState(null);
  const [networkLoading, setNetworkLoading] = useState(true);
  const [networkError, setNetworkError] = useState('');
  const [error, setError] = useState('');

  const geneRowsCacheRef = useRef(new Map());
  const geneDetailsCacheRef = useRef(new Map());
  const geneMapCacheRef = useRef(new Map());
  const networkCacheRef = useRef(null);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    async function loadMetadata() {
      setMetadataLoading(true);
      setError('');

      try {
        const [summaryData, regionData, templateData, groupData] = await Promise.all([
          readJson(`${API_BASE}/summary`, controller.signal),
          readJson(`${API_BASE}/regions`, controller.signal),
          readJson(`${API_BASE}/mni/templates`, controller.signal),
          readJson(`${API_BASE}/catalog/groups`, controller.signal),
        ]);

        if (!active) return;

        setSummary(summaryData);
        setRegions(regionData);
        setTemplates(templateData.templates || []);
        setGroups(groupData.groups || {});
        setGeneCategories(groupData.gene_categories || {});
      } catch (loadError) {
        if (loadError.name === 'AbortError') return;
        if (!active) return;
        setError(loadError.message || 'Could not load atlas metadata.');
      } finally {
        if (active) {
          setMetadataLoading(false);
        }
      }
    }

    loadMetadata();

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const cleanGene = String(selectedGene || '').trim().toUpperCase();
    if (!cleanGene) {
      setGeneRows([]);
      setGeneDetails(null);
      setGeneLoading(false);
      return undefined;
    }

    let active = true;
    const controller = new AbortController();

    async function loadGene() {
      setGeneLoading(true);
      setError('');

      const cachedRows = geneRowsCacheRef.current.get(cleanGene);
      const cachedDetails = geneDetailsCacheRef.current.get(cleanGene);
      if (cachedRows && cachedDetails) {
        setGeneRows(cachedRows);
        setGeneDetails(cachedDetails);
        setGeneLoading(false);
        return;
      }

      try {
        const params = new URLSearchParams({ name: cleanGene });
        const [rows, details] = await Promise.all([
          readJson(`${API_BASE}/gene?${params.toString()}`, controller.signal),
          readJson(`${API_BASE}/gene/details?${params.toString()}`, controller.signal),
        ]);

        if (!active) return;

        setGeneRows(rows || []);
        setGeneDetails(details || null);
        geneRowsCacheRef.current.set(cleanGene, rows || []);
        geneDetailsCacheRef.current.set(cleanGene, details || null);
      } catch (loadError) {
        if (loadError.name === 'AbortError') return;
        if (!active) return;
        setGeneRows([]);
        setGeneDetails(null);
        setError(loadError.message || `Could not load expression data for ${cleanGene}.`);
      } finally {
        if (active) {
          setGeneLoading(false);
        }
      }
    }

    loadGene();

    return () => {
      active = false;
      controller.abort();
    };
  }, [selectedGene]);

  useEffect(() => {
    if (networkCacheRef.current) {
      setNetwork(networkCacheRef.current);
      setNetworkLoading(false);
      return undefined;
    }

    let active = true;
    const controller = new AbortController();

    async function loadNetwork() {
      setNetworkLoading(true);
      setNetworkError('');

      try {
        const payload = await readJson(`${API_BASE}/network`, controller.signal);
        if (!active) return;
        networkCacheRef.current = payload;
        setNetwork(payload);
      } catch (loadError) {
        if (loadError.name === 'AbortError') return;
        if (!active) return;
        setNetwork(null);
        setNetworkError(loadError.message || 'The interaction network could not be loaded.');
      } finally {
        if (active) {
          setNetworkLoading(false);
        }
      }
    }

    loadNetwork();

    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const cleanGene = String(selectedGene || '').trim().toUpperCase();
    if (!cleanGene || !enableGeneMap) {
      setGeneMap(null);
      setGeneMapLoading(false);
      setGeneMapError('');
      return undefined;
    }

    const cleanCategories = [...categories].filter(Boolean).sort();
    const cacheKey = [cleanGene, templateId, cleanCategories.join(','), String(Number(smoothingFwhm) || 0)].join('|');
    const cachedMap = geneMapCacheRef.current.get(cacheKey);
    if (cachedMap) {
      setGeneMap(cachedMap);
      setGeneMapLoading(false);
      setGeneMapError('');
      return undefined;
    }

    let active = true;
    const controller = new AbortController();

    async function loadGeneMap() {
      setGeneMapLoading(true);
      setGeneMapError('');

      try {
        const params = new URLSearchParams({
          template: templateId,
          smoothing_fwhm: String(Number(smoothingFwhm) || 0),
        });
        if (cleanCategories.length) {
          params.set('categories', cleanCategories.join(','));
        }

        const payload = await readJson(
          `${API_BASE}/gene-map/${encodeURIComponent(cleanGene)}?${params.toString()}`,
          controller.signal,
        );
        if (!active) return;

        setGeneMap(payload);
        geneMapCacheRef.current.set(cacheKey, payload);
      } catch (loadError) {
        if (loadError.name === 'AbortError') return;
        if (!active) return;
        setGeneMap(null);
        setGeneMapError(loadError.message || `No continuous map is available for ${cleanGene}.`);
      } finally {
        if (active) {
          setGeneMapLoading(false);
        }
      }
    }

    loadGeneMap();

    return () => {
      active = false;
      controller.abort();
    };
  }, [categories, enableGeneMap, selectedGene, smoothingFwhm, templateId]);

  return {
    summary,
    templates,
    groups,
    geneCategories,
    regions,
    metadataLoading,
    geneRows,
    geneDetails,
    geneLoading,
    geneMap,
    geneMapLoading,
    geneMapError,
    network,
    networkLoading,
    networkError,
    error,
  };
}
