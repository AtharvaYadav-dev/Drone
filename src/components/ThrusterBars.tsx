import React from 'react';
import { TelemetrySnapshot, VEHICLE_LABELS } from '../types/telemetry';

interface ThrusterBarsProps {
  snapshot: TelemetrySnapshot;
}

function getHeatTier(pct: number, isFailsafe: boolean): 'cool' | 'green' | 'amber' | 'hot' {
  if (isFailsafe || pct >= 85) return 'hot';
  if (pct >= 68) return 'amber';
  if (pct >= 45) return 'green';
  return 'cool';
}

export const ThrusterBars: React.FC<ThrusterBarsProps> = ({ snapshot }) => {
  const labels = VEHICLE_LABELS[snapshot.vehicleMode];
  const avgLoad =
    snapshot.actuators.reduce((acc, a) => acc + a.outputPct, 0) /
    Math.max(1, snapshot.actuators.length);
  const thrustCap = snapshot.power.thrustCapPct;
  const isCapped = thrustCap < 94;
  const isFailsafe = snapshot.flightMode === 'SAFE_FAILSAFE';

  return (
    <div className="panel glass-panel thruster-panel">
      <div className="panel-header">
        <div className="panel-title-group">
          <span
            className="status-led"
            data-state={
              thrustCap < 72 || avgLoad > 84
                ? 'crit'
                : isCapped || avgLoad > 70
                  ? 'warn'
                  : 'ok'
            }
          />
          <span className="panel-title">{labels.actuatorGroupTitle}</span>
          <span className="micro-tag mono">
            ACT.{snapshot.actuators.length === 6 ? '06' : '04'}
          </span>
          {isCapped && (
            <span className="mini-pill mono pill-warn">
              CAP {Math.round(thrustCap)}%
            </span>
          )}
        </div>
        <div className="panel-meta mono">
          <span>AVG {avgLoad.toFixed(0)}%</span>
          <span className="sep">|</span>
          <span>{snapshot.power.powerWatts.toFixed(0)} W</span>
          {snapshot.vehicleMode === 'ROV' && (
            <>
              <span className="sep">|</span>
              <span>TETHER {snapshot.link.tetherTensionN.toFixed(0)}N</span>
            </>
          )}
        </div>
      </div>

      <div
        className={`thruster-grid ${
          snapshot.actuators.length === 6 ? 'thruster-grid-6' : 'thruster-grid-4'
        }`}
      >
        {snapshot.actuators.map((act) => {
          const tier = getHeatTier(act.outputPct, isFailsafe);
          return (
            <div key={act.id} className="thruster-item">
              <div className="thruster-top">
                <div className="thruster-id-wrap">
                  <span className="thruster-label mono">{act.label}</span>
                  <span className="thruster-sub">{act.sublabel}</span>
                </div>
                <span className={`thruster-pct mono heat-${tier}-text`}>
                  {act.outputPct.toFixed(0)}%
                </span>
              </div>
              <div className="thruster-track">
                <div
                  className={`thruster-fill heat-${tier}`}
                  style={{ width: `${Math.min(100, Math.max(0, act.outputPct))}%` }}
                />
                {isCapped && (
                  <div
                    className="thruster-cap-shade"
                    style={{ left: `${thrustCap}%`, width: `${100 - thrustCap}%` }}
                    title={`Power sag thrust limit: ${Math.round(thrustCap)}%`}
                  />
                )}
                <div className="thruster-tick" style={{ left: '68%' }} />
                <div className="thruster-tick tick-crit" style={{ left: '85%' }} />
              </div>
              <div className="thruster-foot mono">
                <span>{act.rpm.toLocaleString()} RPM</span>
                <span>{act.tempC.toFixed(0)}°C</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
