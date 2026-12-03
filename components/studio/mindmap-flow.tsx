"use client";

import { useMemo, useState } from "react";
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import t from "./studio.module.css";

export type MindMapCitation = {
  n: number;
  title: string;
  locator?: string;
};

export type MindMapInput = {
  root: string;
  branches: {
    name: string;
    tag?: string;
    citation?: number | null;
    children: { label: string; detail?: string; citation?: number | null }[];
  }[];
};

type CustomNodeData = {
  label: string;
  tag?: string;
  detail?: string;
  citation?: number | null;
  level: "root" | "branch" | "leaf";
};

function MindMapNodeCard({ data }: NodeProps<Node<CustomNodeData>>) {
  return (
    <div className={t.rfNodeCard} data-level={data.level}>
      {data.level !== "root" && <Handle type="target" position={Position.Left} className={t.rfHandle} />}
      <div className={t.rfNodeTitle}>{data.label}</div>
      {(data.tag || data.citation) && (
        <div className={t.rfNodeMeta}>
          {data.tag && <span className={t.mapTag}>{data.tag}</span>}
          {data.citation && <span className={t.rfNodeCite}>[{data.citation}]</span>}
        </div>
      )}
      {data.level !== "leaf" && <Handle type="source" position={Position.Right} className={t.rfHandle} />}
    </div>
  );
}

const NODE_TYPES = { mindNode: MindMapNodeCard };

export function MindMapFlow({
  content,
  citations = [],
  onOpenCitation,
}: {
  content: MindMapInput;
  citations?: MindMapCitation[];
  onOpenCitation?: (n: number) => void;
}) {
  const [selectedNode, setSelectedNode] = useState<CustomNodeData | null>(null);

  const { nodes, edges } = useMemo(() => {
    const builtNodes: Node<CustomNodeData>[] = [];
    const builtEdges: Edge[] = [];
    const leafStepY = 68;

    let cursorY = 0;
    const branchPositions: { id: string; y: number }[] = [];

    content.branches.forEach((branch, bIdx) => {
      const branchId = `b-${bIdx}`;
      const childCount = Math.max(1, branch.children.length);
      const startY = cursorY;

      branch.children.forEach((child, cIdx) => {
        const leafId = `b-${bIdx}-c-${cIdx}`;
        const y = cursorY;
        cursorY += leafStepY;
        builtNodes.push({
          id: leafId,
          type: "mindNode",
          position: { x: 470, y },
          data: {
            label: child.label,
            detail: child.detail,
            citation: child.citation ?? branch.citation,
            level: "leaf",
          },
        });
        builtEdges.push({
          id: `e-${branchId}-${leafId}`,
          source: branchId,
          target: leafId,
          type: "smoothstep",
          style: { stroke: "#9fb5ce", strokeWidth: 1.5 },
        });
      });

      const branchCenterY = startY + ((childCount - 1) * leafStepY) / 2;
      branchPositions.push({ id: branchId, y: branchCenterY });
      builtNodes.push({
        id: branchId,
        type: "mindNode",
        position: { x: 235, y: branchCenterY },
        data: {
          label: branch.name,
          tag: branch.tag,
          citation: branch.citation,
          level: "branch",
        },
      });
      builtEdges.push({
        id: `e-root-${branchId}`,
        source: "root",
        target: branchId,
        type: "smoothstep",
        style: { stroke: "#0c6655", strokeWidth: 2 },
      });

      cursorY += 20;
    });

    const minY = branchPositions[0]?.y ?? 0;
    const maxY = branchPositions[branchPositions.length - 1]?.y ?? 0;
    const rootY = (minY + maxY) / 2;

    builtNodes.unshift({
      id: "root",
      type: "mindNode",
      position: { x: 0, y: rootY },
      data: {
        label: content.root,
        level: "root",
      },
    });

    return { nodes: builtNodes, edges: builtEdges };
  }, [content]);

  const activeCitation = selectedNode?.citation
    ? citations.find((c) => c.n === selectedNode.citation)
    : undefined;

  return (
    <div className={t.rfShell}>
      <div className={t.rfCanvas}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          minZoom={0.35}
          maxZoom={1.6}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_evt, node) => setSelectedNode(node.data)}
        >
          <Background color="#dbe4ef" gap={18} size={1} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <div className={t.rfInspector}>
        {selectedNode ? (
          <>
            <div className={t.rfInspectorHead}>
              <strong>{selectedNode.label}</strong>
              {selectedNode.citation && (
                <button
                  type="button"
                  className={t.citeChip}
                  title={activeCitation?.title || `引文 [${selectedNode.citation}]`}
                  onClick={() => onOpenCitation?.(selectedNode.citation!)}
                >
                  [{selectedNode.citation}]
                </button>
              )}
            </div>
            <p className={t.rfInspectorBody}>
              {selectedNode.detail || (selectedNode.tag ? `分组标签：${selectedNode.tag}` : "点击画布节点可查看详情，拖拽或滚轮可自由缩放。")}
            </p>
          </>
        ) : (
          <p className={t.rfInspectorBody}>点击任意脑图节点查看详细依据与出处，支持鼠标拖拽与滚轮缩放。</p>
        )}
      </div>
    </div>
  );
}
