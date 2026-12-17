import { For, Show, createMemo, createSignal, type ComponentProps } from "solid-js";

import { CRUMB_BAR_OVERFLOW_ACTIONS, type SharedActionId } from "../lib/artifact-zoom/keymap";
import { STATUS_GLYPHS, type Modality } from "../lib/artifact-zoom/rungs";
import {
  collapseCrumbs,
  formatRungAnnouncement,
  type ZoomTrailFrame,
} from "../lib/artifact-zoom/zoomTrail";
import type { BehaviorPlaybackControllerType } from "./BehaviorPlayback";
import { PlaybackControls } from "./PlaybackControls";

const MODALITY_GLYPHS: Readonly<Record<Modality, string>> = {
  code: "{ }",
  scene: "\u25B7",
  model3d: "\u25C8",
  image: "\u25A3",
  novel: "\u00B6",
};

type ShadowboxChromeProps = {
  playback: BehaviorPlaybackControllerType;
  transport: ComponentProps<typeof PlaybackControls>["transport"];
  onClose: () => void;
  /** Optional ZoomTrail/v1 frames; when present, renders structured camera-carrying crumbs. */
  trailFrames?: readonly ZoomTrailFrame[];
  onJumpToCrumb?: (index: number) => void;
  onClimb?: () => void;
  onOverflowAction?: (action: SharedActionId) => void;
};

