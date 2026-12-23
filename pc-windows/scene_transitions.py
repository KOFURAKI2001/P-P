from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from models import GameScene

TRANSITION_FALLBACK_MISS_LIMIT = 3


@dataclass(frozen=True)
class SceneTransitionLink:
    target_id: str
    target_name: str
    source: str  # "button" | "manual" | "both"
    button_labels: Tuple[str, ...] = ()


@dataclass(frozen=True)
class IncomingTransitionLink:
    source_id: str
    source_name: str
    source: str  # "button" | "manual" | "both"


@dataclass
class SceneTransitionSummary:
    scene_id: str
    scene_name: str
    outgoing: List[SceneTransitionLink] = field(default_factory=list)
    incoming: List[IncomingTransitionLink] = field(default_factory=list)
    is_orphan: bool = False
    is_dead_end: bool = False
    auto_match_enabled: bool = True


def get_scene_transition_links(
    scene: Optional[GameScene],
    all_scenes: List[GameScene],
) -> List[SceneTransitionLink]:
    """Return deduplicated outgoing transition links combining button targets and manual next_scene_ids."""
    if scene is None:
        return []
    name_map: Dict[str, str] = {s.id: s.name for s in all_scenes}
    entries: Dict[str, Tuple[bool, bool, List[str]]] = {}

    for btn in scene.buttons:
        tid = btn.target_scene_id
        if not tid or tid == scene.id or tid not in name_map:
            continue
        has_btn, has_man, labels = entries.get(tid, (False, False, []))
        has_btn = True
        if btn.label and btn.label not in labels:
            labels.append(btn.label)
        entries[tid] = (has_btn, has_man, labels)

    for tid in scene.next_scene_ids:
        if not tid or tid == scene.id or tid not in name_map:
            continue
        has_btn, has_man, labels = entries.get(tid, (False, False, []))
        has_man = True
        entries[tid] = (has_btn, has_man, labels)

    out: List[SceneTransitionLink] = []
    for tid, (has_btn, has_man, labels) in entries.items():
        if has_btn and has_man:
            src = "both"
        elif has_btn:
            src = "button"
        else:
            src = "manual"
        out.append(
            SceneTransitionLink(
                target_id=tid,
                target_name=name_map[tid],
                source=src,
                button_labels=tuple(labels),
            )
        )
    return out


def get_linked_candidate_scenes(
    current_scene: Optional[GameScene],
    all_scenes: List[GameScene],
) -> Tuple[List[GameScene], int]:
    """Return ([current_scene, *linked_scenes], linked_count) for linked-first matching."""
    if current_scene is None:
        return all_scenes, 0
    links = get_scene_transition_links(current_scene, all_scenes)
    if not links:
        return all_scenes, 0
    allowed = {current_scene.id}
    for link in links:
        allowed.add(link.target_id)
    scoped = [s for s in all_scenes if s.id in allowed]
    return scoped, len(links)


def build_transition_summary(all_scenes: List[GameScene]) -> List[SceneTransitionSummary]:
    """Build outgoing/incoming transition stats and orphan/dead-end flags for every scene."""
    incoming_map: Dict[str, List[IncomingTransitionLink]] = {s.id: [] for s in all_scenes}
    outgoing_map: Dict[str, List[SceneTransitionLink]] = {}

    for s in all_scenes:
        links = get_scene_transition_links(s, all_scenes)
        outgoing_map[s.id] = links
        for link in links:
            if link.target_id in incoming_map:
                incoming_map[link.target_id].append(
                    IncomingTransitionLink(
                        source_id=s.id,
                        source_name=s.name,
                        source=link.source,
                    )
                )

    result: List[SceneTransitionSummary] = []
    for s in all_scenes:
        outgoing = outgoing_map.get(s.id, [])
        incoming = incoming_map.get(s.id, [])
        result.append(
            SceneTransitionSummary(
                scene_id=s.id,
                scene_name=s.name,
                outgoing=outgoing,
                incoming=incoming,
                is_orphan=(len(incoming) == 0),
                is_dead_end=(len(outgoing) == 0),
                auto_match_enabled=bool(s.auto_match_enabled),
            )
        )
    return result


def normalize_next_scene_ids(
    scene_id: str,
    ids: List[str],
    valid_ids: Optional[set[str]] = None,
) -> List[str]:
    seen = set()
    out: List[str] = []
    for raw in ids:
        if not isinstance(raw, str):
            continue
        tid = raw.strip()[:64]
        if not tid or tid == scene_id or tid in seen:
            continue
        if valid_ids is not None and tid not in valid_ids:
            continue
        seen.add(tid)
        out.append(tid)
        if len(out) >= 128:
            break
    return out
