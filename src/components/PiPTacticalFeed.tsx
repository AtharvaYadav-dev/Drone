import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Home } from 'lucide-react';
import { avionicsAudio } from '../audio/avionicsAudio';
import { TelemetrySnapshot } from '../types/telemetry';

type PiPTab = 'EO_SONAR' | 'TAC_MAP';

interface PiPTacticalFeedProps {
  snapshotRef: React.MutableRefObject<TelemetrySnapshot>;
  snapshot: TelemetrySnapshot;
  onAddWaypoint: (x: number, z: number) => void;
  onEngageRth: () => void;
}

export const PiPTacticalFeed: React.FC<PiPTacticalFeedProps> = ({
  snapshotRef,
  snapshot,
  onAddWaypoint,
  onEngageRth,
}) => {
  const [tab, setTab] = useState<PiPTab>('EO_SONAR');
  const [collapsed, setCollapsed] = useState(false);
  const tabRef = useRef<PiPTab>('EO_SONAR');
  tabRef.current = tab;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (collapsed) return;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    let animId = 0;
    const resize = () => {
      const rect = wrap.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    };
    const obs = new ResizeObserver(resize);
    obs.observe(wrap);
    resize();

    const frame = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx || w < 10 || h < 10) {
        animId = requestAnimationFrame(frame);
        return;
      }

      const s = snapshotRef.current;
      const isUAV = s.vehicleMode === 'UAV';

      ctx.save();
      ctx.scale(dpr, dpr);

      if (tabRef.current === 'TAC_MAP') {
        // Live Top-Down 2D Tactical Radar with Glowing Sweep Wedge
        ctx.fillStyle = '#030812';
        ctx.fillRect(0, 0, w, h);

        const cx = w * 0.5;
        const cy = h * 0.5;
        const maxR = Math.min(w, h) * 0.43;
        const scale = maxR / s.geofenceRadiusM;

        // Animated neon radar sweep wedge
        const sweepAng = (s.missionElapsedSec * 1.8) % (Math.PI * 2);
        const sweepGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, maxR);
        sweepGrad.addColorStop(0, isUAV ? 'rgba(34, 211, 238, 0.3)' : 'rgba(45, 212, 191, 0.34)');
        sweepGrad.addColorStop(1, 'rgba(34, 211, 238, 0.03)');
        ctx.fillStyle = sweepGrad;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, maxR, sweepAng - 0.55, sweepAng);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = isUAV ? 'rgba(34, 211, 238, 0.7)' : 'rgba(45, 212, 191, 0.75)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(sweepAng) * maxR, cy + Math.sin(sweepAng) * maxR);
        ctx.stroke();

        // Radar range rings & crosshairs
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.lineWidth = 1;
        for (const frac of [0.33, 0.66, 1]) {
          ctx.beginPath();
          ctx.arc(cx, cy, maxR * frac, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(cx - maxR, cy);
        ctx.lineTo(cx + maxR, cy);
        ctx.moveTo(cx, cy - maxR);
        ctx.lineTo(cx, cy + maxR);
        ctx.stroke();

        // Geofence perimeter
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isUAV
          ? 'rgba(56, 189, 248, 0.45)'
          : 'rgba(45, 212, 191, 0.5)';
        ctx.beginPath();
        ctx.arc(cx, cy, maxR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();

        const toMap = (wx: number, wz: number) => ({
          x: cx + wx * scale,
          y: cy - wz * scale,
        });

        // Mission path polygon
        ctx.beginPath();
        s.waypoints.forEach((wp, idx) => {
          const p = toMap(wp.x, wp.z);
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.36)';
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // Waypoints
        ctx.font = '600 7.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        s.waypoints.forEach((wp, idx) => {
          const p = toMap(wp.x, wp.z);
          const isTgt = idx === s.activeWaypointIdx;
          const col = isTgt
            ? '#34D399'
            : wp.id === 'HOME'
              ? '#FBBF24'
              : '#38BDF8';
          ctx.fillStyle = col;
          ctx.fillRect(p.x - 2.2, p.y - 2.2, 4.4, 4.4);
          ctx.fillText(wp.id, p.x, p.y - 5);
        });

        // RTH dashed vector
        const vehP = toMap(s.position.x, s.position.z);
        const homeP = toMap(s.waypoints[0].x, s.waypoints[0].z);
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle =
          s.rthActive || s.flightMode === 'SAFE_FAILSAFE'
            ? 'rgba(245, 158, 11, 0.9)'
            : 'rgba(245, 158, 11, 0.4)';
        ctx.beginPath();
        ctx.moveTo(vehP.x, vehP.y);
        ctx.lineTo(homeP.x, homeP.y);
        ctx.stroke();
        ctx.restore();

        // Obstacle hazard & avoidance arc
        if (s.obstacle.active) {
          const op = toMap(s.obstacle.x, s.obstacle.z);
          ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
          ctx.strokeStyle = '#F43F5E';
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(op.x, op.y, Math.max(4, s.obstacle.radiusM * scale), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          if (s.obstacle.avoidanceArc.length > 1) {
            ctx.beginPath();
            s.obstacle.avoidanceArc.forEach((ap, i) => {
              const mp = toMap(ap.x, ap.z);
              if (i === 0) ctx.moveTo(mp.x, mp.y);
              else ctx.lineTo(mp.x, mp.y);
            });
            ctx.strokeStyle = '#34D399';
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
        }

        // Swarm Wingmen blips & mesh links
        if (s.swarmMode === 'SWARM_X3') {
          s.wingmen.forEach((wm) => {
            const wp = toMap(wm.x, wm.z);
            ctx.strokeStyle = 'rgba(168, 85, 247, 0.65)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(vehP.x, vehP.y);
            ctx.lineTo(wp.x, wp.y);
            ctx.stroke();

            ctx.fillStyle = '#C084FC';
            ctx.beginPath();
            ctx.arc(wp.x, wp.y, 2.8, 0, Math.PI * 2);
            ctx.fill();
          });
        }

        // CEP Uncertainty halo
        if (s.nav.posUncertaintyM > 1.2) {
          ctx.strokeStyle =
            s.nav.lockState === 'LOST' ? '#FF3B30' : '#F59E0B';
          ctx.fillStyle =
            s.nav.lockState === 'LOST'
              ? 'rgba(255, 59, 48, 0.16)'
              : 'rgba(245, 158, 11, 0.14)';
          const rPx = Math.max(5, s.nav.posUncertaintyM * scale);
          ctx.beginPath();
          ctx.arc(vehP.x, vehP.y, rPx, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Vehicle FOV cone & icon
        const hdgRad = ((s.attitude.yaw - 90) * Math.PI) / 180;
        ctx.fillStyle = isUAV
          ? 'rgba(34, 211, 238, 0.24)'
          : 'rgba(45, 212, 191, 0.28)';
        ctx.beginPath();
        ctx.moveTo(vehP.x, vehP.y);
        ctx.arc(vehP.x, vehP.y, 18, hdgRad - 0.42, hdgRad + 0.42);
        ctx.closePath();
        ctx.fill();

        ctx.save();
        ctx.translate(vehP.x, vehP.y);
        ctx.rotate((s.attitude.yaw * Math.PI) / 180);
        ctx.fillStyle =
          s.flightMode === 'SAFE_FAILSAFE'
            ? '#FF3B30'
            : isUAV
              ? '#22D3EE'
              : '#5EEAD4';
        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.lineTo(4, 4);
        ctx.lineTo(0, 2);
        ctx.lineTo(-4, 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

        // Click hint micro-label
        ctx.font = '600 7px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(148, 163, 184, 0.7)';
        ctx.textAlign = 'left';
        ctx.fillText('CLICK MAP TO ADD WP', 5, h - 4);
      } else if (isUAV) {
        // Vivid Ironbow Thermal FLIR Palette (Deep Violet -> Magenta -> Fiery Orange -> Yellow-White)
        const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
        bgGrad.addColorStop(0, '#13072E');
        bgGrad.addColorStop(0.45, '#4A0E4E');
        bgGrad.addColorStop(0.78, '#9A2A3B');
        bgGrad.addColorStop(1, '#C2410C');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // Thermal contour bands
        ctx.lineWidth = 1.4;
        for (let r = 0; r < 5; r++) {
          const yBase = h * 0.36 + r * 15;
          ctx.strokeStyle =
            r >= 3
              ? 'rgba(251, 146, 60, 0.45)'
              : 'rgba(217, 70, 239, 0.32)';
          ctx.beginPath();
          for (let x = 0; x <= w; x += 8) {
            const y =
              yBase +
              Math.sin(x * 0.055 + s.missionElapsedSec * 0.8 + r) * 5.5 +
              Math.cos(x * 0.11 - s.attitude.yaw * 0.03) * 3.5;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        // Ironbow Thermal Hotspot / Target or Obstacle
        const tgtX =
          w * 0.5 + Math.sin(s.missionElapsedSec * 0.7) * 28 - s.attitude.roll * 0.6;
        const tgtY =
          h * 0.52 + Math.cos(s.missionElapsedSec * 0.5) * 10 - s.attitude.pitch * 0.6;
        const boxSize = s.obstacle.active ? 28 : 22;

        const hotGrad = ctx.createRadialGradient(tgtX, tgtY, 1, tgtX, tgtY, 18);
        hotGrad.addColorStop(0, '#FEF9C3'); // bright yellow-white core
        hotGrad.addColorStop(0.35, '#F97316'); // fiery orange
        hotGrad.addColorStop(0.7, 'rgba(219, 39, 119, 0.6)'); // magenta
        hotGrad.addColorStop(1, 'rgba(30, 27, 75, 0)');
        ctx.fillStyle = hotGrad;
        ctx.beginPath();
        ctx.arc(tgtX, tgtY, 18, 0, Math.PI * 2);
        ctx.fill();

        const bx = tgtX - boxSize * 0.5;
        const by = tgtY - boxSize * 0.5;
        ctx.strokeStyle = s.obstacle.active ? '#FF3B30' : '#34D399';
        ctx.lineWidth = 1.5;
        const cLen = 5;
        ctx.beginPath();
        ctx.moveTo(bx, by + cLen);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx + cLen, by);
        ctx.moveTo(bx + boxSize - cLen, by);
        ctx.lineTo(bx + boxSize, by);
        ctx.lineTo(bx + boxSize, by + cLen);
        ctx.moveTo(bx, by + boxSize - cLen);
        ctx.lineTo(bx, by + boxSize);
        ctx.lineTo(bx + cLen, by + boxSize);
        ctx.moveTo(bx + boxSize - cLen, by + boxSize);
        ctx.lineTo(bx + boxSize, by + boxSize);
        ctx.lineTo(bx + boxSize, by + boxSize - cLen);
        ctx.stroke();

        ctx.font = '600 7.5px "JetBrains Mono", monospace';
        ctx.fillStyle = s.obstacle.active || s.flightMode === 'SAFE_FAILSAFE' ? '#FECACA' : '#A7F3D0';
        const tempC = (38.4 + Math.sin(s.missionElapsedSec * 1.3) * 0.4).toFixed(1);
        ctx.fillText(
          s.obstacle.active ? `HAZARD-01 // ${tempC}°C` : `TRK-01 // ${tempC}°C`,
          bx,
          by - 3
        );

        // Alert flash border inside EO-IR when FAILSAFE or fault active
        if (s.flightMode === 'SAFE_FAILSAFE') {
          const blink = Math.sin(s.missionElapsedSec * 10) > 0;
          if (blink) {
            ctx.strokeStyle = 'rgba(255, 59, 48, 0.9)';
            ctx.lineWidth = 2.5;
            ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
            ctx.fillStyle = 'rgba(255, 59, 48, 0.85)';
            ctx.fillRect(6, 5, 86, 12);
            ctx.fillStyle = '#FEF2F2';
            ctx.fillText('! FAULT ALERT !', 9, 13.5);
          }
        }

        // Center Crosshair Reticle
        ctx.strokeStyle = 'rgba(254, 240, 138, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(w * 0.5 - 12, h * 0.5);
        ctx.lineTo(w * 0.5 - 4, h * 0.5);
        ctx.moveTo(w * 0.5 + 4, h * 0.5);
        ctx.lineTo(w * 0.5 + 12, h * 0.5);
        ctx.moveTo(w * 0.5, h * 0.5 - 12);
        ctx.lineTo(w * 0.5, h * 0.5 - 4);
        ctx.moveTo(w * 0.5, h * 0.5 + 4);
        ctx.lineTo(w * 0.5, h * 0.5 + 12);
        ctx.stroke();

        // Ironbow Thermal Palette Bar on right edge
        const barGrad = ctx.createLinearGradient(0, 8, 0, h - 18);
        barGrad.addColorStop(0, '#FEF9C3');
        barGrad.addColorStop(0.35, '#F97316');
        barGrad.addColorStop(0.7, '#BE185D');
        barGrad.addColorStop(1, '#1E1B4B');
        ctx.fillStyle = barGrad;
        ctx.fillRect(w - 8, 8, 4, h - 26);

        ctx.fillStyle = '#FEF08A';
        ctx.fillText(
          `EO-IR WHOT • 4.0x • LRF ${(s.verticalPos * 1.15).toFixed(1)}m`,
          6,
          h - 5
        );
      } else {
        // Vivid Bioluminescent Acoustic Multibeam Sonar (ROV)
        ctx.fillStyle = '#020B16';
        ctx.fillRect(0, 0, w, h);

        const ox = w * 0.5;
        const oy = h - 10;
        const maxR = h - 18;

        ctx.strokeStyle = 'rgba(34, 211, 238, 0.25)';
        ctx.lineWidth = 1;
        for (const f of [0.33, 0.66, 1]) {
          ctx.beginPath();
          ctx.arc(ox, oy, maxR * f, -Math.PI * 0.85, -Math.PI * 0.15);
          ctx.stroke();
        }

        const sweepAng =
          -Math.PI * 0.5 + Math.sin(s.missionElapsedSec * 2.1) * 0.95;
        const grad = ctx.createLinearGradient(
          ox,
          oy,
          ox + Math.cos(sweepAng) * maxR,
          oy + Math.sin(sweepAng) * maxR
        );
        grad.addColorStop(0, 'rgba(45, 212, 191, 0.58)');
        grad.addColorStop(0.6, 'rgba(34, 211, 238, 0.22)');
        grad.addColorStop(1, 'rgba(168, 85, 247, 0.06)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.arc(ox, oy, maxR, sweepAng - 0.22, sweepAng + 0.05);
        ctx.closePath();
        ctx.fill();

        const echoAngle =
          -Math.PI * 0.5 + Math.sin(s.missionElapsedSec * 0.4) * 0.35;
        const echoDist = s.obstacle.active
          ? Math.min(0.85, Math.max(0.25, s.obstacle.distanceM / 30))
          : 0.62;
        const ex = ox + Math.cos(echoAngle) * maxR * echoDist;
        const ey = oy + Math.sin(echoAngle) * maxR * echoDist;
        ctx.fillStyle = s.obstacle.active ? '#FF3B30' : '#2DD4BF';
        ctx.beginPath();
        ctx.arc(ex, ey, s.obstacle.active ? 5.5 : 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = s.obstacle.active ? '#FF3B30' : '#34D399';
        ctx.strokeRect(ex - 9, ey - 9, 18, 18);

        ctx.font = '600 7.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#67E8F9';
        ctx.fillText(
          `SONAR 750KHZ • RNG ${
            s.obstacle.active
              ? s.obstacle.distanceM.toFixed(1)
              : (18.4 + Math.sin(s.missionElapsedSec) * 1.2).toFixed(1)
          }m`,
          6,
          12
        );
      }

      ctx.restore();
      animId = requestAnimationFrame(frame);
    };

    animId = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(animId);
      obs.disconnect();
    };
  }, [collapsed, snapshotRef]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (tab !== 'TAC_MAP' || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const xPx = e.clientX - rect.left;
    const yPx = e.clientY - rect.top;
    const w = rect.width;
    const h = rect.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const maxR = Math.min(w, h) * 0.43;
    const scale = maxR / snapshot.geofenceRadiusM;
    const wx = (xPx - cx) / scale;
    const wz = (cy - yPx) / scale;
    avionicsAudio.playClick();
    onAddWaypoint(wx, wz);
  };

  return (
    <div
      className={`panel glass-panel pip-panel ${
        collapsed ? 'pip-collapsed' : ''
      } ${snapshot.flightMode === 'SAFE_FAILSAFE' ? 'pip-alert' : ''}`}
    >
      <div className="panel-header pip-header">
        <div className="pip-tabs mono">
          <button
            type="button"
            className={`pip-tab ${tab === 'EO_SONAR' ? 'active' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              setTab('EO_SONAR');
            }}
          >
            {snapshot.vehicleMode === 'UAV' ? 'EO-IR THERMAL' : 'SONAR / IR'}
          </button>
          <button
            type="button"
            className={`pip-tab ${tab === 'TAC_MAP' ? 'active' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              setTab('TAC_MAP');
            }}
          >
            TAC RADAR
          </button>
        </div>

        <div className="pip-actions">
          <button
            type="button"
            className={`btn-rth-xs mono ${snapshot.rthActive ? 'active' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              onEngageRth();
            }}
            title="Engage Return-to-Home (HOME/RTH)"
          >
            <Home size={9} />
            <span>RTH</span>
          </button>

          <button
            type="button"
            className="btn-ghost-xs mono"
            onClick={() => {
              avionicsAudio.playClick();
              setCollapsed((c) => !c);
            }}
            title={collapsed ? 'Expand PiP Feed' : 'Collapse PiP Feed'}
          >
            {collapsed ? <ChevronDown size={10} /> : <ChevronUp size={10} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="pip-canvas-wrap" ref={wrapRef}>
          <canvas
            ref={canvasRef}
            className={`pip-canvas ${tab === 'TAC_MAP' ? 'pip-clickable' : ''}`}
            onClick={handleCanvasClick}
            title={
              tab === 'TAC_MAP'
                ? 'Click anywhere on radar to drop a new waypoint'
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
};
