import { useMemo, useState } from "react";
import { ArrowRight, Network, Play, Sparkles } from "lucide-react";
import type { GraphEdgeItem, GraphNodeItem } from "../types/api";

interface Props {
  nodes: GraphNodeItem[];
  edges: GraphEdgeItem[];
  analyzing: boolean;
  hasDocuments: boolean;
  onRunAnalysis: () => void;
}

const TYPE_COLORS: Record<string, string> = {
  component: "#6366f1",
  process: "#06b6d4",
  policy: "#f59e0b",
  role: "#10b981",
  data: "#ec4899",
  skill: "#8b5cf6",
  entity: "#64748b",
};

export function SystemMapView({
  nodes,
  edges,
  analyzing,
  hasDocuments,
  onRunAnalysis,
}: Props) {
  const [selectedNode, setSelectedNode] = useState<GraphNodeItem | null>(null);

  const layout = useMemo(() => {
    const count = Math.max(nodes.length, 1);
    const width = 760;
    const height = 440;
    const cx = width / 2;
    const cy = height / 2;
    const rx = Math.min(280, 120 + count * 10);
    const ry = Math.min(165, 90 + count * 6);

    const positions = new Map<string, { x: number; y: number }>();
    nodes.forEach((n, idx) => {
      const angle = (2 * Math.PI * idx) / count - Math.PI / 2;
      positions.set(n.name.toLowerCase(), {
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle),
      });
    });
    return { width, height, positions };
  }, [nodes]);

  const connectedEdges = useMemo(() => {
    if (!selectedNode) return edges;
    const key = selectedNode.name.toLowerCase();
    return edges.filter(
      (e) =>
        e.source_node.toLowerCase() === key ||
        e.target_node.toLowerCase() === key
    );
  }, [edges, selectedNode]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Network className="h-4 w-4 text-indigo-400" />
            Extracted Entity & Dependency Map
          </h3>
          <p className="mt-0.5 text-xs text-slate-400">
            {nodes.length} entities · {edges.length} relationships extracted from ChromaDB chunks
          </p>
        </div>
        <button
          onClick={onRunAnalysis}
          disabled={analyzing || !hasDocuments}
          className="flex items-center gap-2 rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {analyzing ? (
            <>
              <Sparkles className="h-3.5 w-3.5 animate-spin" />
              Analyzing & Verifying Gaps...
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" />
              Run BlindSpot Analysis
            </>
          )}
        </button>
      </div>

      {nodes.length === 0 ? (
        <div className="flex h-72 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/30 text-center">
          <Network className="mb-2 h-9 w-9 text-slate-600" />
          <p className="text-sm font-medium text-slate-300">
            No dependency graph extracted yet
          </p>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Click <strong>Run BlindSpot Analysis</strong> above to extract entities, map dependencies, and verify missing knowledge across your uploaded documents.
          </p>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-3">
          {/* Interactive SVG Graph */}
          <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-950 p-3 lg:col-span-2">
            <svg
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="h-[420px] w-full"
            >
              <defs>
                <marker
                  id="arrowhead"
                  markerWidth="8"
                  markerHeight="6"
                  refX="18"
                  refY="3"
                  orient="auto"
                >
                  <polygon points="0 0, 8 3, 0 6" fill="#475569" />
                </marker>
              </defs>

              {edges.map((edge) => {
                const src = layout.positions.get(edge.source_node.toLowerCase());
                const tgt = layout.positions.get(edge.target_node.toLowerCase());
                if (!src || !tgt) return null;
                const isHighlighted =
                  !selectedNode ||
                  edge.source_node.toLowerCase() ===
                    selectedNode.name.toLowerCase() ||
                  edge.target_node.toLowerCase() ===
                    selectedNode.name.toLowerCase();
                return (
                  <g key={edge.id} opacity={isHighlighted ? 0.9 : 0.18}>
                    <line
                      x1={src.x}
                      y1={src.y}
                      x2={tgt.x}
                      y2={tgt.y}
                      stroke="#475569"
                      strokeWidth={1.5}
                      markerEnd="url(#arrowhead)"
                    />
                  </g>
                );
              })}

              {nodes.map((node) => {
                const pos = layout.positions.get(node.name.toLowerCase());
                if (!pos) return null;
                const color = TYPE_COLORS[node.node_type] || TYPE_COLORS.entity;
                const isSelected = selectedNode?.id === node.id;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    onClick={() =>
                      setSelectedNode((prev) =>
                        prev?.id === node.id ? null : node
                      )
                    }
                    className="cursor-pointer"
                  >
                    <circle
                      r={isSelected ? 17 : 13}
                      fill={color}
                      fillOpacity={0.22}
                      stroke={color}
                      strokeWidth={isSelected ? 2.5 : 1.5}
                    />
                    <text
                      y={25}
                      textAnchor="middle"
                      className="fill-slate-200 text-[10px] font-medium"
                    >
                      {node.name.length > 20
                        ? `${node.name.slice(0, 18)}…`
                        : node.name}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Node & Edge Inspector */}
          <div className="flex flex-col space-y-3 rounded-xl border border-slate-800 bg-slate-900/50 p-4">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                {selectedNode ? "Selected Entity" : "All Relationships"}
              </h4>
              {selectedNode && (
                <button
                  onClick={() => setSelectedNode(null)}
                  className="text-[11px] text-indigo-400 hover:underline"
                >
                  Clear filter
                </button>
              )}
            </div>

            {selectedNode && (
              <div className="rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">
                    {selectedNode.name}
                  </span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300">
                    {selectedNode.node_type}
                  </span>
                </div>
                {selectedNode.description && (
                  <p className="mt-1.5 text-slate-400">
                    {selectedNode.description}
                  </p>
                )}
              </div>
            )}

            <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {connectedEdges.map((e) => (
                <div
                  key={e.id}
                  className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-200">
                    <span>{e.source_node}</span>
                    <ArrowRight className="h-3 w-3 text-indigo-400" />
                    <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-[10px] text-indigo-300">
                      {e.relation}
                    </span>
                    <ArrowRight className="h-3 w-3 text-indigo-400" />
                    <span>{e.target_node}</span>
                  </div>
                  {e.evidence && (
                    <p className="mt-1 text-[11px] text-slate-400">
                      {e.evidence}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
