import React from 'react';
import { AlertTriangle, Anchor, Lock, Plane, Radio, ShieldAlert } from 'lucide-react';
import {
  FlightMode,
  TelemetrySnapshot,
  VEHICLE_LABELS,
  VehicleMode,
} from '../types/telemetry';

interface TopCommandBarProps {
  snapshot: TelemetrySnapshot;
  onChangeVehicleMode: (mode: VehicleMode) => void;
  onChangeFlightMode: (mode: FlightMode) => void;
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
  onChangeVehicleMode,
  onChangeFlightMode,
}) => {
  const labels = VEHICLE_LABELS[snapshot.vehicleMode];
  const isFailsafe = snapshot.flightMode === 'SAFE_FAILSAFE';
  const hasFault = snapshot.activeFaultCount > 0 || isFailsafe;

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
            onClick={() => onChangeVehicleMode('UAV')}
          >
            <Plane size={12} />
            <span>UAV DRONE</span>
          </button>
          <button
            type="button"
            className={`mode-btn ${snapshot.vehicleMode === 'ROV' ? 'active rov' : ''}`}
            onClick={() => onChangeVehicleMode('ROV')}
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
              snapshot.power.voltage < 20.8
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

      {/* Right Fault Status + Flight Mode Selector & Badge */}
      <div className="topbar-right">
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
          {(['AUTO', 'HOLD', 'SAFE_FAILSAFE'] as FlightMode[]).map((m) => (
            <button
              key={m}
              type="button"
              className={`fm-btn fm-${m.toLowerCase()} ${
                snapshot.flightMode === m ? 'is-active' : ''
              }`}
              onClick={() => onChangeFlightMode(m)}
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
