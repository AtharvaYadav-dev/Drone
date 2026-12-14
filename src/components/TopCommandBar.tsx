import React, { useState } from 'react';
import {
  AlertTriangle,
  Anchor,
  Lock,
  Plane,
  Play,
  Radio,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { avionicsAudio } from '../audio/avionicsAudio';
import {
  FailsafeLimits,
  FlightMode,
  TelemetrySnapshot,
  VEHICLE_LABELS,
  VehicleMode,
} from '../types/telemetry';

interface TopCommandBarProps {
  snapshot: TelemetrySnapshot;
  audioEnabled: boolean;
  onToggleAudio: () => void;
  onUpdateLimits: (patch: Partial<FailsafeLimits>) => void;
  onChangeVehicleMode: (mode: VehicleMode) => void;
  onChangeFlightMode: (mode: FlightMode) => void;
  onStartAutoDemo: () => void;
  onStopAutoDemo: () => void;
}

function formatMissionTime(sec: number): string {
  const total = Math.floor(sec);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const rem = total % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export const TopCommandBar: React.FC<TopCommandBarProps> = ({
  snapshot,
  audioEnabled,
  onToggleAudio,
  onUpdateLimits,
  onChangeVehicleMode,
  onChangeFlightMode,
  onStartAutoDemo,
  onStopAutoDemo,
}) => {
  const [limitsOpen, setLimitsOpen] = useState(false);
  const labels = VEHICLE_LABELS[snapshot.vehicleMode];
  const isFailsafe = snapshot.flightMode === 'SAFE_FAILSAFE';
  const hasFault = snapshot.activeFaultCount > 0 || isFailsafe;
  const isUAV = snapshot.vehicleMode === 'UAV';

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand-block">
          <div className="brand-mark">
            <span className="brand-core" />
          </div>
          <div>
            <div className="brand-title">AEGIS-NAV // TACTICAL GCS</div>
            <div className="brand-sub mono">
              SYS.01 • EKF-60HZ • <Lock size={9} style={{ display: 'inline', verticalAlign: '-1px' }} /> LINK-ENCRYPTED • T+{formatMissionTime(snapshot.missionElapsedSec)}
            </div>
          </div>
        </div>

        {/* Vehicle Mode Switcher */}
        <div className="mode-switcher" role="group" aria-label="Vehicle Platform">
          <button
            type="button"
            className={`mode-btn ${snapshot.vehicleMode === 'UAV' ? 'active uav' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              onChangeVehicleMode('UAV');
            }}
          >
            <Plane size={12} />
            <span>UAV DRONE</span>
          </button>
          <button
            type="button"
            className={`mode-btn ${snapshot.vehicleMode === 'ROV' ? 'active rov' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              onChangeVehicleMode('ROV');
            }}
          >
            <Anchor size={12} />
            <span>UNDERWATER ROV</span>
          </button>
        </div>
      </div>

      {/* Center Summary Strip */}
      <div className="topbar-metrics mono">
        <div className="top-stat">
          <span className="top-stat-k">{labels.verticalShort}</span>
          <span className="top-stat-v">
            {snapshot.verticalPos.toFixed(1)}m
            {snapshot.vehicleMode === 'ROV' ? ` (${snapshot.pressureBar.toFixed(1)}b)` : ''}
          </span>
        </div>
        <div className="top-stat">
          <span className="top-stat-k">{labels.disturbanceShort}</span>
          <span className="top-stat-v">{snapshot.disturbance.speed.toFixed(1)} m/s</span>
        </div>
        <div className="top-stat">
          <span className="top-stat-k">BUS / CAP</span>
          <span
            className={`top-stat-v ${
              snapshot.power.voltage < snapshot.limits.critVoltRth
                ? 'text-crit'
                : snapshot.power.voltage < 22.2
                  ? 'text-warn'
                  : 'text-ok'
            }`}
          >
            {snapshot.power.voltage.toFixed(1)}V / {Math.round(snapshot.power.thrustCapPct)}%
          </span>
        </div>
        <div className="top-stat">
          <span className="top-stat-k">
            <Radio size={9} style={{ display: 'inline', marginRight: 3 }} />
            {snapshot.link.transportLabel}
          </span>
          <span
            className={`top-stat-v ${
              snapshot.link.latencyMs > 300
                ? 'text-crit'
                : snapshot.link.latencyMs > 110
                  ? 'text-warn'
                  : ''
            }`}
          >
            {Math.round(snapshot.link.latencyMs)}ms
          </span>
        </div>
      </div>

      {/* Right Tools: AUTO DEMO, LIMITS Popover, AUDIO Toggle, Fault Pill, Flight Mode */}
      <div className="topbar-right">
        <button
          type="button"
          className={`auto-demo-btn mono ${snapshot.autoDemo.active ? 'running' : ''}`}
          onClick={() => {
            avionicsAudio.playClick();
            if (snapshot.autoDemo.active) onStopAutoDemo();
            else onStartAutoDemo();
          }}
          title={
            snapshot.autoDemo.active
              ? snapshot.autoDemo.stageText
              : 'Launch 20-second choreographed mission showcase'
          }
        >
          {snapshot.autoDemo.active ? <Square size={10} /> : <Play size={10} />}
          <span>
            {snapshot.autoDemo.active
              ? `STOP DEMO ${snapshot.autoDemo.elapsedSec.toFixed(0)}/20s`
              : 'AUTO DEMO'}
          </span>
        </button>

        <div className="limits-wrap">
          <button
            type="button"
            className={`top-tool-btn mono ${limitsOpen ? 'active' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              setLimitsOpen((o) => !o);
            }}
            title="Configure live failsafe thresholds"
          >
            <SlidersHorizontal size={11} />
            <span>LIMITS</span>
          </button>

          {limitsOpen && (
            <div className="limits-popover glass-panel mono">
              <div className="limits-head">
                <span>FAILSAFE GATE THRESHOLDS</span>
                <button
                  type="button"
                  className="btn-ghost-xs"
                  onClick={() => setLimitsOpen(false)}
                >
                  CLOSE
                </button>
              </div>
              <label className="limit-field">
                <div className="limit-row">
                  <span>Critical Volt RTH</span>
                  <span className="text-crit">{snapshot.limits.critVoltRth.toFixed(1)} V</span>
                </div>
                <input
                  type="range"
                  min={18.5}
                  max={24.4}
                  step={0.1}
                  value={snapshot.limits.critVoltRth}
                  onChange={(e) =>
                    onUpdateLimits({ critVoltRth: Number(e.target.value) })
                  }
                />
              </label>

              <label className="limit-field">
                <div className="limit-row">
                  <span>Max {isUAV ? 'Wind' : 'Current'} Override</span>
                  <span className="text-warn">{snapshot.limits.maxDisturbanceMs.toFixed(1)} m/s</span>
                </div>
                <input
                  type="range"
                  min={isUAV ? 6 : 0.8}
                  max={isUAV ? 25 : 4.5}
                  step={0.2}
                  value={snapshot.limits.maxDisturbanceMs}
                  onChange={(e) =>
                    onUpdateLimits({ maxDisturbanceMs: Number(e.target.value) })
                  }
                />
              </label>

              <label className="limit-field">
                <div className="limit-row">
                  <span>EKF Gate Limit</span>
                  <span className="text-warn">{snapshot.limits.ekfGateDeg.toFixed(1)}°</span>
                </div>
                <input
                  type="range"
                  min={3.0}
                  max={20.0}
                  step={0.5}
                  value={snapshot.limits.ekfGateDeg}
                  onChange={(e) =>
                    onUpdateLimits({ ekfGateDeg: Number(e.target.value) })
                  }
                />
              </label>
            </div>
          )}
        </div>

        <button
          type="button"
          className={`top-tool-btn mono ${audioEnabled ? 'audio-on' : ''}`}
          onClick={onToggleAudio}
          title={audioEnabled ? 'Mute avionics audio' : 'Enable avionics audio cues'}
        >
          {audioEnabled ? <Volume2 size={11} /> : <VolumeX size={11} />}
          <span>{audioEnabled ? 'AUDIO' : 'MUTED'}</span>
        </button>

        <div
          className={`fault-status-pill mono ${
            isFailsafe ? 'fs-crit pulse-crit' : hasFault ? 'fs-warn' : 'fs-ok'
          }`}
        >
          {hasFault && <AlertTriangle size={11} />}
          <span>
            {hasFault
              ? `FAULT ACTIVE (${snapshot.activeFaultCount})`
              : 'NOMINAL'}
          </span>
        </div>

        <div className="flight-mode-selector" role="group" aria-label="Flight Mode">
          {(['AUTO', 'HOLD', 'MANUAL', 'SAFE_FAILSAFE'] as FlightMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`fm-btn fm-${m.toLowerCase()} ${
                snapshot.flightMode === m ? 'is-active' : ''
              }`}
              onClick={() => {
                avionicsAudio.playClick();
                onChangeFlightMode(m);
              }}
            >
              {m === 'SAFE_FAILSAFE' && <ShieldAlert size={11} />}
              <span>{m === 'SAFE_FAILSAFE' ? 'FAILSAFE' : m}</span>
            </button>
          ))}
        </div>

        <div
          className={`flight-badge mono badge-${snapshot.flightMode.toLowerCase()} ${
            isFailsafe ? 'pulse-crit' : ''
          }`}
        >
          <span className="badge-dot" />
          <span>{snapshot.flightMode}</span>
        </div>
      </div>
    </header>
  );
};
