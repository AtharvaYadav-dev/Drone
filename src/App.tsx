import { useCallback, useEffect, useRef, useState } from 'react';
import { avionicsAudio } from './audio/avionicsAudio';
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
  ScenarioPreset,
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

  // Blackbox Replay & Audio states
  const [replayIdx, setReplayIdx] = useState<number | null>(null);
  const [isPaused, setIsPaused] = useState(false);
  const replayIdxRef = useRef<number | null>(null);
  const isPausedRef = useRef(false);
  replayIdxRef.current = replayIdx;
  isPausedRef.current = isPaused;

  const [audioEnabled, setAudioEnabled] = useState(false);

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
              // Caught up to live!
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
    // Any live operator command returns to live stream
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
      engineRef.current!.setVehicleMode(mode);
      syncControlState();
    },
    [syncControlState]
  );

  const handleFlightMode = useCallback(
    (mode: FlightMode) => {
      engineRef.current!.setFlightMode(mode);
      syncControlState();
    },
    [syncControlState]
  );

  const handleUpdateFault = useCallback(
    (
      key: FaultKey,
      patch: Partial<{ enabled: boolean; severity: number }>
    ) => {
      engineRef.current!.updateFault(key, patch);
      syncControlState();
    },
    [syncControlState]
  );

  const handleSelectScenario = useCallback(
    (preset: Exclude<ScenarioPreset, 'CUSTOM'>) => {
      engineRef.current!.applyScenario(preset);
      syncControlState();
    },
    [syncControlState]
  );

  const handleTriggerCascade = useCallback(() => {
    engineRef.current!.triggerCascadeFault();
    syncControlState();
  }, [syncControlState]);

  const handleSpawnObstacle = useCallback(() => {
    engineRef.current!.spawnObstacle();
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
      />

      <main className="tactical-stage">
        {/* Full-Bleed Dominant 3D Attitude & Environment Viewport + PiP */}
        <AttitudeViewport
          snapshotRef={snapshotRef}
          snapshot={snapshot}
          isReplay={replayIdx !== null}
        />

        {/* Slim Blackbox Replay Scrubber along bottom edge of clear 3D viewport */}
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

        {/* Bottom-Left Translucent Glass Dock: Actuators + FSM Event Log */}
        <section className="dock-bottom-left">
          <ThrusterBars snapshot={snapshot} />
          <EventLogStream logs={logs} onClear={handleClearLogs} />
        </section>

        {/* Right Translucent Glass Dock: Telemetry Charts + Fault Injection & Causal Chain */}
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
          />
        </aside>
      </main>
    </div>
  );
}

export default App;
