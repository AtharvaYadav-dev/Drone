import { useCallback, useEffect, useRef, useState } from 'react';
import { AttitudeViewport } from './components/AttitudeViewport';
import { EventLogStream } from './components/EventLogStream';
import { FaultInjectionPanel } from './components/FaultInjectionPanel';
import { TelemetryCharts } from './components/TelemetryCharts';
import { ThrusterBars } from './components/ThrusterBars';
import { TopCommandBar } from './components/TopCommandBar';
import { TelemetryEngine } from './sim/telemetryEngine';
import {
  ChartEventMarker,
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

  const [snapshot, setSnapshot] = useState<TelemetrySnapshot>(initialSnapshotRef.current);
  const [faults, setFaults] = useState<FaultConfig>(() => engineRef.current!.getFaults());
  const [logs, setLogs] = useState<LogEvent[]>(() => engineRef.current!.getLogs());

  useEffect(() => {
    const engine = engineRef.current!;
    let animId = 0;
    let lastTime = performance.now();
    let lastLogHeadId = engine.getLogs()[0]?.id ?? '';
    let lastLogCount = engine.getLogs().length;

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const next = engine.step(dt);
      snapshotRef.current = next;
      historyRef.current = engine.getChartHistory();
      markersRef.current = engine.getChartMarkers();
      setSnapshot(next);
      setFaults({ ...engine.getFaults() });

      const currentLogs = engine.getLogs();
      const headId = currentLogs[0]?.id ?? '';
      if (headId !== lastLogHeadId || currentLogs.length !== lastLogCount) {
        lastLogHeadId = headId;
        lastLogCount = currentLogs.length;
        setLogs([...currentLogs]);
      }

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animId);
  }, []);

  const syncControlState = useCallback(() => {
    const engine = engineRef.current!;
    setFaults({ ...engine.getFaults() });
    setLogs([...engine.getLogs()]);
    const immediate = engine.step(0.001);
    snapshotRef.current = immediate;
    historyRef.current = engine.getChartHistory();
    markersRef.current = engine.getChartMarkers();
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
        onChangeVehicleMode={handleVehicleMode}
        onChangeFlightMode={handleFlightMode}
      />

      <main className="tactical-stage">
        {/* Full-Bleed Dominant 3D Attitude & Environment Viewport */}
        <AttitudeViewport snapshotRef={snapshotRef} snapshot={snapshot} />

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
            snapshot={snapshot}
          />
          <FaultInjectionPanel
            faults={faults}
            snapshot={snapshot}
            onUpdateFault={handleUpdateFault}
            onSelectScenario={handleSelectScenario}
            onTriggerCascade={handleTriggerCascade}
          />
        </aside>
      </main>
    </div>
  );
}

export default App;
