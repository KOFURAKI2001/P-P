import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  GitBranch,
  Minus,
  Network,
  Plus,
  Search,
  Table2,
  X,
} from 'lucide-react';
import type { GameScene } from '../types';
import {
  buildTransitionSummary,
  type TransitionSource,
} from '../utils/sceneTransitions';

interface TransitionGraphModalProps {
  open: boolean;
  scenes: GameScene[];
  activeSceneId: string;
  onClose: () => void;
  onSelectScene: (sceneId: string) => void;
  onToggleManualLink: (sourceSceneId: string, targetSceneId: string, enabled: boolean) => void;
}

const SOURCE_STYLE: Record<TransitionSource, { label: string; color: string }> = {
  button: { label: 'จากปุ่ม', color: 'text-[#38BDF8] border-[#38BDF8]/35 bg-[#38BDF8]/10' },
  manual: { label: 'เพิ่มเอง', color: 'text-[#34D399] border-[#34D399]/35 bg-[#34D399]/10' },
  both: { label: 'ปุ่ม+เอง', color: 'text-[#F5A524] border-[#F5A524]/35 bg-[#F5A524]/10' },
};

const NODE_HALF_W = 62;
const NODE_HALF_H = 22;
const EDGE_HALF_W = NODE_HALF_W + 3;
const EDGE_HALF_H = NODE_HALF_H + 3;

function rectEdgePoint(
  cx: number,
  cy: number,
  tx: number,
  ty: number,
  hw: number,
  hh: number
): { x: number; y: number } {
  const dx = tx - cx;
  const dy = ty - cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-3) return { x: cx, y: cy };
  const ux = dx / dist;
  const uy = dy / dist;
  const scaleX = Math.abs(ux) > 1e-6 ? hw / Math.abs(ux) : Infinity;
  const scaleY = Math.abs(uy) > 1e-6 ? hh / Math.abs(uy) : Infinity;
  const t = Math.min(scaleX, scaleY, dist * 0.45);
  return { x: cx + ux * t, y: cy + uy * t };
}

