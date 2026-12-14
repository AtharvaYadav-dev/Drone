import React, { useState } from 'react';
import {
  Activity,
  BatteryWarning,
  ChevronDown,
  ChevronUp,
  Compass,
  Radio,
  Radar,
  RotateCcw,
  ShieldAlert,
  Waves,
  Wind,
  Zap,
} from 'lucide-react';
import { avionicsAudio } from '../audio/avionicsAudio';
import {
  FaultConfig,
  FaultKey,
  MitigationId,
  ScenarioPreset,
  TelemetrySnapshot,
} from '../types/telemetry';

interface FaultInjectionPanelProps {
  faults: FaultConfig;
  snapshot: TelemetrySnapshot;
  onUpdateFault: (
    key: FaultKey,
    patch: Partial<{ enabled: boolean; severity: number }>
  ) => void;
  onSelectScenario: (preset: Exclude<ScenarioPreset, 'CUSTOM'>) => void;
  onTriggerCascade: () => void;
  onSpawnObstacle: () => void;
  onApplyMitigation: (id: MitigationId) => void;
}

export const FaultInjectionPanel: React.FC<FaultInjectionPanelProps> = ({
  faults,
  snapshot,
  onUpdateFault,
  onSelectScenario,
  onTriggerCascade,
  onSpawnObstacle,
  onApplyMitigation,
}) => {
  const [collapsed, setCollapsed] = useState(false);
  const isUAV = snapshot.vehicleMode === 'UAV';

  const faultDefs: Array<{
    key: FaultKey;
    title: string;
    critAt: number;
    liveMetric: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'batterySag',
      title: 'Battery Sag',
      critAt: 72,
      liveMetric: `Δ-${snapshot.power.sagVolts.toFixed(1)}V • CAP ${Math.round(
        snapshot.power.thrustCapPct
      )}%`,
      icon: <BatteryWarning size={13} />,
    },
    {
      key: 'navDropout',
      title: isUAV ? 'Nav / GPS Dropout' : 'Nav / DVL Dropout',
      critAt: 80,
      liveMetric: `±${snapshot.nav.posUncertaintyM.toFixed(1)}m • ${
        snapshot.nav.lockState
      }`,
      icon: <Compass size={13} />,
    },
    {
      key: 'imuDrift',
      title: 'IMU Drift',
      critAt: 78,
      liveMetric: `EKF ${snapshot.imuInnovationDeg.toFixed(1)}°`,
      icon: <Activity size={13} />,
    },
    {
      key: 'packetLoss',
      title: 'Link Packet Loss',
      critAt: 74,
      liveMetric: `${Math.round(snapshot.link.latencyMs)}ms • ${Math.round(
        snapshot.link.packetLossPct
      )}%`,
      icon: <Radio size={13} />,
    },
  ];

  const isHoldActive = snapshot.flightMode === 'HOLD';
  const isFailsafeActive = snapshot.flightMode === 'SAFE_FAILSAFE';
  const passedHold =
    isHoldActive ||
    (isFailsafeActive &&
      (snapshot.prevFlightMode === 'HOLD' || snapshot.cascadeActive));

  return (
    <div className="panel glass-panel fault-panel">
      <div className="panel-header">
        <div className="panel-title-group">
          <span
            className="status-led"
            data-state={
              isFailsafeActive
                ? 'crit'
                : snapshot.activeFaultCount > 0
                  ? 'warn'
                  : 'ok'
            }
          />
          <span className="panel-title">FAULT DOCK &amp; SCENARIOS</span>
          <span className="micro-tag mono">INJ.04</span>
          {snapshot.activeFaultCount > 0 && (
            <span className="mini-pill mono pill-crit">
              {snapshot.activeFaultCount} FAULT
              {snapshot.activeFaultCount > 1 ? 'S' : ''}
            </span>
          )}
        </div>
        <div className="log-controls">
          <button
            type="button"
            className="btn-ghost-xs mono"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand fault controls' : 'Collapse fault controls'}
          >
            {collapsed ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
          </button>
        </div>
      </div>

      {/* Quick Demo Action Bar */}
      <div className="demo-action-row demo-action-3">
        <button
          type="button"
          className={`demo-btn demo-cascade ${
            snapshot.cascadeActive ? 'running' : ''
          }`}
          onClick={() => {
            avionicsAudio.playClick();
            onTriggerCascade();
          }}
        >
          <Zap size={12} />
          <span>{snapshot.cascadeActive ? 'CASCADE' : 'CASCADE FAULT'}</span>
        </button>

        <button
          type="button"
          className={`demo-btn demo-obstacle ${
            snapshot.obstacle.active ? 'active' : ''
          }`}
          onClick={() => {
            avionicsAudio.playClick();
            onSpawnObstacle();
          }}
        >
          <Radar size={12} />
          <span>{snapshot.obstacle.active ? 'CLEAR OBSTACLE' : 'SPAWN OBSTACLE'}</span>
        </button>

        <button
          type="button"
          className="demo-btn demo-reset"
          onClick={() => {
            avionicsAudio.playClick();
            onSelectScenario('NOMINAL_PATROL');
          }}
        >
          <RotateCcw size={12} />
          <span>RESET</span>
        </button>
      </div>

      {/* Live FSM Transition Path */}
      <div className="fsm-chain-bar mono">
        <span className="fsm-chain-label">
          {snapshot.cascadeActive ? snapshot.cascadeStageLabel : 'FSM PATH:'}
        </span>
        {!snapshot.cascadeActive && (
          <div className="fsm-nodes">
            <span
              className={`fsm-node ${
                snapshot.flightMode === 'AUTO'
                  ? 'n-auto'
                  : passedHold || isFailsafeActive
                    ? 'n-traversed'
                    : ''
              }`}
            >
              AUTO
            </span>
            <span
              className={`fsm-arrow ${
                passedHold || isFailsafeActive ? 'arr-active' : ''
              }`}
            >
              →
            </span>
            <span
              className={`fsm-node ${
                isHoldActive
                  ? 'n-hold'
                  : isFailsafeActive && passedHold
                    ? 'n-traversed'
                    : ''
              }`}
            >
              HOLD
            </span>
            <span
              className={`fsm-arrow ${isFailsafeActive ? 'arr-crit' : ''}`}
            >
              →
            </span>
            <span
              className={`fsm-node ${isFailsafeActive ? 'n-crit' : ''}`}
            >
              SAFE_FAILSAFE
            </span>
          </div>
        )}
      </div>

      {/* Live Cause-and-Effect Causal Chain Bar */}
      <div
        className={`causal-chain-bar mono causal-${snapshot.causalChain.severity}`}
      >
        <span className="causal-tag">CAUSAL CHAIN</span>
        <span className="causal-flow">
          <span className="causal-part">{snapshot.causalChain.cause}</span>
          <span className="causal-sep">→</span>
          <span className="causal-part">{snapshot.causalChain.limit}</span>
          <span className="causal-sep">→</span>
          <span className="causal-action">{snapshot.causalChain.action}</span>
        </span>
      </div>

      {/* 1-Click Autonomous Recovery Recommendations when fault active */}
      {(snapshot.activeFaultCount > 0 || snapshot.flightMode === 'SAFE_FAILSAFE') && (
        <div className="recovery-chips-row mono">
          <span className="rec-label">MITIGATE:</span>
          {faults.batterySag.enabled && (
            <button
              type="button"
              className={`rec-chip ${
                snapshot.activeMitigations.includes('CAP_CRUISE') ? 'applied' : ''
              }`}
              onClick={() => onApplyMitigation('CAP_CRUISE')}
            >
              [CAP CRUISE 60%]
            </button>
          )}
          {(faults.navDropout.enabled || faults.imuDrift.enabled) && (
            <button
              type="button"
              className={`rec-chip ${
                snapshot.activeMitigations.includes('OPTICAL_FLOW') ? 'applied' : ''
              }`}
              onClick={() => onApplyMitigation('OPTICAL_FLOW')}
            >
              [ENABLE OPTICAL FLOW]
            </button>
          )}
          {(faults.packetLoss.enabled || snapshot.activeFaultCount >= 2 || snapshot.flightMode === 'SAFE_FAILSAFE') && (
            <button
              type="button"
              className={`rec-chip ${
                snapshot.activeMitigations.includes('ENGAGE_RTH') ? 'applied' : ''
              }`}
              onClick={() => onApplyMitigation('ENGAGE_RTH')}
            >
              [ENGAGE RTH]
            </button>
          )}
        </div>
      )}

      {!collapsed && (
        <>
          {/* Preset Scenarios */}
          <div className="scenario-row">
            <button
              type="button"
              className={`scenario-btn ${
                snapshot.scenario === 'NOMINAL_PATROL' ? 'active-ok' : ''
              }`}
              onClick={() => onSelectScenario('NOMINAL_PATROL')}
            >
              <span className="scn-dot dot-ok" />
              <div className="scn-text">
                <span className="scn-name">Nominal Patrol</span>
                <span className="scn-sub mono">AUTO // CLEAR</span>
              </div>
            </button>

            <button
              type="button"
              className={`scenario-btn ${
                snapshot.scenario === 'HIGH_DISTURBANCE' ? 'active-warn' : ''
              }`}
              onClick={() => onSelectScenario('HIGH_DISTURBANCE')}
            >
              {isUAV ? (
                <Wind size={12} className="text-warn" />
              ) : (
                <Waves size={12} className="text-warn" />
              )}
              <div className="scn-text">
                <span className="scn-name">
                  {isUAV ? 'High Gust' : 'High Current'}
                </span>
                <span className="scn-sub mono">
                  {isUAV ? '14+ m/s' : '2.4+ m/s'}
                </span>
              </div>
            </button>

            <button
              type="button"
              className={`scenario-btn ${
                snapshot.scenario === 'SENSOR_FAILSAFE' ? 'active-crit' : ''
              }`}
              onClick={() => onSelectScenario('SENSOR_FAILSAFE')}
            >
              <ShieldAlert size={12} className="text-crit" />
              <div className="scn-text">
                <span className="scn-name">Sensor Failsafe</span>
                <span className="scn-sub mono">LOCK LOSS</span>
              </div>
            </button>
          </div>

          {/* Interactive Fault Injection Toggles & Sliders */}
          <div className="fault-list">
            {faultDefs.map((def) => {
              const state = faults[def.key];
              const pct = state.enabled ? Math.round(state.severity) : 0;
              const isCrit = state.enabled && state.severity >= def.critAt;
              const isWarn = state.enabled && state.severity > 0 && !isCrit;
              const fillColor = isCrit
                ? '#FF3B30'
                : isWarn
                  ? '#F59E0B'
                  : '#94A3B8';

              return (
                <div
                  key={def.key}
                  className={`fault-row ${
                    isCrit ? 'fault-crit' : isWarn ? 'fault-warn' : ''
                  }`}
                >
                  <div className="fault-row-top">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={state.enabled}
                      className={`fault-toggle ${state.enabled ? 'on' : ''}`}
                      onClick={() =>
                        onUpdateFault(def.key, {
                          enabled: !state.enabled,
                          severity:
                            !state.enabled && state.severity === 0
                              ? 58
                              : state.severity,
                        })
                      }
                    >
                      <span className="fault-switch-track">
                        <span className="fault-switch-thumb" />
                      </span>
                      <span className="fault-icon">{def.icon}</span>
                      <span className="fault-title">{def.title}</span>
                    </button>

                    <div className="fault-val-group mono">
                      <span
                        className={`impact-badge ${
                          isCrit ? 'imp-crit' : isWarn ? 'imp-warn' : 'imp-ok'
                        }`}
                      >
                        {def.liveMetric}
                      </span>
                      <span className="fault-pct">
                        {state.enabled ? `${pct}%` : 'OFF'}
                      </span>
                    </div>
                  </div>

                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    aria-label={`${def.title} severity`}
                    value={pct}
                    className={`fault-slider ${
                      isCrit ? 'slider-crit' : isWarn ? 'slider-warn' : ''
                    }`}
                    style={{
                      background: `linear-gradient(90deg, ${fillColor} ${pct}%, #1e293b ${pct}%)`,
                    }}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      onUpdateFault(def.key, {
                        enabled: val > 0,
                        severity: val,
                      });
                    }}
                  />
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
};