export function ShadowboxChrome(props: ShadowboxChromeProps) {
  const [overflowMenuOpen, setOverflowMenuOpen] = createSignal(false);
  const [collapsedMenuOpen, setCollapsedMenuOpen] = createSignal(false);

  const isActive = () => props.playback.status() !== "idle" || (props.trailFrames?.length ?? 0) > 0;
  const focusCrumbs = () => props.playback.focusStack.breadcrumbs();

  const trailFrames = createMemo<readonly ZoomTrailFrame[]>(() => {
    if (props.trailFrames && props.trailFrames.length > 0) {
      return props.trailFrames;
    }
    return focusCrumbs().map((crumb) => ({
      rung: crumb.rung,
      label: crumb.title,
      modality: crumb.modality,
      figureId: crumb.scenarioId,
      elementId: crumb.elementId,
      binding: crumb.binding,
      cut: crumb.cut ?? "",
      status: crumb.status,
      camera: crumb.camera ?? { kind: "canvas", x: 0, y: 0, k: 1 },
    }));
  });

  const crumbItems = createMemo(() => collapseCrumbs(trailFrames()));
  const currentFrame = createMemo(() => {
    const frames = trailFrames();
    return frames.length > 0 ? frames[frames.length - 1] : null;
  });

  const handleCrumbClick = (index: number) => {
    setCollapsedMenuOpen(false);
    if (props.onJumpToCrumb) {
      props.onJumpToCrumb(index);
    } else {
      props.playback.focusStack.jumpTo(index);
    }
  };

  const handleOverflowSelect = (action: SharedActionId) => {
    setOverflowMenuOpen(false);
    props.onOverflowAction?.(action);
  };

  return (
    <Show when={isActive()}>
      <Show when={props.playback.status() !== "idle"}>
        {/* Click overlay to close */}
        <div class="shadowbox-overlay" onClick={props.onClose} />
      </Show>

      {/* Polite aria-live announcement on rung / crumb transitions */}
      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {currentFrame() ? formatRungAnnouncement(currentFrame()!) : ""}
      </div>

      {/* Floating top-left 32 px crumb bar (40 px under pointer: coarse) */}
      <Show when={crumbItems().length > 0}>
        <nav class="artifact-zoom-crumb-bar" aria-label="Zoom trail">
          <Show when={trailFrames().length > 1}>
            <button
              type="button"
              class="artifact-zoom-crumb-btn artifact-zoom-up-btn"
              aria-label="Climb one rung (Esc)"
              onClick={() => props.onClimb?.()}
            >
              Up
            </button>
          </Show>

          <For each={crumbItems()}>
            {(item, i) => (
              <>
                {i() > 0 && (
                  <span class="shadowbox-breadcrumb-sep" aria-hidden="true">
                    {"\u203A"}
                  </span>
                )}
                {item.kind === "overflow" ? (
                  <span class="artifact-zoom-crumb-collapsed">
                    <button
                      type="button"
                      class="artifact-zoom-crumb-btn"
                      aria-expanded={collapsedMenuOpen()}
                      aria-label={`Show ${item.count} collapsed crumbs`}
                      onClick={() => setCollapsedMenuOpen((open) => !open)}
                    >
                      {`\u2026 (${item.count})`}
                    </button>
                    <Show when={collapsedMenuOpen()}>
                      <div class="artifact-zoom-overflow-menu" role="menu">
                        <For each={item.hidden}>
                          {(entry) => (
                            <button
                              type="button"
                              role="menuitem"
                              class="artifact-zoom-overflow-item"
                              onClick={() => handleCrumbClick(entry.index)}
                            >
                              <span aria-hidden="true">{MODALITY_GLYPHS[entry.frame.modality]}</span>
                              <span>{entry.frame.label}</span>
                              <span class="artifact-zoom-status-word">
                                {`${STATUS_GLYPHS[entry.frame.status].symbol} ${STATUS_GLYPHS[entry.frame.status].word}`}
                              </span>
                            </button>
                          )}
                        </For>
                      </div>
                    </Show>
                  </span>
                ) : item.current ? (
                  <span
                    class="shadowbox-breadcrumb-item artifact-zoom-crumb-current"
                    aria-current="page"
                    data-rung={item.frame.rung}
                  >
                    <span class="artifact-zoom-modality-glyph" aria-hidden="true">
                      {MODALITY_GLYPHS[item.frame.modality]}
                    </span>
                    <span>{item.frame.label}</span>
                    <span class="artifact-zoom-status-chip" data-status={item.frame.status}>
                      <span aria-hidden="true">{STATUS_GLYPHS[item.frame.status].symbol}</span>
                      <span>{STATUS_GLYPHS[item.frame.status].word}</span>
                    </span>
                  </span>
                ) : (
                  <button
                    type="button"
                    class="shadowbox-breadcrumb-item artifact-zoom-crumb-btn"
                    data-rung={item.frame.rung}
                    onClick={() => handleCrumbClick(item.index)}
                  >
                    <span class="artifact-zoom-modality-glyph" aria-hidden="true">
                      {MODALITY_GLYPHS[item.frame.modality]}
                    </span>
                    <span>{item.frame.label}</span>
                    <span class="artifact-zoom-status-chip" data-status={item.frame.status}>
                      <span aria-hidden="true">{STATUS_GLYPHS[item.frame.status].symbol}</span>
                      <span>{STATUS_GLYPHS[item.frame.status].word}</span>
                    </span>
                  </button>
                )}
              </>
            )}
          </For>

          {/* Crumb-bar overflow menu exposing [ / ], /, C, ? for touch/pen reachability (G4, G6) */}
          <div class="artifact-zoom-overflow-wrap">
            <button
              type="button"
              class="artifact-zoom-crumb-btn artifact-zoom-overflow-trigger"
              aria-haspopup="menu"
              aria-expanded={overflowMenuOpen()}
              aria-label="Trail actions menu"
              onClick={() => setOverflowMenuOpen((open) => !open)}
            >
              {"\u22EF"}
            </button>
            <Show when={overflowMenuOpen()}>
              <div class="artifact-zoom-overflow-menu" role="menu" aria-label="Trail actions">
                <For each={CRUMB_BAR_OVERFLOW_ACTIONS}>
                  {(action) => (
                    <button
                      type="button"
                      role="menuitem"
                      class="artifact-zoom-overflow-item"
                      data-action={action.id}
                      onClick={() => handleOverflowSelect(action.id)}
                    >
                      <span>{action.nonKeyboardPath.kind === "crumb-bar-overflow" ? action.nonKeyboardPath.menuLabel : action.label}</span>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>
        </nav>
      </Show>

      <Show when={props.playback.status() !== "idle"}>
        <div class="shadowbox-caption">
          <Show when={props.playback.scenario()}>
            <div class="shadowbox-caption-title">{props.playback.scenario()!.title}</div>
          </Show>
          <Show when={props.playback.captionText()}>
            <div class="shadowbox-caption-text">{props.playback.captionText()}</div>
          </Show>
          <Show when={props.playback.status() === "complete"}>
            <div class="shadowbox-caption-complete">Playback complete</div>
          </Show>
        </div>

        <div class="shadowbox-controls">
          <PlaybackControls transport={props.transport} />
        </div>
      </Show>
    </Show>
  );
}
