import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { avionicsAudio } from '../audio/avionicsAudio';
import { TelemetrySnapshot } from '../types/telemetry';

type PiPTab = 'TAC_MAP' | 'EO_SONAR';

interface PiPTacticalFeedProps {
  snapshotRef: React.MutableRefObject<TelemetrySnapshot>;
  snapshot: TelemetrySnapshot;
}

export const PiPTacticalFeed: React.FC<PiPTacticalFeedProps> = ({
  snapshotRef,
  snapshot,
}) => {
  const [tab, setTab] = useState<PiPTab>('TAC_MAP');
  const [collapsed, setCollapsed] = useState(false);
  const tabRef = useRef<PiPTab>('TAC_MAP');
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
        // Live Top-Down 2D Tactical Radar
        ctx.fillStyle = '#04070B';
        ctx.fillRect(0, 0, w, h);

        const cx = w * 0.5;
        const cy = h * 0.5;
        const maxR = Math.min(w, h) * 0.43;
        const scale = maxR / s.geofenceRadiusM;

        // Radar range rings & crosshairs
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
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

        // Geofence perimeter dashed circle
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = isUAV
          ? 'rgba(241, 245, 249, 0.35)'
          : 'rgba(94, 234, 212, 0.38)';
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
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Waypoints
        ctx.font = '600 7.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        s.waypoints.forEach((wp, idx) => {
          const p = toMap(wp.x, wp.z);
          const isTgt = idx === s.activeWaypointIdx;
          const col = isTgt
            ? '#10B981'
            : wp.id === 'HOME'
              ? '#F59E0B'
              : '#94A3B8';
          ctx.fillStyle = col;
          ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
          ctx.fillText(wp.id, p.x, p.y - 5);
        });

        // RTH dashed vector from vehicle to HOME
        const vehP = toMap(s.position.x, s.position.z);
        const homeP = toMap(s.waypoints[0].x, s.waypoints[0].z);
        ctx.save();
        ctx.setLineDash([2, 3]);
        ctx.strokeStyle =
          s.flightMode === 'SAFE_FAILSAFE'
            ? 'rgba(255, 59, 48, 0.8)'
            : 'rgba(245, 158, 11, 0.42)';
        ctx.beginPath();
        ctx.moveTo(vehP.x, vehP.y);
        ctx.lineTo(homeP.x, homeP.y);
        ctx.stroke();
        ctx.restore();

        // Obstacle hazard & avoidance arc
        if (s.obstacle.active) {
          const op = toMap(s.obstacle.x, s.obstacle.z);
          ctx.fillStyle = 'rgba(255, 59, 48, 0.25)';
          ctx.strokeStyle = '#FF3B30';
          ctx.lineWidth = 1.2;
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
            ctx.strokeStyle = '#10B981';
            ctx.lineWidth = 1.3;
            ctx.stroke();
          }
        }

        // CEP Uncertainty halo on radar
        if (s.nav.posUncertaintyM > 1.2) {
          ctx.strokeStyle =
            s.nav.lockState === 'LOST' ? '#FF3B30' : '#F59E0B';
          ctx.fillStyle =
            s.nav.lockState === 'LOST'
              ? 'rgba(255, 59, 48, 0.14)'
              : 'rgba(245, 158, 11, 0.12)';
          const rPx = Math.max(5, s.nav.posUncertaintyM * scale);
          ctx.beginPath();
          ctx.arc(vehP.x, vehP.y, rPx, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // Vehicle FOV cone & icon
        const hdgRad = ((s.attitude.yaw - 90) * Math.PI) / 180;
        ctx.fillStyle = isUAV
          ? 'rgba(241, 245, 249, 0.16)'
          : 'rgba(94, 234, 212, 0.18)';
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
              ? '#F1F5F9'
              : '#5EEAD4';
        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.lineTo(4, 4);
        ctx.lineTo(0, 2);
        ctx.lineTo(-4, 4);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (isUAV) {
        // Synthetic EO-IR Thermal Camera Feed (UAV)
        const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
        bgGrad.addColorStop(0, '#07090F');
        bgGrad.addColorStop(0.55, '#131823');
        bgGrad.addColorStop(1, '#1E2430');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, w, h);

        // Synthetic thermal terrain ridges
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.14)';
        ctx.lineWidth = 1;
        for (let r = 0; r < 5; r++) {
          const yBase = h * 0.42 + r * 14;
          ctx.beginPath();
          for (let x = 0; x <= w; x += 8) {
            const y =
              yBase +
              Math.sin(x * 0.05 + s.missionElapsedSec * 0.8 + r) * 5 +
              Math.cos(x * 0.11 - s.attitude.yaw * 0.03) * 3;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        // Thermal hotspot / target or obstacle bounding box
        const tgtX =
          w * 0.5 + Math.sin(s.missionElapsedSec * 0.7) * 28 - s.attitude.roll * 0.6;
        const tgtY =
          h * 0.52 + Math.cos(s.missionElapsedSec * 0.5) * 10 - s.attitude.pitch * 0.6;
        const boxSize = s.obstacle.active ? 28 : 22;

        // Glowing thermal blob
        const hotGrad = ctx.createRadialGradient(tgtX, tgtY, 1, tgtX, tgtY, 13);
        hotGrad.addColorStop(
          0,
          s.obstacle.active ? 'rgba(255, 59, 48, 0.9)' : 'rgba(241, 245, 249, 0.9)'
        );
        hotGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = hotGrad;
        ctx.beginPath();
        ctx.arc(tgtX, tgtY, 13, 0, Math.PI * 2);
        ctx.fill();

        // Corner tracking box
        const bx = tgtX - boxSize * 0.5;
        const by = tgtY - boxSize * 0.5;
        ctx.strokeStyle = s.obstacle.active ? '#FF3B30' : '#10B981';
        ctx.lineWidth = 1.4;
        const cLen = 5;
        // Top-left, top-right, bottom-left, bottom-right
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
        ctx.fillStyle = s.obstacle.active ? '#FF3B30' : '#10B981';
        ctx.fillText(
          s.obstacle.active ? 'HAZARD-01' : 'TRK-01 // WP',
          bx,
          by - 3
        );

        // Center Crosshair Reticle
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.45)';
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

        ctx.fillStyle = '#CBD5E1';
        ctx.fillText(
          `EO-IR WHOT • LRF ${(s.verticalPos * 1.15).toFixed(1)}m`,
          6,
          h - 6
        );
      } else {
        // Synthetic Acoustic Multibeam Sonar Sweep (ROV)
        ctx.fillStyle = '#020B10';
        ctx.fillRect(0, 0, w, h);

        const ox = w * 0.5;
        const oy = h - 10;
        const maxR = h - 18;

        ctx.strokeStyle = 'rgba(94, 234, 212, 0.18)';
        ctx.lineWidth = 1;
        for (const f of [0.33, 0.66, 1]) {
          ctx.beginPath();
          ctx.arc(ox, oy, maxR * f, -Math.PI * 0.85, -Math.PI * 0.15);
          ctx.stroke();
        }

        // Animated sonar beam sweep
        const sweepAng =
          -Math.PI * 0.5 + Math.sin(s.missionElapsedSec * 2.1) * 0.95;
        const grad = ctx.createLinearGradient(
          ox,
          oy,
          ox + Math.cos(sweepAng) * maxR,
          oy + Math.sin(sweepAng) * maxR
        );
        grad.addColorStop(0, 'rgba(94, 234, 212, 0.45)');
        grad.addColorStop(1, 'rgba(94, 234, 212, 0.05)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.arc(ox, oy, maxR, sweepAng - 0.18, sweepAng + 0.04);
        ctx.closePath();
        ctx.fill();

        // Acoustic target / hazard return
        const echoAngle =
          -Math.PI * 0.5 + Math.sin(s.missionElapsedSec * 0.4) * 0.35;
        const echoDist = s.obstacle.active
          ? Math.min(0.85, Math.max(0.25, s.obstacle.distanceM / 30))
          : 0.62;
        const ex = ox + Math.cos(echoAngle) * maxR * echoDist;
        const ey = oy + Math.sin(echoAngle) * maxR * echoDist;
        ctx.fillStyle = s.obstacle.active ? '#FF3B30' : '#5EEAD4';
        ctx.beginPath();
        ctx.arc(ex, ey, s.obstacle.active ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = s.obstacle.active ? '#FF3B30' : '#10B981';
        ctx.strokeRect(ex - 9, ey - 9, 18, 18);

        ctx.font = '600 7.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#99F6E4';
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

  return (
    <div className={`panel glass-panel pip-panel ${collapsed ? 'pip-collapsed' : ''}`}>
      <div className="panel-header pip-header">
        <div className="pip-tabs mono">
          <button
            type="button"
            className={`pip-tab ${tab === 'TAC_MAP' ? 'active' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              setTab('TAC_MAP');
            }}
          >
            TAC MAP
          </button>
          <button
            type="button"
            className={`pip-tab ${tab === 'EO_SONAR' ? 'active' : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              setTab('EO_SONAR');
            }}
          >
            {snapshot.vehicleMode === 'UAV' ? 'EO-IR' : 'SONAR'}
          </button>
        </div>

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

      {!collapsed && (
        <div className="pip-canvas-wrap" ref={wrapRef}>
          <canvas ref={canvasRef} className="pip-canvas" />
        </div>
      )}
    </div>
  );
};
