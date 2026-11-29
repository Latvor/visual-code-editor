type EdgeMetrics = {
  pathEl: SVGPathElement;
  totalLength: number;
  sourceNodeId: string;
  targetNodeId: string;
};

// --- Scoped path registry ---

const pathRegistries = new Map<string, Map<string, EdgeMetrics>>();

function getRegistry(scope: string): Map<string, EdgeMetrics> {
  let reg = pathRegistries.get(scope);
  if (!reg) {
    reg = new Map();
    pathRegistries.set(scope, reg);
  }
  return reg;
}

export function registerEdgePath(edgeId: string, pathEl: SVGPathElement, source: string, target: string, scope = "graph") {
  getRegistry(scope).set(edgeId, {
    pathEl,
    totalLength: 0, // computed lazily
    sourceNodeId: source,
    targetNodeId: target,
  });
}

function getMetricsWithLength(metrics: EdgeMetrics): EdgeMetrics {
  if (metrics.totalLength <= 0) {
    try {
      metrics.totalLength = metrics.pathEl.getTotalLength();
    } catch { /* not in DOM */ }
  }
  return metrics;
}

export function lookupPathWithLength(edgeId: string, scope: string): EdgeMetrics | undefined {
  const m = getRegistry(scope).get(edgeId);
  return m ? getMetricsWithLength(m) : undefined;
}

export function clearPathRegistry(scope = "graph") {
  pathRegistries.get(scope)?.clear();
}
