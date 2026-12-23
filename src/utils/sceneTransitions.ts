import type { GameScene } from '../types';

export type TransitionSource = 'button' | 'manual' | 'both';

export interface SceneTransitionLink {
  targetId: string;
  targetName: string;
  source: TransitionSource;
  buttonLabels: string[];
}

export interface SceneTransitionSummary {
  sceneId: string;
  sceneName: string;
  outgoing: SceneTransitionLink[];
  incoming: Array<{ sourceId: string; sourceName: string; source: TransitionSource }>;
  isOrphan: boolean;
  isDeadEnd: boolean;
  autoMatchEnabled: boolean;
}

export const TRANSITION_FALLBACK_MISS_LIMIT = 3;

/**
 * Returns deduplicated valid outgoing transition links for `scene`,
 * merging button `targetSceneId` links and manual `nextSceneIds`.
 */
export function getSceneTransitionLinks(
  scene: GameScene | undefined,
  allScenes: GameScene[]
): SceneTransitionLink[] {
  if (!scene) return [];
  const nameMap = new Map<string, string>();
  for (const s of allScenes) nameMap.set(s.id, s.name);

  const linkMap = new Map<
    string,
    { hasButton: boolean; hasManual: boolean; buttonLabels: string[] }
  >();

  for (const btn of scene.buttons) {
    const tid = btn.targetSceneId;
    if (!tid || tid === scene.id || !nameMap.has(tid)) continue;
    let entry = linkMap.get(tid);
    if (!entry) {
      entry = { hasButton: false, hasManual: false, buttonLabels: [] };
      linkMap.set(tid, entry);
    }
    entry.hasButton = true;
    if (btn.label && !entry.buttonLabels.includes(btn.label)) {
      entry.buttonLabels.push(btn.label);
    }
  }

  for (const tid of scene.nextSceneIds ?? []) {
    if (!tid || tid === scene.id || !nameMap.has(tid)) continue;
    let entry = linkMap.get(tid);
    if (!entry) {
      entry = { hasButton: false, hasManual: false, buttonLabels: [] };
      linkMap.set(tid, entry);
    }
    entry.hasManual = true;
  }

  const out: SceneTransitionLink[] = [];
  for (const [targetId, entry] of linkMap.entries()) {
    const source: TransitionSource =
      entry.hasButton && entry.hasManual
        ? 'both'
        : entry.hasButton
          ? 'button'
          : 'manual';
    out.push({
      targetId,
      targetName: nameMap.get(targetId) ?? targetId,
      source,
      buttonLabels: entry.buttonLabels,
    });
  }
  return out;
}

/**
 * Returns `[currentScene, ...linkedScenes]` for linked-first matching,
 * plus whether the current scene has any outgoing links.
 */
export function getLinkedCandidateScenes(
  currentScene: GameScene | undefined,
  allScenes: GameScene[]
): { scopedScenes: GameScene[]; linkedCount: number } {
  if (!currentScene) {
    return { scopedScenes: allScenes, linkedCount: 0 };
  }
  const links = getSceneTransitionLinks(currentScene, allScenes);
  if (links.length === 0) {
    return { scopedScenes: allScenes, linkedCount: 0 };
  }
  const allowed = new Set<string>([currentScene.id]);
  for (const link of links) allowed.add(link.targetId);
  const scopedScenes = allScenes.filter((s) => allowed.has(s.id));
  return { scopedScenes, linkedCount: links.length };
}

/**
 * Builds incoming/outgoing counts and orphan/dead-end flags for every scene.
 */
export function buildTransitionSummary(allScenes: GameScene[]): SceneTransitionSummary[] {
  const incomingMap = new Map<
    string,
    Array<{ sourceId: string; sourceName: string; source: TransitionSource }>
  >();
  for (const s of allScenes) incomingMap.set(s.id, []);

  const outgoingById = new Map<string, SceneTransitionLink[]>();
  for (const s of allScenes) {
    const outgoing = getSceneTransitionLinks(s, allScenes);
    outgoingById.set(s.id, outgoing);
    for (const link of outgoing) {
      incomingMap.get(link.targetId)?.push({
        sourceId: s.id,
        sourceName: s.name,
        source: link.source,
      });
    }
  }

  return allScenes.map((s) => {
    const outgoing = outgoingById.get(s.id) ?? [];
    const incoming = incomingMap.get(s.id) ?? [];
    return {
      sceneId: s.id,
      sceneName: s.name,
      outgoing,
      incoming,
      isOrphan: incoming.length === 0,
      isDeadEnd: outgoing.length === 0,
      autoMatchEnabled: s.autoMatchEnabled !== false,
    };
  });
}

/**
 * Normalizes a manual `nextSceneIds` list: deduplicates, removes self, caps at 128.
 */
export function normalizeNextSceneIds(
  sceneId: string,
  ids: string[] | undefined,
  validIds?: Set<string>
): string[] | undefined {
  if (!ids || ids.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    if (typeof raw !== 'string') continue;
    const tid = raw.trim();
    if (!tid || tid === sceneId || seen.has(tid)) continue;
    if (validIds && !validIds.has(tid)) continue;
    seen.add(tid);
    out.push(tid);
    if (out.length >= 128) break;
  }
  return out.length > 0 ? out : undefined;
}
