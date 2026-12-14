import { useCallback, useEffect, useRef, useState } from 'react';
import { avionicsAudio } from './audio/avionicsAudio';
import { AiCopilotBar } from './components/AiCopilotBar';
import { AttitudeViewport } from './components/AttitudeViewport';
import { BlackboxBar } from './components/BlackboxBar';
import { EventLogStream } from './components/EventLogStream';
import { FaultInjectionPanel } from './components/FaultInjectionPanel';
import { TelemetryCharts } from './components/TelemetryCharts';
import { ThrusterBars } from './components/ThrusterBars';
import { TopCommandBar } from './components/TopCommandBar';
import { TelemetryEngine } from './sim/telemetryEngine';
import {
  BlackboxFrame,
  ChartEventMarker,
  FailsafeLimits,
  FaultConfig,
  FaultKey,
  FlightMode,
  LogEvent,
  ManualControlInput,
  MitigationId,
  ScenarioPreset,
  SwarmMode,
  TelemetryPoint,
  TelemetrySnapshot,
  VehicleMode,
} from './types/telemetry';

export function App() {
  const engineRef = useRef<TelemetryEngine | null>(null);
  if (!engineRef.current) {
    engineRef.current = new TelemetryEngine();
  }

  const initialSnapshotRef = useRef<TelemetrySnapshot | null>(null);
  if (!initialSnapshotRef.current) {
    initialSnapshotRef.current = engineRef.current.step(0.016);
  }

  const snapshotRef = useRef<TelemetrySnapshot>(initialSnapshotRef.current);
  const historyRef = useRef<TelemetryPoint[]>(engineRef.current.getChartHistory());
  const markersRef = useRef<ChartEventMarker[]>(engineRef.current.getChartMarkers());
  const replayTimeRef = useRef<number | null>(null);

  const [snapshot, setSnapshot] = useState<TelemetrySnapshot>(initialSnapshotRef.current);
  const [faults, setFaults] = useState<FaultConfig>(() => engineRef.current!.getFaults());
  const [logs, setLogs] = useState<LogEvent[]>(() => engineRef.current!.getLogs());
  const [frames, setFrames] = useState<BlackboxFrame[]>(() =>
    engineRef.current!.getBlackboxFrames()
  );

  const [replayIdx, setReplayIdx] = useState<number | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const replayIdxRef = useRef<number | null>(null);
  const isPausedRef = useRef(false);
  replayIdxRef.current = replayIdx;
  isPausedRef.current = isPaused;

  const [audioEnabled, setAudioEnabled] = useState(false);

  // Keyboard flight override listener (WASD, Q/E, Space/Shift)
  useEffect(() => {
    const keysDown = new Set<string>();

    const updateKeys = () => {
      const pitch =
        (keysDown.has('KeyW') ? 1 : 0) - (keysDown.has('KeyS') ? 1 : 0);
      const roll =
        (keysDown.has('KeyD') ? 1 : 0) - (keysDown.has('KeyA') ? 1 : 0);
      const yaw =
        (keysDown.has('KeyE') ? 1 : 0) - (keysDown.has('KeyQ') ? 1 : 0);
      const throttle =
        (keysDown.has('Space') ? 1 : 0) -
        (keysDown.has('ShiftLeft') || keysDown.has('ShiftRight') ? 1 : 0);
      engineRef.current?.setManualInput({ pitch, roll, yaw, throttle });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (
        ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'ShiftLeft', 'ShiftRight'].includes(
          e.code
        )
      ) {
        if (snapshotRef.current.flightMode === 'MANUAL' && e.code === 'Space') {
          e.preventDefault();
        }
        keysDown.add(e.code);
        updateKeys();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (keysDown.delete(e.code)) {
        updateKeys();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  useEffect(() => {
    const engine = engineRef.current!;
    let animId = 0;
    let lastTime = performance.now();
    let lastLogHeadId = engine.getLogs()[0]?.id ?? '';
    let lastLogCount = engine.getLogs().length;
    let lastFrameCount = engine.getBlackboxFrames().length;
    let replayAccum = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const paused = isPausedRef.current;
      const rIdx = replayIdxRef.current;

      if (rIdx !== null) {
        const bb = engine.getBlackboxFrames();
        let nextIdx = rIdx;
        if (!paused) {
          replayAccum += dt;
          if (replayAccum >= 0.1) {
            const steps = Math.floor(replayAccum / 0.1);
            replayAccum -= steps * 0.1;
            nextIdx = rIdx + steps;
            if (nextIdx >= bb.length - 1) {
              replayIdxRef.current = null;
              replayTimeRef.current = null;
              setReplayIdx(null);
            } else {
              replayIdxRef.current = nextIdx;
              setReplayIdx(nextIdx);
            }
          }
        }
        const activeIdx = replayIdxRef.current;
        if (activeIdx !== null && bb[activeIdx]) {
          const frame = bb[activeIdx];
          snapshotRef.current = frame.snapshot;
          replayTimeRef.current = frame.t;
          setSnapshot(frame.snapshot);
        }
      } else if (!paused) {
        replayTimeRef.current = null;
        const next = engine.step(dt);
        snapshotRef.current = next;
        historyRef.current = engine.getChartHistory();
        markersRef.current = engine.getChartMarkers();
        setSnapshot(next);
        setFaults({ ...engine.getFaults() });

        const currentFrames = engine.getBlackboxFrames();
        if (currentFrames.length !== lastFrameCount || currentFrames.length > 0) {
          lastFrameCount = currentFrames.length;
          setFrames([...currentFrames]);
        }

        const currentLogs = engine.getLogs();
        const headId = currentLogs[0]?.id ?? '';
        if (headId !== lastLogHeadId || currentLogs.length !== lastLogCount) {
          lastLogHeadId = headId;
          lastLogCount = currentLogs.length;
          setLogs([...currentLogs]);
        }
      }

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, []);

  const syncControlState = useCallback(() => {
    const engine = engineRef.current!;
    replayIdxRef.current = null;
    replayTimeRef.current = null;
    isPausedRef.current = false;
    setReplayIdx(null);
    setIsPaused(false);

    setFaults({ ...engine.getFaults() });
    setLogs([...engine.getLogs()]);
    const immediate = engine.step(0.001);
    snapshotRef.current = immediate;
    historyRef.current = engine.getChartHistory();
    markersRef.current = engine.getChartMarkers();
    setFrames([...engine.getBlackboxFrames()]);
    setSnapshot(immediate);
  }, []);

  const handleVehicleMode = useCallback(
    (mode: VehicleMode) => {
      engineRef.current!.stopAutoDemo(false);
      engineRef.current!.setVehicleMode(mode);
      syncControlState();
    },
    [syncControlState]
  );

  const handleFlightMode = useCallback(
    (mode: FlightMode) => {
      engineRef.current!.stopAutoDemo(false);
      engineRef.current!.setFlightMode(mode);
      syncControlState();
    },
    [syncControlState]
  );

  const handleSwarmMode = useCallback(
    (mode: SwarmMode) => {
      engineRef.current!.stopAutoDemo(false);
      engineRef.current!.setSwarmMode(mode);
      syncControlState();
    },
    [syncControlState]
  );

  const handleAddWaypoint = useCallback(
    (x: number, z: number) => {
      engineRef.current!.stopAutoDemo(false);
      engineRef.current!.addWaypoint(x, z);
      syncControlState();
    },
    [syncControlState]
  );

  const handleEngageRth = useCallback(() => {
    engineRef.current!.stopAutoDemo(false);
    engineRef.current!.engageRth();
    syncControlState();
  }, [syncControlState]);

  const handleManualInput = useCallback((patch: Partial<ManualControlInput>) => {
    engineRef.current!.setManualInput(patch);
  }, []);

  const handleUpdateFault = useCallback(
    (
      key: FaultKey,
      patch: Partial<{ enabled: boolean; severity: number }>
    ) => {
      engineRef.current!.stopAutoDemo(false);
      engineRef.current!.updateFault(key, patch);
      syncControlState();
    },
    [syncControlState]
  );

  const handleSelectScenario = useCallback(
    (preset: Exclude<ScenarioPreset, 'CUSTOM'>) => {
      engineRef.current!.stopAutoDemo(false);
      engineRef.current!.applyScenario(preset);
      syncControlState();
    },
    [syncControlState]
  );

  const handleTriggerCascade = useCallback(() => {
    engineRef.current!.stopAutoDemo(false);
    engineRef.current!.triggerCascadeFault();
    syncControlState();
  }, [syncControlState]);

  const handleSpawnObstacle = useCallback(() => {
    engineRef.current!.stopAutoDemo(false);
    engineRef.current!.spawnObstacle();
    syncControlState();
  }, [syncControlState]);

  const handleApplyMitigation = useCallback(
    (id: MitigationId) => {
      engineRef.current!.stopAutoDemo(false);
      engineRef.current!.applyMitigation(id);
      syncControlState();
    },
    [syncControlState]
  );

  const handleAiCommand = useCallback(
    (cmd: string) => {
      engineRef.current!.executeAiCommand(cmd);
      syncControlState();
    },
    [syncControlState]
  );

  const handleStartAutoDemo = useCallback(() => {
    engineRef.current!.startAutoDemo();
    syncControlState();
  }, [syncControlState]);

  const handleStopAutoDemo = useCallback(() => {
    engineRef.current!.stopAutoDemo(true);
    syncControlState();
  }, [syncControlState]);

  const handleUpdateLimits = useCallback(
    (patch: Partial<FailsafeLimits>) => {
      engineRef.current!.setLimits(patch);
      syncControlState();
    },
    [syncControlState]
  );

  const handleToggleAudio = useCallback(() => {
    setAudioEnabled((prev) => avionicsAudio.setEnabled(!prev));
  }, []);

  const handleScrub = useCallback((idx: number) => {
    const bb = engineRef.current!.getBlackboxFrames();
    if (bb.length === 0) return;
    const clamped = Math.max(0, Math.min(bb.length - 1, idx));
    setIsPaused(true);
    isPausedRef.current = true;
    setReplayIdx(clamped);
    replayIdxRef.current = clamped;
    const frame = bb[clamped];
    snapshotRef.current = frame.snapshot;
    replayTimeRef.current = frame.t;
    setSnapshot(frame.snapshot);
  }, []);

  const handleTogglePlay = useCallback(() => {
    setIsPaused((p) => {
      const next = !p;
      isPausedRef.current = next;
      return next;
    });
  }, []);

  const handleReturnToLive = useCallback(() => {
    replayIdxRef.current = null;
    replayTimeRef.current = null;
    isPausedRef.current = false;
    setReplayIdx(null);
    setIsPaused(false);
  }, []);

  const handleExportLog = useCallback(() => {
    const json = engineRef.current!.exportBlackboxJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aegis-nav-blackbox-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const handleClearLogs = useCallback(() => {
    engineRef.current!.clearLogs();
    setLogs([...engineRef.current!.getLogs()]);
  }, []);

  return (
    <div
      className={`console-shell mode-${snapshot.vehicleMode.toLowerCase()} ${
        snapshot.flightMode === 'SAFE_FAILSAFE' ? 'state-failsafe' : ''
      }`}
    >
      <TopCommandBar
        snapshot={snapshot}
        audioEnabled={audioEnabled}
        onToggleAudio={handleToggleAudio}
        onUpdateLimits={handleUpdateLimits}
        onChangeVehicleMode={handleVehicleMode}
        onChangeFlightMode={handleFlightMode}
        onStartAutoDemo={handleStartAutoDemo}
        onStopAutoDemo={handleStopAutoDemo}
      />

      <main className="tactical-stage">
        <AttitudeViewport
          snapshotRef={snapshotRef}
          snapshot={snapshot}
          isReplay={replayIdx !== null}
          onChangeSwarmMode={handleSwarmMode}
          onAddWaypoint={handleAddWaypoint}
          onEngageRth={handleEngageRth}
          onChangeManualInput={handleManualInput}
          onCancelDemo={handleStopAutoDemo}
        />

        {snapshot.autoDemo.active && (
          <div className="auto-demo-banner mono">
            <span className="demo-pulse-dot" />
            <span>CINEMATIC AUTO DEMO // {snapshot.autoDemo.stageText}</span>
          </div>
        )}

        <div className="ai-copilot-dock">
          <AiCopilotBar
            snapshot={snapshot}
            onExecuteCommand={handleAiCommand}
          />
        </div>

        <div className="blackbox-dock">
          <BlackboxBar
            frames={frames}
            replayIdx={replayIdx}
            isPaused={isPaused}
            onScrub={handleScrub}
            onTogglePlay={handleTogglePlay}
            onReturnToLive={handleReturnToLive}
            onExportLog={handleExportLog}
          />
        </div>

        <section className="dock-bottom-left">
          <ThrusterBars snapshot={snapshot} />
          <EventLogStream logs={logs} onClear={handleClearLogs} />
        </section>

        <aside className="dock-right">
          <TelemetryCharts
            historyRef={historyRef}
            markersRef={markersRef}
            replayTimeRef={replayTimeRef}
            snapshot={snapshot}
          />
          <FaultInjectionPanel
            faults={faults}
            snapshot={snapshot}
            onUpdateFault={handleUpdateFault}
            onSelectScenario={handleSelectScenario}
            onTriggerCascade={handleTriggerCascade}
            onSpawnObstacle={handleSpawnObstacle}
            onApplyMitigation={handleApplyMitigation}
          />
        </aside>
      </main>
    </div>
  );
}

export default App;