export function TransitionGraphModal({
  open,
  scenes,
  activeSceneId,
  onClose,
  onSelectScene,
  onToggleManualLink,
}: TransitionGraphModalProps) {
  const [tab, setTab] = useState<'table' | 'map'>('map');
  const [query, setQuery] = useState('');
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [pickerQuery, setPickerQuery] = useState('');
  const [focusedMapId, setFocusedMapId] = useState<string>(activeSceneId);
  const [zoom, setZoom] = useState(1);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setFocusedMapId(activeSceneId || scenes[0]?.id || '');
      setEditingSourceId(null);
    }
    wasOpenRef.current = open;
  }, [open, activeSceneId, scenes]);

  const summaries = useMemo(() => buildTransitionSummary(scenes), [scenes]);

  const filteredSummaries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return summaries;
    return summaries.filter(
      (s) =>
        s.sceneName.toLowerCase().includes(q) ||
        s.outgoing.some((o) => o.targetName.toLowerCase().includes(q))
    );
  }, [summaries, query]);

  const stats = useMemo(() => {
    let edges = 0;
    let orphans = 0;
    let deadEnds = 0;
    for (const s of summaries) {
      edges += s.outgoing.length;
      if (s.isOrphan) orphans++;
      if (s.isDeadEnd) deadEnds++;
    }
    const avgChecked =
      summaries.length > 0 ? (edges / summaries.length + 1).toFixed(1) : '0';
    return { total: summaries.length, edges, orphans, deadEnds, avgChecked };
  }, [summaries]);

  // Visual node-link layout: radial ring for overview (<= 24 nodes) or focused ego-graph for larger sets
  const graphLayout = useMemo(() => {
    const W = 820;
    const H = 480;
    const cx = W / 2;
    const cy = H / 2;

    if (summaries.length === 0) {
      return { width: W, height: H, nodes: [], edges: [], isEgo: false };
    }

    const useEgo = summaries.length > 20;
    const focusSummary =
      summaries.find((s) => s.sceneId === focusedMapId) ?? summaries[0];

    let visibleIds = new Set<string>();
    if (useEgo && focusSummary) {
      visibleIds.add(focusSummary.sceneId);
      for (const o of focusSummary.outgoing) visibleIds.add(o.targetId);
      for (const i of focusSummary.incoming) visibleIds.add(i.sourceId);
    } else {
      for (const s of summaries) visibleIds.add(s.sceneId);
    }

    const posMap = new Map<string, { x: number; y: number }>();
    if (useEgo && focusSummary) {
      posMap.set(focusSummary.sceneId, { x: cx, y: cy });
      const incomingOnly = focusSummary.incoming
        .map((i) => i.sourceId)
        .filter((id) => id !== focusSummary.sceneId);
      const outgoingOnly = focusSummary.outgoing
        .map((o) => o.targetId)
        .filter((id) => id !== focusSummary.sceneId);
      const bothSet = new Set(incomingOnly.filter((id) => outgoingOnly.includes(id)));
      const leftIds = Array.from(new Set(incomingOnly.filter((id) => !bothSet.has(id))));
      const rightIds = Array.from(new Set(outgoingOnly));

      const placeColumn = (ids: string[], x: number) => {
        const count = ids.length;
        if (count === 0) return;
        const maxSpan = Math.min(390, Math.max(120, count * 62));
        ids.forEach((id, idx) => {
          const y =
            count === 1 ? cy : cy - maxSpan / 2 + (idx / (count - 1)) * maxSpan;
          posMap.set(id, { x, y });
        });
      };
      placeColumn(leftIds, 130);
      placeColumn(rightIds, W - 130);
    } else {
      const rx = Math.min(315, Math.max(140, summaries.length * 26));
      const ry = Math.min(185, Math.max(115, summaries.length * 16));
      summaries.forEach((s, idx) => {
        const angle = (idx / summaries.length) * Math.PI * 2 - Math.PI / 2;
        posMap.set(s.sceneId, {
          x: cx + Math.cos(angle) * rx,
          y: cy + Math.sin(angle) * ry,
        });
      });
    }

    const nodes = summaries
      .filter((s) => visibleIds.has(s.sceneId) && posMap.has(s.sceneId))
      .map((s) => {
        const pos = posMap.get(s.sceneId)!;
        return { summary: s, x: pos.x, y: pos.y };
      });

    const edges: Array<{
      key: string;
      fromId: string;
      toId: string;
      fromName: string;
      toName: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      source: TransitionSource;
      highlighted: boolean;
    }> = [];

    for (const s of summaries) {
      if (!posMap.has(s.sceneId)) continue;
      for (const o of s.outgoing) {
        if (!posMap.has(o.targetId)) continue;
        if (useEgo && s.sceneId !== focusSummary.sceneId && o.targetId !== focusSummary.sceneId) {
          continue;
        }
        const p1 = posMap.get(s.sceneId)!;
        const p2 = posMap.get(o.targetId)!;
        edges.push({
          key: `${s.sceneId}->${o.targetId}`,
          fromId: s.sceneId,
          toId: o.targetId,
          fromName: s.sceneName,
          toName: o.targetName,
          x1: p1.x,
          y1: p1.y,
          x2: p2.x,
          y2: p2.y,
          source: o.source,
          highlighted:
            s.sceneId === focusSummary?.sceneId || o.targetId === focusSummary?.sceneId,
        });
      }
    }

    return { width: W, height: H, nodes, edges, isEgo: useEgo };
  }, [summaries, focusedMapId]);

  const focusedSummary = useMemo(
    () => summaries.find((s) => s.sceneId === focusedMapId) ?? summaries[0] ?? null,
    [summaries, focusedMapId]
  );

  const editingScene = useMemo(
    () => scenes.find((s) => s.id === editingSourceId) ?? null,
    [scenes, editingSourceId]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="flex h-[min(86vh,720px)] w-full max-w-[1040px] flex-col overflow-hidden rounded-xl border border-white/12 bg-[#0F131B] shadow-2xl">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <GitBranch className="h-4.5 w-4.5 text-[#38BDF8]" />
            <div>
              <h2 className="text-sm font-semibold text-white">ตารางและแผนผังความเชื่อมโยงหน้าจอ</h2>
              <p className="text-[11px] text-[#8E99AD] tabular-nums">
                {stats.total} หน้า · {stats.edges} เส้นเชื่อม · เฉลี่ยตรวจ ~{stats.avgChecked} หน้า/รอบ
                {stats.orphans > 0 ? ` · ไม่มีทางเข้า ${stats.orphans}` : ''}
                {stats.deadEnds > 0 ? ` · ไม่มีทางออก ${stats.deadEnds}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex rounded-md border border-white/10 bg-[#090C12] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setTab('map')}
                className={`flex items-center gap-1.5 rounded px-2.5 py-1 transition ${
                  tab === 'map'
                    ? 'bg-[#1D2534] text-white'
                    : 'text-[#8E99AD] hover:text-white'
                }`}
              >
                <Network className="h-3.5 w-3.5" />
                แผนผังภาพรวม
              </button>
              <button
                type="button"
                onClick={() => setTab('table')}
                className={`flex items-center gap-1.5 rounded px-2.5 py-1 transition ${
                  tab === 'table'
                    ? 'bg-[#1D2534] text-white'
                    : 'text-[#8E99AD] hover:text-white'
                }`}
              >
                <Table2 className="h-3.5 w-3.5" />
                ตารางรวม
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="ปิดหน้าต่าง"
              className="rounded-md p-1.5 text-[#8E99AD] hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        {tab === 'map' ? (
          <div className="flex flex-1 flex-col overflow-hidden md:flex-row">
            {/* Visual canvas */}
            <div className="relative flex flex-1 flex-col overflow-hidden bg-[#090C12]">
              <div className="flex items-center justify-between border-b border-white/[0.06] px-4 py-2 text-[11px] text-[#8E99AD]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 bg-[#38BDF8]" />
                    เชื่อมจากปุ่ม
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 border-t border-dashed border-[#34D399]" />
                    เพิ่มเอง
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 bg-[#F5A524]" />
                    ปุ่ม + เพิ่มเอง
                  </span>
                  {graphLayout.isEgo && (
                    <span className="text-[#F5A524]">
                      แสดงรอบหน้าที่เลือก (โปรไฟล์มีเกิน 20 หน้า)
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.15).toFixed(2))))}
                    aria-label="ย่อ"
                    className="rounded border border-white/10 p-1 text-[#9AA6BA] hover:text-white"
                  >
                    <Minus className="h-3 w-3" />
                  </button>
                  <span className="w-10 text-center tabular-nums text-[11px]">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(1.6, Number((z + 0.15).toFixed(2))))}
                    aria-label="ขยาย"
                    className="rounded border border-white/10 p-1 text-[#9AA6BA] hover:text-white"
                  >
                    <Plus className="h-3 w-3" />
                  </button>
                </div>
              </div>

              <div className="flex flex-1 items-center justify-center overflow-auto p-3">
                <svg
                  viewBox={`0 0 ${graphLayout.width} ${graphLayout.height}`}
                  style={{ width: `${Math.round(graphLayout.width * zoom)}px`, maxWidth: 'none' }}
                  className="select-none"
                >
                  <defs>
                    <marker
                      id="arr-btn"
                      markerWidth="9"
                      markerHeight="7"
                      refX="8"
                      refY="3.5"
                      orient="auto"
                      markerUnits="userSpaceOnUse"
                    >
                      <path d="M0,0 L9,3.5 L0,7 Z" fill="#38BDF8" />
                    </marker>
                    <marker
                      id="arr-man"
                      markerWidth="9"
                      markerHeight="7"
                      refX="8"
                      refY="3.5"
                      orient="auto"
                      markerUnits="userSpaceOnUse"
                    >
                      <path d="M0,0 L9,3.5 L0,7 Z" fill="#34D399" />
                    </marker>
                    <marker
                      id="arr-both"
                      markerWidth="9"
                      markerHeight="7"
                      refX="8"
                      refY="3.5"
                      orient="auto"
                      markerUnits="userSpaceOnUse"
                    >
                      <path d="M0,0 L9,3.5 L0,7 Z" fill="#F5A524" />
                    </marker>
                  </defs>

                  {/* Edges */}
                  {graphLayout.edges.map((e) => {
                    const start = rectEdgePoint(e.x1, e.y1, e.x2, e.y2, EDGE_HALF_W, EDGE_HALF_H);
                    const end = rectEdgePoint(e.x2, e.y2, e.x1, e.y1, EDGE_HALF_W, EDGE_HALF_H);
                    const dx = end.x - start.x;
                    const dy = end.y - start.y;
                    const dist = Math.hypot(dx, dy) || 1;
                    // Curve outward along perpendicular normal so bidirectional links separate cleanly
                    const nx = -dy / dist;
                    const ny = dx / dist;
                    const curve = Math.min(20, dist * 0.14);
                    const qx = (start.x + end.x) / 2 + nx * curve;
                    const qy = (start.y + end.y) / 2 + ny * curve;
                    const stroke =
                      e.source === 'both'
                        ? '#F5A524'
                        : e.source === 'button'
                          ? '#38BDF8'
                          : '#34D399';
                    const marker =
                      e.source === 'both'
                        ? 'url(#arr-both)'
                        : e.source === 'button'
                          ? 'url(#arr-btn)'
                          : 'url(#arr-man)';

                    return (
                      <path
                        key={e.key}
                        d={`M ${start.x.toFixed(1)} ${start.y.toFixed(1)} Q ${qx.toFixed(1)} ${qy.toFixed(1)} ${end.x.toFixed(1)} ${end.y.toFixed(1)}`}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={e.highlighted ? 2.1 : 1.35}
                        strokeDasharray={e.source === 'manual' ? '6 4' : undefined}
                        strokeOpacity={e.highlighted ? 0.95 : 0.42}
                        markerEnd={marker}
                      >
                        <title>{`${e.fromName} → ${e.toName} (${SOURCE_STYLE[e.source].label})`}</title>
                      </path>
                    );
                  })}

                  {/* Nodes */}
                  {graphLayout.nodes.map(({ summary, x, y }) => {
                    const isFocus = summary.sceneId === focusedSummary?.sceneId;
                    const isActive = summary.sceneId === activeSceneId;
                    const label =
                      summary.sceneName.length > 14
                        ? `${summary.sceneName.slice(0, 13)}…`
                        : summary.sceneName;
                    return (
                      <g
                        key={summary.sceneId}
                        transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)})`}
                        onClick={() => setFocusedMapId(summary.sceneId)}
                        className="cursor-pointer"
                      >
                        <rect
                          x={-62}
                          y={-22}
                          width={124}
                          height={44}
                          rx={8}
                          fill={isFocus ? '#1B2A40' : '#141923'}
                          stroke={
                            isFocus
                              ? '#38BDF8'
                              : isActive
                                ? '#F5A524'
                                : summary.isDeadEnd
                                  ? 'rgba(248,113,113,0.45)'
                                  : 'rgba(255,255,255,0.16)'
                          }
                          strokeWidth={isFocus ? 2 : 1}
                        />
                        <text
                          y={-3}
                          textAnchor="middle"
                          fill="#F1F4F9"
                          fontSize={11}
                          fontWeight={isFocus ? 700 : 500}
                        >
                          {label}
                        </text>
                        <text
                          y={13}
                          textAnchor="middle"
                          fill="#8E99AD"
                          fontSize={9.5}
                        >
                          เข้า {summary.incoming.length} · ออก {summary.outgoing.length}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Right focused node summary */}
            <div className="flex w-full shrink-0 flex-col border-t border-white/[0.08] bg-[#12161F] md:w-[270px] md:border-l md:border-t-0">
              <div className="border-b border-white/[0.08] px-4 py-3">
                <p className="text-[11px] uppercase tracking-wide text-[#8E99AD]">
                  หน้าจอที่เลือก
                </p>
                <p className="mt-0.5 truncate text-sm font-semibold text-white">
                  {focusedSummary?.sceneName ?? '-'}
                </p>
                {focusedSummary && (
                  <button
                    type="button"
                    onClick={() => {
                      onSelectScene(focusedSummary.sceneId);
                      onClose();
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded border border-[#38BDF8]/35 bg-[#38BDF8]/10 px-2.5 py-1 text-[11px] text-[#38BDF8] hover:bg-[#38BDF8]/20"
                  >
                    เปิดแก้ไขหน้านี้
                    <ArrowRight className="h-3 w-3" />
                  </button>
                )}
              </div>

              {focusedSummary && (
                <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3 text-xs">
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#8E99AD]">
                      <span>ไปหน้าไหนได้ ({focusedSummary.outgoing.length})</span>
                      <button
                        type="button"
                        onClick={() => {
                          setTab('table');
                          setEditingSourceId(focusedSummary.sceneId);
                        }}
                        className="text-[#38BDF8] hover:underline"
                      >
                        แก้ไข
                      </button>
                    </div>
                    {focusedSummary.outgoing.length === 0 ? (
                      <p className="text-[11px] text-[#6B768B]">
                        ยังไม่มีลิงก์ — ระบบจะตรวจทั้งโปรไฟล์เมื่ออยู่หน้านี้
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {focusedSummary.outgoing.map((o) => (
                          <button
                            key={o.targetId}
                            type="button"
                            onClick={() => setFocusedMapId(o.targetId)}
                            className="flex w-full items-center justify-between rounded border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 text-left hover:border-white/20"
                          >
                            <span className="truncate text-[#E5E9F0]">{o.targetName}</span>
                            <span className={`ml-2 shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${SOURCE_STYLE[o.source].color}`}>
                              {SOURCE_STYLE[o.source].label}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="mb-1.5 text-[11px] text-[#8E99AD]">
                      มาจากหน้าไหนได้ ({focusedSummary.incoming.length})
                    </p>
                    {focusedSummary.incoming.length === 0 ? (
                      <p className="text-[11px] text-[#6B768B]">ยังไม่มีหน้าไหนเชื่อมมา</p>
                    ) : (
                      <div className="space-y-1.5">
                        {focusedSummary.incoming.map((inc) => (
                          <button
                            key={inc.sourceId}
                            type="button"
                            onClick={() => setFocusedMapId(inc.sourceId)}
                            className="flex w-full items-center justify-between rounded border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 text-left hover:border-white/20"
                          >
                            <span className="truncate text-[#E5E9F0]">{inc.sourceName}</span>
                            <span className={`ml-2 shrink-0 rounded border px-1.5 py-0.5 text-[10px] ${SOURCE_STYLE[inc.source].color}`}>
                              {SOURCE_STYLE[inc.source].label}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex flex-1 flex-col overflow-hidden">
            {/* Table search bar */}
            <div className="flex items-center gap-3 border-b border-white/[0.08] px-5 py-2.5">
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6B768B]" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="ค้นหาชื่อหน้าจอ..."
                  className="w-full rounded-md border border-white/10 bg-[#090C12] py-1.5 pl-8 pr-3 text-xs text-white placeholder-[#6B768B] focus:border-[#38BDF8]/60 focus:outline-none"
                />
              </div>
              <span className="text-[11px] text-[#8E99AD] tabular-nums">
                แสดง {filteredSummaries.length} / {summaries.length} หน้า
              </span>
            </div>

            {/* Table list */}
            <div className="flex-1 overflow-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-[#141923] text-[11px] text-[#8E99AD]">
                  <tr className="border-b border-white/[0.08]">
                    <th className="px-4 py-2.5 font-medium">หน้าจอ</th>
                    <th className="w-20 px-2 py-2.5 text-center font-medium">เข้า</th>
                    <th className="w-20 px-2 py-2.5 text-center font-medium">ออก</th>
                    <th className="px-4 py-2.5 font-medium">หน้าที่เชื่อมไปได้</th>
                    <th className="w-36 px-4 py-2.5 text-right font-medium">จัดการ</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredSummaries.map((s) => {
                    const isEditing = editingSourceId === s.sceneId;
                    const sceneObj = scenes.find((x) => x.id === s.sceneId);
                    const manualSet = new Set(sceneObj?.nextSceneIds ?? []);
                    return (
                      <tr key={s.sceneId} className="align-top hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectScene(s.sceneId);
                              onClose();
                            }}
                            className="font-medium text-white hover:text-[#38BDF8]"
                          >
                            {s.sceneName}
                          </button>
                          <div className="mt-1 flex flex-wrap gap-1.5 text-[10px]">
                            {s.sceneId === activeSceneId && (
                              <span className="text-[#F5A524]">กำลังเปิด</span>
                            )}
                            {!s.autoMatchEnabled && (
                              <span className="text-[#94A0B4]">ปิดจับภาพอัตโนมัติ</span>
                            )}
                            {s.isOrphan && (
                              <span className="text-[#FBBF24]">ไม่มีทางเข้า</span>
                            )}
                            {s.isDeadEnd && (
                              <span className="text-[#F87171]">ไม่มีทางออก</span>
                            )}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 text-center tabular-nums text-[#CBD5E1]">
                          {s.incoming.length}
                        </td>
                        <td className="px-2 py-2.5 text-center tabular-nums text-[#CBD5E1]">
                          {s.outgoing.length}
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap gap-1.5">
                            {s.outgoing.length === 0 ? (
                              <span className="text-[11px] text-[#6B768B]">
                                (ค้นหาทั้งโปรไฟล์)
                              </span>
                            ) : (
                              s.outgoing.map((o) => (
                                <span
                                  key={o.targetId}
                                  className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] ${SOURCE_STYLE[o.source].color}`}
                                >
                                  {o.targetName}
                                  {manualSet.has(o.targetId) && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onToggleManualLink(s.sceneId, o.targetId, false)
                                      }
                                      aria-label={`เอา ${o.targetName} ออก`}
                                      className="hover:text-white"
                                    >
                                      <X className="h-2.5 w-2.5" />
                                    </button>
                                  )}
                                </span>
                              ))
                            )}
                          </div>

                          {/* Inline picker */}
                          {isEditing && editingScene && (
                            <div className="mt-2 rounded-md border border-white/10 bg-[#090C12] p-2.5">
                              <input
                                value={pickerQuery}
                                onChange={(e) => setPickerQuery(e.target.value)}
                                placeholder="ค้นหาหน้าปลายทาง..."
                                className="mb-2 w-full rounded border border-white/10 bg-[#12161F] px-2.5 py-1 text-[11px] text-white placeholder-[#6B768B] focus:border-[#38BDF8]/60 focus:outline-none"
                              />
                              <div className="grid max-h-36 grid-cols-2 gap-1 overflow-y-auto sm:grid-cols-3">
                                {scenes
                                  .filter(
                                    (t) =>
                                      t.id !== editingScene.id &&
                                      t.name.toLowerCase().includes(pickerQuery.trim().toLowerCase())
                                  )
                                  .map((t) => {
                                    const checked = manualSet.has(t.id);
                                    const byBtn = editingScene.buttons.some(
                                      (b) => b.targetSceneId === t.id
                                    );
                                    return (
                                      <label
                                        key={t.id}
                                        className="flex cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-[11px] hover:bg-white/[0.04]"
                                      >
                                        <input
                                          type="checkbox"
                                          checked={checked}
                                          onChange={(e) =>
                                            onToggleManualLink(
                                              editingScene.id,
                                              t.id,
                                              e.target.checked
                                            )
                                          }
                                          className="accent-[#34D399]"
                                        />
                                        <span className="truncate text-[#E5E9F0]">
                                          {t.name}
                                          {byBtn ? ' (ปุ่ม)' : ''}
                                        </span>
                                      </label>
                                    );
                                  })}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setPickerQuery('');
                                setFocusedMapId(s.sceneId);
                                setEditingSourceId(isEditing ? null : s.sceneId);
                              }}
                              className="rounded border border-white/12 px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-white/25 hover:text-white"
                            >
                              {isEditing ? 'เสร็จ' : '+ เชื่อม'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setFocusedMapId(s.sceneId);
                                setTab('map');
                              }}
                              className="rounded border border-[#38BDF8]/30 px-2 py-1 text-[11px] text-[#38BDF8] hover:bg-[#38BDF8]/10"
                            >
                              ดูผัง
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
