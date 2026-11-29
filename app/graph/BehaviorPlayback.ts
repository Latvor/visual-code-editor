import { createEffect, createMemo, createSignal, type Accessor } from "solid-js";

import { createFocusStackService } from "./FocusStackService";
import type { CombinedData, ScenarioBeat } from "../lib/diagram-elements";

type PlaybackTransport = {
  completionCount: Accessor<number>;
  loadBeat: (edgeId: string, fromNodeId: string, toNodeId: string) => void;
  play: () => void;
  pause: () => void;
  reset: () => void;
};

// --- BehaviorPlaybackController ---

export type PlaybackStatus = "idle" | "loading" | "playing" | "paused" | "complete";

export function createBehaviorPlaybackController(
  scenarioData: Accessor<CombinedData | undefined>,
  transport: PlaybackTransport,
  modalTransport: PlaybackTransport = transport,
) {
  const [activeScenarioId, setActiveScenarioId] = createSignal<string | null>(null);
  const [currentBeatIndex, setCurrentBeatIndex] = createSignal(0);
  const [status, setStatus] = createSignal<PlaybackStatus>("idle");
  const [lastError, setLastError] = createSignal<string | null>(null);
  const [bridgeActive, setBridgeActive] = createSignal(false);
  const [playbackTarget, setPlaybackTarget] = createSignal<"modal" | "graph" | null>(null);
  const [scopeTransition, setScopeTransition] = createSignal<{
    direction: "drill" | "back";
    anchorNodeId: string;
    targetScopeId?: string;
  } | null>(null);

  const focusStack = createFocusStackService();

  const scenario = createMemo(() => {
    const id = activeScenarioId();
    if (!id) return null;
    return scenarioData()?.scenarios[id] ?? null;
  });

  const currentBeat = createMemo(() => {
    const s = scenario();
    if (!s) return null;
    return s.beats[currentBeatIndex()] ?? null;
  });

  const captionText = createMemo(() => {
    const beat = currentBeat();
    if (!beat) return scenario()?.caption ?? "";
    return beat.caption ?? "";
  });

  const participants = createMemo(() => {
    const s = scenario();
    return new Set(s?.participants ?? []);
  });

  function transportForTarget() {
    return playbackTarget() === "modal" ? modalTransport : transport;
  }

  function loadBeatIntoTransport(beat: ScenarioBeat) {
    if (beat.kind !== "path") return;
    if (beat.edgeIds.length > 0) {
      const t = transportForTarget();
      t.loadBeat(beat.edgeIds[0], beat.fromNodeId, beat.toNodeId);
      t.play();
    }
  }

  let lastModalCompletionCount = modalTransport.completionCount();
  createEffect(() => {
    const completionCount = modalTransport.completionCount();
    if (completionCount === lastModalCompletionCount) return;
    lastModalCompletionCount = completionCount;

    if (playbackTarget() !== "modal" || status() !== "playing") return;
    if (currentBeat()?.kind !== "path") return;
    advanceBeat();
  });

  function loadScenario(scenarioId: string): boolean {
    const data = scenarioData();
    if (!data) return false;
    const s = data.scenarios[scenarioId];
    if (!s || s.beats.length === 0) return false;

    setActiveScenarioId(scenarioId);
    setCurrentBeatIndex(0);

    const firstBeat = s.beats[0];
    if (firstBeat.kind === "subScenario") {
      enterSubScenario(firstBeat);
    } else {
      loadBeatIntoTransport(firstBeat);
    }
    return true;
  }

  function start(behaviorId: string) {
    const data = scenarioData();
    if (!data) {
      setLastError("No scenario data available");
      return;
    }

    const scenarioIds = data.bindings[behaviorId];
    if (!scenarioIds || scenarioIds.length === 0) {
      setLastError(`No scenario found for behavior: ${behaviorId}`);
      return;
    }

    setLastError(null);
    focusStack.clear();
    transport.reset();
    modalTransport.reset();
    setStatus("playing");
    setPlaybackTarget("modal");

    if (!loadScenario(scenarioIds[0])) {
      setLastError(`Scenario ${scenarioIds[0]} has no beats`);
      setStatus("idle");
      setPlaybackTarget(null);
    }
  }

  function enterSubScenario(beat: ScenarioBeat & { kind: "subScenario" }) {
    const currentScenario = scenario();
    if (!currentScenario) return;

    const pushed = focusStack.pushChild({
      scenarioId: beat.scenarioId,
      title: beat.caption ?? beat.scenarioId,
      parentScenarioId: currentScenario.id,
      parentBeatIndex: currentBeatIndex(),
      resumeBeatIndex: currentBeatIndex() + 1,
      entryNodeId: beat.entryNodeId,
      exitNodeId: beat.exitNodeId,
    });

    if (!pushed) {
      setLastError("Maximum sub-scenario depth reached");
      advanceBeat();
      return;
    }

    setBridgeActive(true);
    setScopeTransition({
      direction: "drill",
      anchorNodeId: beat.entryNodeId,
      targetScopeId: beat.scenarioId,
    });
    // GraphSurface reacts to scopeTransition and runs GSAP drill.
    // After animation, it calls onScopeTransitionComplete().
    setTimeout(() => {
      setBridgeActive(false);
      setScopeTransition(null);
      loadScenario(beat.scenarioId);
    }, 500);
  }

  function completeScenario() {
    if (focusStack.depth() > 0) {
      resumeParent();
    } else {
      setStatus("complete");
      transportForTarget().pause();
    }
  }

  function resumeParent() {
    const frame = focusStack.pop();
    if (!frame || !frame.parentScenarioId) {
      setStatus("complete");
      transportForTarget().pause();
      return;
    }

    setBridgeActive(true);
    setScopeTransition({
      direction: "back",
      anchorNodeId: frame.entryNodeId,
      targetScopeId: frame.parentScenarioId ?? undefined,
    });
    setTimeout(() => {
      setBridgeActive(false);
      setScopeTransition(null);
      setActiveScenarioId(frame.parentScenarioId);
      setCurrentBeatIndex(frame.resumeBeatIndex);

      const s = scenarioData()?.scenarios[frame.parentScenarioId!];
      if (!s || frame.resumeBeatIndex >= s.beats.length) {
        completeScenario();
        return;
      }

      const beat = s.beats[frame.resumeBeatIndex];
      if (beat.kind === "subScenario") {
        enterSubScenario(beat);
      } else {
        loadBeatIntoTransport(beat);
        transportForTarget().play();
      }
    }, 400);
  }

  function advanceBeat() {
    const s = scenario();
    if (!s) return;

    const nextIndex = currentBeatIndex() + 1;
    if (nextIndex >= s.beats.length) {
      completeScenario();
      return;
    }

    setCurrentBeatIndex(nextIndex);
    const beat = s.beats[nextIndex];

    if (beat.kind === "subScenario") {
      enterSubScenario(beat);
    } else {
      loadBeatIntoTransport(beat);
      transportForTarget().play();
    }
  }

  function stop() {
    transport.reset();
    modalTransport.reset();
    focusStack.clear();
    setActiveScenarioId(null);
    setCurrentBeatIndex(0);
    setStatus("idle");
    setLastError(null);
    setBridgeActive(false);
    setScopeTransition(null);
    setPlaybackTarget(null);
  }

  function pause() {
    transportForTarget().pause();
    setStatus("paused");
  }

  function resume() {
    transportForTarget().play();
    setStatus("playing");
  }

  return {
    activeScenarioId,
    scenario,
    currentBeatIndex,
    currentBeat,
    captionText,
    participants,
    status,
    lastError,
    bridgeActive,
    playbackTarget,
    scopeTransition,
    focusStack,
    start,
    advanceBeat,
    stop,
    pause,
    resume,
  };
}

export type BehaviorPlaybackControllerType = ReturnType<typeof createBehaviorPlaybackController>;
