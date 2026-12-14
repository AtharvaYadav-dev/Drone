import React, { useEffect, useRef, useState } from 'react';
import { TelemetrySnapshot, VEHICLE_LABELS } from '../types/telemetry';

type CameraMode = 'CHASE' | 'ORBIT' | 'TOP-DOWN';

interface AttitudeViewportProps {
  snapshotRef: React.MutableRefObject<TelemetrySnapshot>;
  snapshot: TelemetrySnapshot;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface ProjectedFace {
  pts: Array<{ x: number; y: number }>;
  depth: number;
  fill: string;
  stroke: string;
  lineWidth?: number;
}

const DEG2RAD = Math.PI / 180;
const LIGHT_DIR: Vec3 = (() => {
  const lx = 0.42;
  const ly = 0.84;
  const lz = 0.34;
  const len = Math.hypot(lx, ly, lz);
  return { x: lx / len, y: ly / len, z: lz / len };
})();

function sub3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function dot3(a: Vec3, b: Vec3): number {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function rotateVehiclePoint(
  p: Vec3,
  rollDeg: number,
  pitchDeg: number,
  yawDeg: number
): Vec3 {
  const r = -rollDeg * DEG2RAD;
  const pt = pitchDeg * DEG2RAD;
  const y = yawDeg * DEG2RAD;

  const cr = Math.cos(r);
  const sr = Math.sin(r);
  const x1 = p.x * cr - p.y * sr;
  const y1 = p.x * sr + p.y * cr;
  const z1 = p.z;

  const cp = Math.cos(pt);
  const sp = Math.sin(pt);
  const x2 = x1;
  const y2 = y1 * cp - z1 * sp;
  const z2 = y1 * sp + z1 * cp;

  const cy = Math.cos(y);
  const sy = Math.sin(y);
  return {
    x: x2 * cy + z2 * sy,
    y: y2,
    z: -x2 * sy + z2 * cy,
  };
}

function rotateYawOnly(p: Vec3, yawDeg: number): Vec3 {
  const y = yawDeg * DEG2RAD;
  const cy = Math.cos(y);
  const sy = Math.sin(y);
  return {
    x: p.x * cy + p.z * sy,
    y: p.y,
    z: -p.x * sy + p.z * cy,
  };
}

function project3D(
  p: Vec3,
  cx: number,
  cy: number,
  scale: number,
  camElevRad = 0.36
): { x: number; y: number; depth: number } {
  const ce = Math.cos(camElevRad);
  const se = Math.sin(camElevRad);
  const yr = p.y * ce - p.z * se;
  const zr = p.y * se + p.z * ce;

  const camDist = 5.7;
  const zDist = camDist - zr;
  const f = scale / Math.max(1.25, zDist);

  return {
    x: cx + p.x * f,
    y: cy - yr * f,
    depth: zr,
  };
}

function addShadedBox(
  faces: ProjectedFace[],
  min: Vec3,
  max: Vec3,
  roll: number,
  pitch: number,
  yawView: number,
  cx: number,
  cy: number,
  scale: number,
  camElev: number,
  baseRgb: [number, number, number],
  strokeColor: string,
  taperTop = 1.0
) {
  const tx = (max.x - min.x) * (1 - taperTop) * 0.5;
  const tz = (max.z - min.z) * (1 - taperTop) * 0.5;

  const worldVerts: Vec3[] = [
    { x: min.x, y: min.y, z: min.z },
    { x: max.x, y: min.y, z: min.z },
    { x: max.x - tx, y: max.y, z: min.z + tz },
    { x: min.x + tx, y: max.y, z: min.z + tz },
    { x: min.x, y: min.y, z: max.z },
    { x: max.x, y: min.y, z: max.z },
    { x: max.x - tx, y: max.y, z: max.z - tz },
    { x: min.x + tx, y: max.y, z: max.z - tz },
  ].map((pt) => rotateVehiclePoint(pt, roll, pitch, yawView));

  const pv = worldVerts.map((pt) => project3D(pt, cx, cy, scale, camElev));

  const quadIndices: Array<[number, number, number, number]> = [
    [4, 5, 6, 7], // front
    [1, 0, 3, 2], // back
    [3, 7, 6, 2], // top
    [0, 1, 5, 4], // bottom
    [5, 1, 2, 6], // right
    [0, 4, 7, 3], // left
  ];

  for (const idx of quadIndices) {
    const w0 = worldVerts[idx[0]];
    const w1 = worldVerts[idx[1]];
    const w2 = worldVerts[idx[2]];
    const n = norm3(cross3(sub3(w1, w0), sub3(w2, w0)));
    const diff = Math.max(0.15, Math.min(1, 0.36 + dot3(n, LIGHT_DIR) * 0.68));
    const r = Math.min(255, Math.round(baseRgb[0] * diff + 12 * Math.pow(diff, 3)));
    const g = Math.min(255, Math.round(baseRgb[1] * diff + 14 * Math.pow(diff, 3)));
    const b = Math.min(255, Math.round(baseRgb[2] * diff + 18 * Math.pow(diff, 3)));

    const pts = idx.map((i) => pv[i]);
    const depth = pts.reduce((acc, p) => acc + p.depth, 0) / 4;
    faces.push({
      pts: pts.map((p) => ({ x: p.x, y: p.y })),
      depth,
      fill: `rgba(${r}, ${g}, ${b}, 0.94)`,
      stroke: strokeColor,
      lineWidth: 0.9,
    });
  }
}

function terrainHeight(wx: number, wz: number, isUAV: boolean): number {
  if (isUAV) {
    return (
      Math.sin(wx * 1.15) * Math.cos(wz * 0.95) * 0.24 +
      Math.sin(wx * 2.3 + wz * 1.4) * 0.09
    );
  }
  return (
    Math.sin(wx * 0.85 + 0.5) * Math.cos(wz * 0.85) * 0.2 +
    Math.cos(wx * 1.9 - wz * 1.2) * 0.08
  );
}

export const AttitudeViewport: React.FC<AttitudeViewportProps> = ({
  snapshotRef,
  snapshot,
}) => {
  const [cameraMode, setCameraMode] = useState<CameraMode>('CHASE');
  const cameraModeRef = useRef<CameraMode>('CHASE');
  cameraModeRef.current = cameraMode;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rotorPhaseRef = useRef(0);
  const flowPhaseRef = useRef(0);
  const driftTrailRef = useRef<Array<{ x: number; z: number }>>([]);
  const flightRibbonRef = useRef<Vec3[]>([]);
  const lastSampleRef = useRef(0);

  const particlesRef = useRef(
    Array.from({ length: 32 }, (_, i) => ({
      x: ((i * 73) % 100) / 100,
      y: ((i * 41) % 100) / 100,
      size: 0.9 + (i % 3) * 0.55,
      speed: 0.35 + (i % 5) * 0.2,
    }))
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    let animId = 0;
    let lastTime = performance.now();

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    };

    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const s = snapshotRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const ctx = canvas.getContext('2d');
      if (!ctx || w < 10 || h < 10) {
        animId = requestAnimationFrame(render);
        return;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const isUAV = s.vehicleMode === 'UAV';
      const isFailsafe = s.flightMode === 'SAFE_FAILSAFE';
      const thrustCapped = s.power.thrustCapPct < 92;

      // Defense-grade semantic color tokens (no generic neon cyan overload)
      const nominalAccent = isUAV ? '#E2E8F0' : '#99F6E4';
      const activeAccent = isFailsafe
        ? '#FF3B30'
        : thrustCapped
          ? '#F59E0B'
          : nominalAccent;
      const wireHighlight = isFailsafe
        ? 'rgba(255, 59, 48, 0.75)'
        : thrustCapped
          ? 'rgba(245, 158, 11, 0.65)'
          : isUAV
            ? 'rgba(226, 232, 240, 0.42)'
            : 'rgba(94, 234, 212, 0.48)';

      const avgOut =
        s.actuators.reduce((acc, a) => acc + a.outputPct, 0) /
        Math.max(1, s.actuators.length);
      rotorPhaseRef.current += dt * (5 + (avgOut / 100) * 34);
      flowPhaseRef.current += dt * (1.2 + s.disturbance.gustFactor * 4.2);

      // Camera parameters by mode
      const camMode = cameraModeRef.current;
      const camElev =
        camMode === 'TOP-DOWN' ? 1.18 : camMode === 'ORBIT' ? 0.42 : 0.36;
      const yawView =
        camMode === 'ORBIT'
          ? (s.missionElapsedSec * 16 + s.attitude.yaw * 0.25) % 360
          : camMode === 'TOP-DOWN'
            ? ((s.attitude.yaw - 42) * 0.85) % 360
            : ((s.attitude.yaw - 42) * 0.55) % 360;

      // Center of viewport shifted subtly left-center above bottom dock on wide screens
      const isWide = w > 760;
      const cx = isWide ? w * 0.37 : w * 0.5;
      const cy = isWide ? h * 0.43 : h * 0.48;
      const modelScale = Math.min(w * (isWide ? 0.62 : 0.92), h * 0.85) * 1.18;

      // 1. Matte Obsidian / Deep Subsea Atmospheric Background
      ctx.fillStyle = isUAV ? '#05070A' : '#03080D';
      ctx.fillRect(0, 0, w, h);

      // Subtle horizon glow tilted by vehicle roll/pitch
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((-s.attitude.roll * Math.PI) / 180);
      const pitchPx = camMode === 'TOP-DOWN' ? 0 : s.attitude.pitch * 2.8;

      const upperGrad = ctx.createLinearGradient(0, -h, 0, pitchPx);
      if (isUAV) {
        upperGrad.addColorStop(0, '#05070A');
        upperGrad.addColorStop(1, '#0C121D');
      } else {
        upperGrad.addColorStop(0, '#020A10');
        upperGrad.addColorStop(1, '#061D28');
      }
      ctx.fillStyle = upperGrad;
      ctx.fillRect(-w * 1.6, -h * 1.6, w * 3.2, h * 1.6 + pitchPx);

      const lowerGrad = ctx.createLinearGradient(0, pitchPx, 0, h);
      if (isUAV) {
        lowerGrad.addColorStop(0, '#080B11');
        lowerGrad.addColorStop(1, '#040609');
      } else {
        lowerGrad.addColorStop(0, '#04141B');
        lowerGrad.addColorStop(1, '#02060A');
      }
      ctx.fillStyle = lowerGrad;
      ctx.fillRect(-w * 1.6, pitchPx, w * 3.2, h * 1.6);

      if (camMode !== 'TOP-DOWN') {
        ctx.strokeStyle = isFailsafe
          ? 'rgba(255, 59, 48, 0.32)'
          : isUAV
            ? 'rgba(148, 163, 184, 0.16)'
            : 'rgba(94, 234, 212, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-w * 0.65, pitchPx);
        ctx.lineTo(w * 0.65, pitchPx);
        ctx.stroke();

        // Crisp Fighter-Jet PFD Pitch Ladder (-20, -10, +10, +20)
        ctx.font = '500 9px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(241, 245, 249, 0.45)';
        ctx.strokeStyle = 'rgba(241, 245, 249, 0.22)';
        ctx.lineWidth = 1;
        for (const deg of [-20, -10, 10, 20]) {
          const yOff = pitchPx - deg * 2.8;
          if (Math.abs(yOff) > h * 0.34) continue;
          const barW = Math.abs(deg) === 10 ? 38 : 26;
          if (deg < 0) ctx.setLineDash([4, 3]);
          else ctx.setLineDash([]);
          ctx.beginPath();
          ctx.moveTo(-barW - 22, yOff);
          ctx.lineTo(-22, yOff);
          ctx.moveTo(22, yOff);
          ctx.lineTo(barW + 22, yOff);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.textAlign = 'right';
          ctx.fillText(`${deg > 0 ? '+' : ''}${deg}`, -barW - 26, yOff + 3);
          ctx.textAlign = 'left';
          ctx.fillText(`${deg > 0 ? '+' : ''}${deg}`, barW + 26, yOff + 3);
        }
      }
      ctx.restore();

      // Atmospheric / Underwater particulate field
      {
        const relAng = ((s.disturbance.headingDeg - s.attitude.yaw - 90) * Math.PI) / 180;
        const dx = Math.cos(relAng);
        const dy = Math.sin(relAng);
        const speedMul = 0.07 + s.disturbance.gustFactor * 0.24;
        ctx.save();
        for (const p of particlesRef.current) {
          const pxNorm = (((p.x + s.missionElapsedSec * dx * p.speed * speedMul) % 1) + 1) % 1;
          const pyNorm = (((p.y + s.missionElapsedSec * dy * p.speed * speedMul) % 1) + 1) % 1;
          const sx = pxNorm * w;
          const sy = 36 + pyNorm * (h - 36);
          ctx.fillStyle = isUAV
            ? 'rgba(148, 163, 184, 0.12)'
            : 'rgba(94, 234, 212, 0.22)';
          ctx.beginPath();
          ctx.arc(sx, sy, isUAV ? p.size * 0.6 : p.size, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 2. 3D Topographic Contour Terrain Mesh (UAV) / Volumetric Seabed Contour Grid (ROV)
      {
        const baseY = -1.05;
        const cols = 12;
        const rows = 12;
        const span = 3.2;
        const step = (span * 2) / cols;
        const travel = s.missionElapsedSec * (s.groundSpeed * 0.16);
        const gridPts: Array<Array<{ x: number; y: number; hVal: number }>> = [];

        for (let r = 0; r <= rows; r++) {
          const rowPts: Array<{ x: number; y: number; hVal: number }> = [];
          const lz = -span + r * step;
          const wz = lz + travel;
          for (let c = 0; c <= cols; c++) {
            const lx = -span + c * step;
            const hVal = terrainHeight(lx, wz, isUAV);
            const pt = rotateYawOnly({ x: lx, y: baseY + hVal, z: lz }, yawView);
            const pr = project3D(pt, cx, cy, modelScale, camElev);
            rowPts.push({ x: pr.x, y: pr.y, hVal });
          }
          gridPts.push(rowPts);
        }

        ctx.save();
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const p0 = gridPts[r][c];
            const p1 = gridPts[r][c + 1];
            const p2 = gridPts[r + 1][c + 1];
            const p3 = gridPts[r + 1][c];
            const avgH = (p0.hVal + p1.hVal + p2.hVal + p3.hVal) * 0.25;
            const ridgeAlpha = Math.max(0.03, Math.min(0.18, 0.08 + avgH * 0.25));

            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.lineTo(p3.x, p3.y);
            ctx.closePath();

            ctx.fillStyle = isUAV
              ? `rgba(148, 163, 184, ${ridgeAlpha * 0.22})`
              : `rgba(45, 212, 191, ${ridgeAlpha * 0.32})`;
            ctx.fill();

            ctx.strokeStyle = isUAV
              ? `rgba(148, 163, 184, ${ridgeAlpha})`
              : `rgba(94, 234, 212, ${ridgeAlpha * 1.15})`;
            ctx.lineWidth = 0.75;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 3. Glowing 3D Flight-Path Ribbon Trail behind the vehicle
      {
        if (s.missionElapsedSec - lastSampleRef.current >= 0.06) {
          lastSampleRef.current = s.missionElapsedSec;
          const tailWorld = rotateVehiclePoint(
            { x: 0, y: -0.02, z: -0.58 },
            s.attitude.roll,
            s.attitude.pitch,
            yawView
          );
          flightRibbonRef.current.push(tailWorld);
          if (flightRibbonRef.current.length > 28) {
            flightRibbonRef.current.shift();
          }

          // Sample dead-reckoning drift trail if degraded
          if (
            s.nav.posUncertaintyM > 1.0 ||
            s.nav.lockState === 'DEAD_RECKON' ||
            s.nav.lockState === 'LOST'
          ) {
            const driftMag = Math.min(1.25, (s.nav.posUncertaintyM / 28) * 1.2);
            const dx =
              Math.sin(s.missionElapsedSec * 1.1) * driftMag * 0.65 +
              Math.cos(s.missionElapsedSec * 2.3) * driftMag * 0.25;
            const dz =
              Math.cos(s.missionElapsedSec * 0.9) * driftMag * 0.65 +
              Math.sin(s.missionElapsedSec * 1.9) * driftMag * 0.25;
            driftTrailRef.current.push({ x: dx, z: dz });
            if (driftTrailRef.current.length > 26) {
              driftTrailRef.current.shift();
            }
          } else if (driftTrailRef.current.length > 0) {
            driftTrailRef.current = [];
          }
        }

        const ribbon = flightRibbonRef.current;
        if (ribbon.length > 2) {
          ctx.save();
          for (let i = 1; i < ribbon.length; i++) {
            const ageNorm = i / ribbon.length; // 0 oldest -> 1 newest
            const backOffset = (1 - ageNorm) * 1.75;
            const pPrev = project3D(
              {
                x: ribbon[i - 1].x,
                y: ribbon[i - 1].y,
                z: ribbon[i - 1].z - (1 - (i - 1) / ribbon.length) * 1.75,
              },
              cx,
              cy,
              modelScale,
              camElev
            );
            const pCurr = project3D(
              {
                x: ribbon[i].x,
                y: ribbon[i].y,
                z: ribbon[i].z - backOffset,
              },
              cx,
              cy,
              modelScale,
              camElev
            );
            ctx.strokeStyle = isFailsafe
              ? `rgba(255, 59, 48, ${ageNorm * 0.55})`
              : isUAV
                ? `rgba(226, 232, 240, ${ageNorm * 0.42})`
                : `rgba(94, 234, 212, ${ageNorm * 0.48})`;
            ctx.lineWidth = 1.2 + ageNorm * 3.5;
            ctx.beginPath();
            ctx.moveTo(pPrev.x, pPrev.y);
            ctx.lineTo(pCurr.x, pCurr.y);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // 4. Expanding Nav Uncertainty Ring & Dead-Reckoning Drift Trail
      const uncert = s.nav.posUncertaintyM;
      const showUncertainty =
        uncert > 1.0 ||
        s.nav.lockState === 'DEAD_RECKON' ||
        s.nav.lockState === 'LOST';

      if (showUncertainty) {
        const normR = Math.min(1.85, 0.45 + (uncert / 28) * 1.4);
        const pulse = 1 + Math.sin(s.missionElapsedSec * 5.2) * 0.06;
        const ringColor =
          s.nav.lockState === 'LOST'
            ? 'rgba(255, 59, 48, 0.8)'
            : 'rgba(245, 158, 11, 0.72)';
        const fillColor =
          s.nav.lockState === 'LOST'
            ? 'rgba(255, 59, 48, 0.08)'
            : 'rgba(245, 158, 11, 0.07)';

        const ringPts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i < 36; i++) {
          const ang = (i / 36) * Math.PI * 2;
          const pt = project3D(
            {
              x: Math.cos(ang) * normR * pulse,
              y: -0.34,
              z: Math.sin(ang) * normR * pulse,
            },
            cx,
            cy,
            modelScale,
            camElev
          );
          ringPts.push({ x: pt.x, y: pt.y });
        }

        ctx.save();
        ctx.beginPath();
        ringPts.forEach((p, idx) =>
          idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)
        );
        ctx.closePath();
        ctx.fillStyle = fillColor;
        ctx.fill();
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.setLineDash([]);

        const trail = driftTrailRef.current;
        if (trail.length > 1) {
          ctx.beginPath();
          trail.forEach((tp, idx) => {
            const pr = project3D(
              { x: tp.x, y: -0.34, z: tp.z },
              cx,
              cy,
              modelScale,
              camElev
            );
            if (idx === 0) ctx.moveTo(pr.x, pr.y);
            else ctx.lineTo(pr.x, pr.y);
          });
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = 1.8;
          ctx.stroke();

          const head = trail[trail.length - 1];
          const headPr = project3D(
            { x: head.x, y: -0.34, z: head.z },
            cx,
            cy,
            modelScale,
            camElev
          );
          ctx.fillStyle = s.nav.lockState === 'LOST' ? '#FF3B30' : '#F59E0B';
          ctx.beginPath();
          ctx.arc(headPr.x, headPr.y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 5. Failsafe Containment Halo & Vertical Trajectory Vector
      if (isFailsafe) {
        const fsPulse = 1 + Math.sin(s.missionElapsedSec * 7) * 0.07;
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i < 36; i++) {
          const ang = (i / 36) * Math.PI * 2;
          const pt = project3D(
            {
              x: Math.cos(ang) * 1.18 * fsPulse,
              y: 0.0,
              z: Math.sin(ang) * 1.18 * fsPulse,
            },
            cx,
            cy,
            modelScale,
            camElev
          );
          if (i === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        }
        ctx.closePath();
        ctx.strokeStyle = 'rgba(255, 59, 48, 0.88)';
        ctx.lineWidth = 1.9;
        ctx.stroke();

        const dirY = isUAV ? -1 : 1;
        const aStart = project3D({ x: 1.26, y: 0.14 * -dirY, z: 0 }, cx, cy, modelScale, camElev);
        const aEnd = project3D({ x: 1.26, y: 0.62 * dirY, z: 0 }, cx, cy, modelScale, camElev);
        ctx.strokeStyle = '#FF3B30';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(aStart.x, aStart.y);
        ctx.lineTo(aEnd.x, aEnd.y);
        ctx.stroke();
        const aAng = Math.atan2(aEnd.y - aStart.y, aEnd.x - aStart.x);
        ctx.fillStyle = '#FF3B30';
        ctx.beginPath();
        ctx.moveTo(aEnd.x, aEnd.y);
        ctx.lineTo(aEnd.x - Math.cos(aAng - 0.5) * 9, aEnd.y - Math.sin(aAng - 0.5) * 9);
        ctx.lineTo(aEnd.x - Math.cos(aAng + 0.5) * 9, aEnd.y - Math.sin(aAng + 0.5) * 9);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 6. Animated 3D Wind / Current Vector Arrow
      {
        const relAng = ((s.disturbance.headingDeg - s.attitude.yaw) * Math.PI) / 180;
        const dirX = Math.sin(relAng);
        const dirZ = Math.cos(relAng);
        const vecLength = 0.78 + s.disturbance.gustFactor * 0.95;
        const arrowColor =
          s.disturbance.gustFactor > 0.6
            ? '#F59E0B'
            : isUAV
              ? 'rgba(226, 232, 240, 0.72)'
              : '#5EEAD4';

        const tail = project3D(
          { x: -dirX * vecLength, y: -0.48, z: -dirZ * vecLength },
          cx,
          cy,
          modelScale,
          camElev
        );
        const tip = project3D(
          { x: dirX * vecLength, y: -0.48, z: dirZ * vecLength },
          cx,
          cy,
          modelScale,
          camElev
        );

        ctx.save();
        ctx.strokeStyle = arrowColor;
        ctx.lineWidth = 1.8 + s.disturbance.gustFactor * 1.6;
        ctx.globalAlpha = 0.8;
        ctx.beginPath();
        ctx.moveTo(tail.x, tail.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.stroke();

        const ang2D = Math.atan2(tip.y - tail.y, tip.x - tail.x);
        ctx.fillStyle = arrowColor;
        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(
          tip.x - Math.cos(ang2D - 0.45) * 10,
          tip.y - Math.sin(ang2D - 0.45) * 10
        );
        ctx.lineTo(
          tip.x - Math.cos(ang2D + 0.45) * 10,
          tip.y - Math.sin(ang2D + 0.45) * 10
        );
        ctx.closePath();
        ctx.fill();

        const tFlow = flowPhaseRef.current % 1;
        const fx = tail.x + (tip.x - tail.x) * tFlow;
        const fy = tail.y + (tip.y - tail.y) * tFlow;
        ctx.fillStyle = '#F1F5F9';
        ctx.beginPath();
        ctx.arc(fx, fy, 2.4, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 7. Fighter-Jet Roll Bank Arc
      if (camMode !== 'TOP-DOWN') {
        const arcR = Math.min(w * 0.25, h * 0.34);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(0, 0, arcR, -Math.PI * 0.72, -Math.PI * 0.28);
        ctx.stroke();
        for (const tick of [-30, -15, 0, 15, 30]) {
          const a = (-90 + tick) * DEG2RAD;
          const rIn = arcR - (tick === 0 ? 7 : 4);
          ctx.beginPath();
          ctx.moveTo(Math.cos(a) * rIn, Math.sin(a) * rIn);
          ctx.lineTo(Math.cos(a) * arcR, Math.sin(a) * arcR);
          ctx.stroke();
        }
        const rollRad = (-90 - s.attitude.roll) * DEG2RAD;
        ctx.fillStyle = activeAccent;
        ctx.beginPath();
        ctx.arc(
          Math.cos(rollRad) * (arcR + 2),
          Math.sin(rollRad) * (arcR + 2),
          3.2,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.restore();
      }

      // 8. Forward Sensor Cone / Spotlight Beam
      {
        const beamBase = project3D(
          rotateVehiclePoint({ x: 0, y: 0.02, z: 0.56 }, s.attitude.roll, s.attitude.pitch, yawView),
          cx,
          cy,
          modelScale,
          camElev
        );
        const beamL = project3D(
          rotateVehiclePoint({ x: -0.4, y: -0.14, z: 1.4 }, s.attitude.roll, s.attitude.pitch, yawView),
          cx,
          cy,
          modelScale,
          camElev
        );
        const beamR = project3D(
          rotateVehiclePoint({ x: 0.4, y: -0.14, z: 1.4 }, s.attitude.roll, s.attitude.pitch, yawView),
          cx,
          cy,
          modelScale,
          camElev
        );
        ctx.save();
        const beamGrad = ctx.createLinearGradient(
          beamBase.x,
          beamBase.y,
          (beamL.x + beamR.x) * 0.5,
          (beamL.y + beamR.y) * 0.5
        );
        beamGrad.addColorStop(
          0,
          isUAV ? 'rgba(241, 245, 249, 0.14)' : 'rgba(94, 234, 212, 0.24)'
        );
        beamGrad.addColorStop(1, 'rgba(241, 245, 249, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(beamBase.x, beamBase.y);
        ctx.lineTo(beamL.x, beamL.y);
        ctx.lineTo(beamR.x, beamR.y);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // 9. Sleek Shaded Carbon-Fiber / Dark-Metallic 3D Vehicle
      const faces: ProjectedFace[] = [];
      if (isUAV) {
        // Carbon landing skids
        for (const sx of [-0.23, 0.23]) {
          const pA = project3D(
            rotateVehiclePoint({ x: sx, y: -0.22, z: -0.34 }, s.attitude.roll, s.attitude.pitch, yawView),
            cx,
            cy,
            modelScale,
            camElev
          );
          const pB = project3D(
            rotateVehiclePoint({ x: sx, y: -0.22, z: 0.36 }, s.attitude.roll, s.attitude.pitch, yawView),
            cx,
            cy,
            modelScale,
            camElev
          );
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();
        }

        // Main stealth carbon fuselage (tapered upper deck)
        addShadedBox(
          faces,
          { x: -0.25, y: -0.09, z: -0.36 },
          { x: 0.25, y: 0.06, z: 0.38 },
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [34, 44, 58],
          wireHighlight,
          0.92
        );
        // Upper beveled avionics canopy
        addShadedBox(
          faces,
          { x: -0.19, y: 0.06, z: -0.26 },
          { x: 0.19, y: 0.15, z: 0.28 },
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [54, 68, 86],
          wireHighlight,
          0.74
        );
        // Forward gimballed EO/IR & LiDAR pod
        addShadedBox(
          faces,
          { x: -0.12, y: -0.05, z: 0.38 },
          { x: 0.12, y: 0.07, z: 0.56 },
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [72, 88, 110],
          activeAccent,
          0.76
        );
      } else {
        // ROV Lower Titanium Chassis Frame
        addShadedBox(
          faces,
          { x: -0.36, y: -0.22, z: -0.46 },
          { x: 0.36, y: 0.04, z: 0.46 },
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [26, 36, 48],
          'rgba(148, 163, 184, 0.45)',
          0.96
        );
        // ROV Upper Syntactic Buoyancy Fairing
        addShadedBox(
          faces,
          { x: -0.34, y: 0.05, z: -0.44 },
          { x: 0.34, y: 0.28, z: 0.44 },
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [32, 92, 94],
          wireHighlight,
          0.84
        );
        // Forward Optical Dome Housing
        addShadedBox(
          faces,
          { x: -0.15, y: -0.09, z: 0.46 },
          { x: 0.15, y: 0.11, z: 0.6 },
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [60, 110, 128],
          activeAccent,
          0.75
        );
      }

      faces.sort((a, b) => a.depth - b.depth);
      for (const face of faces) {
        ctx.beginPath();
        face.pts.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(pt.x, pt.y);
          else ctx.lineTo(pt.x, pt.y);
        });
        ctx.closePath();
        ctx.fillStyle = face.fill;
        ctx.fill();
        ctx.strokeStyle = face.stroke;
        ctx.lineWidth = face.lineWidth ?? 0.9;
        ctx.stroke();
      }

      if (isUAV) {
        const armCoords: Array<{ pos: Vec3; idx: number }> = [
          { pos: { x: -0.78, y: 0.05, z: 0.72 }, idx: 0 },
          { pos: { x: 0.78, y: 0.05, z: 0.72 }, idx: 1 },
          { pos: { x: -0.78, y: 0.05, z: -0.72 }, idx: 2 },
          { pos: { x: 0.78, y: 0.05, z: -0.72 }, idx: 3 },
        ];
        const centerProj = project3D(
          rotateVehiclePoint({ x: 0, y: 0.02, z: 0 }, s.attitude.roll, s.attitude.pitch, yawView),
          cx,
          cy,
          modelScale,
          camElev
        );

        const armItems = armCoords.map((a) => {
          const rotPos = rotateVehiclePoint(a.pos, s.attitude.roll, s.attitude.pitch, yawView);
          const proj = project3D(rotPos, cx, cy, modelScale, camElev);
          return { ...a, proj };
        });
        armItems.sort((a, b) => a.proj.depth - b.proj.depth);

        for (const item of armItems) {
          const act = s.actuators[item.idx];
          const out = act?.outputPct ?? 50;
          const isClampedWarn = thrustCapped && out >= s.power.thrustCapPct - 4;
          const color =
            act?.status === 'CRITICAL' || isFailsafe
              ? '#FF3B30'
              : act?.status === 'HIGH' || isClampedWarn
                ? '#F59E0B'
                : '#E2E8F0';

          // Carbon arm boom
          ctx.strokeStyle = '#475569';
          ctx.lineWidth = 3.4;
          ctx.beginPath();
          ctx.moveTo(centerProj.x, centerProj.y);
          ctx.lineTo(item.proj.x, item.proj.y);
          ctx.stroke();

          // Dynamic glowing thrust cone below rotor
          const coneH = 0.18 + (out / 100) * 0.4;
          const coneTip = project3D(
            rotateVehiclePoint(
              { x: item.pos.x, y: item.pos.y - coneH, z: item.pos.z },
              s.attitude.roll,
              s.attitude.pitch,
              yawView
            ),
            cx,
            cy,
            modelScale,
            camElev
          );
          const coneL = project3D(
            rotateVehiclePoint(
              { x: item.pos.x - 0.14, y: item.pos.y - coneH * 0.85, z: item.pos.z },
              s.attitude.roll,
              s.attitude.pitch,
              yawView
            ),
            cx,
            cy,
            modelScale,
            camElev
          );
          const coneR = project3D(
            rotateVehiclePoint(
              { x: item.pos.x + 0.14, y: item.pos.y - coneH * 0.85, z: item.pos.z },
              s.attitude.roll,
              s.attitude.pitch,
              yawView
            ),
            cx,
            cy,
            modelScale,
            camElev
          );
          const coneGrad = ctx.createLinearGradient(
            item.proj.x,
            item.proj.y,
            coneTip.x,
            coneTip.y
          );
          const plumeRgba =
            color === '#FF3B30'
              ? 'rgba(255, 59, 48, 0.35)'
              : color === '#F59E0B'
                ? 'rgba(245, 158, 11, 0.32)'
                : 'rgba(148, 163, 184, 0.22)';
          coneGrad.addColorStop(0, plumeRgba);
          coneGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = coneGrad;
          ctx.beginPath();
          ctx.moveTo(item.proj.x, item.proj.y);
          ctx.lineTo(coneL.x, coneL.y);
          ctx.lineTo(coneR.x, coneR.y);
          ctx.closePath();
          ctx.fill();

          // Rotor blur disc
          const discPts: Array<{ x: number; y: number }> = [];
          const rRadius = 0.36;
          for (let i = 0; i < 22; i++) {
            const ang = (i / 22) * Math.PI * 2;
            const pt = rotateVehiclePoint(
              {
                x: item.pos.x + Math.cos(ang) * rRadius,
                y: item.pos.y + 0.05,
                z: item.pos.z + Math.sin(ang) * rRadius,
              },
              s.attitude.roll,
              s.attitude.pitch,
              yawView
            );
            const pr = project3D(pt, cx, cy, modelScale, camElev);
            discPts.push({ x: pr.x, y: pr.y });
          }

          ctx.beginPath();
          discPts.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
          ctx.closePath();
          ctx.fillStyle =
            color === '#FF3B30'
              ? 'rgba(255, 59, 48, 0.16)'
              : color === '#F59E0B'
                ? 'rgba(245, 158, 11, 0.14)'
                : 'rgba(226, 232, 240, 0.08)';
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = isClampedWarn || isFailsafe ? 1.9 : 1.15;
          ctx.stroke();

          // Fast rotor tip sweep
          for (const offset of [0, Math.PI / 2]) {
            const bladeAngle =
              rotorPhaseRef.current * (item.idx % 2 === 0 ? 1 : -1) +
              item.idx * 1.1 +
              offset;
            const b1 = project3D(
              rotateVehiclePoint(
                {
                  x: item.pos.x + Math.cos(bladeAngle) * rRadius * 0.92,
                  y: item.pos.y + 0.05,
                  z: item.pos.z + Math.sin(bladeAngle) * rRadius * 0.92,
                },
                s.attitude.roll,
                s.attitude.pitch,
                yawView
              ),
              cx,
              cy,
              modelScale,
              camElev
            );
            const b2 = project3D(
              rotateVehiclePoint(
                {
                  x: item.pos.x - Math.cos(bladeAngle) * rRadius * 0.92,
                  y: item.pos.y + 0.05,
                  z: item.pos.z - Math.sin(bladeAngle) * rRadius * 0.92,
                },
                s.attitude.roll,
                s.attitude.pitch,
                yawView
              ),
              cx,
              cy,
              modelScale,
              camElev
            );
            ctx.strokeStyle = 'rgba(241, 245, 249, 0.55)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(b1.x, b1.y);
            ctx.lineTo(b2.x, b2.y);
            ctx.stroke();
          }

          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(item.proj.x, item.proj.y, 3.6, 0, Math.PI * 2);
          ctx.fill();

          ctx.font = '600 9px "JetBrains Mono", monospace';
          ctx.fillStyle = color;
          ctx.textAlign = 'center';
          ctx.fillText(`${act?.id ?? ''} ${Math.round(out)}%`, item.proj.x, item.proj.y - 12);
        }
      } else {
        const thrusters: Array<{ pos: Vec3; idx: number }> = [
          { pos: { x: -0.5, y: -0.05, z: -0.52 }, idx: 0 },
          { pos: { x: 0.5, y: -0.05, z: -0.52 }, idx: 1 },
          { pos: { x: -0.52, y: -0.08, z: 0.28 }, idx: 2 },
          { pos: { x: 0.52, y: -0.08, z: 0.28 }, idx: 3 },
          { pos: { x: -0.26, y: 0.34, z: 0.22 }, idx: 4 },
          { pos: { x: 0.26, y: 0.34, z: -0.22 }, idx: 5 },
        ];

        const tItems = thrusters.map((t) => {
          const rot = rotateVehiclePoint(t.pos, s.attitude.roll, s.attitude.pitch, yawView);
          const proj = project3D(rot, cx, cy, modelScale, camElev);
          return { ...t, proj };
        });
        tItems.sort((a, b) => a.proj.depth - b.proj.depth);

        for (const item of tItems) {
          const act = s.actuators[item.idx];
          const out = act?.outputPct ?? 30;
          const isClampedWarn = thrustCapped && out >= s.power.thrustCapPct - 4;
          const color =
            act?.status === 'CRITICAL' || isFailsafe
              ? '#FF3B30'
              : act?.status === 'HIGH' || isClampedWarn
                ? '#F59E0B'
                : '#5EEAD4';
          const r = 10 + (out / 100) * 6;

          ctx.beginPath();
          ctx.arc(item.proj.x, item.proj.y, r, 0, Math.PI * 2);
          ctx.fillStyle =
            color === '#FF3B30'
              ? 'rgba(255, 59, 48, 0.2)'
              : color === '#F59E0B'
                ? 'rgba(245, 158, 11, 0.16)'
                : 'rgba(94, 234, 212, 0.12)';
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = isClampedWarn || isFailsafe ? 2 : 1.4;
          ctx.stroke();

          for (const offset of [0, Math.PI / 2]) {
            const ang =
              rotorPhaseRef.current * (item.idx % 2 === 0 ? 1 : -1) + offset;
            ctx.strokeStyle = 'rgba(241, 245, 249, 0.65)';
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.moveTo(
              item.proj.x + Math.cos(ang) * (r * 0.7),
              item.proj.y + Math.sin(ang) * (r * 0.7)
            );
            ctx.lineTo(
              item.proj.x - Math.cos(ang) * (r * 0.7),
              item.proj.y - Math.sin(ang) * (r * 0.7)
            );
            ctx.stroke();
          }

          ctx.font = '600 9px "JetBrains Mono", monospace';
          ctx.fillStyle = color;
          ctx.textAlign = 'center';
          ctx.fillText(`${act?.id ?? ''} ${Math.round(out)}%`, item.proj.x, item.proj.y - r - 4);
        }
      }

      // 10. Nose Heading Vector
      const noseBase = project3D(
        rotateVehiclePoint({ x: 0, y: 0, z: 0.56 }, s.attitude.roll, s.attitude.pitch, yawView),
        cx,
        cy,
        modelScale,
        camElev
      );
      const noseTip = project3D(
        rotateVehiclePoint({ x: 0, y: 0, z: 0.96 }, s.attitude.roll, s.attitude.pitch, yawView),
        cx,
        cy,
        modelScale,
        camElev
      );
      ctx.strokeStyle = activeAccent;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(noseBase.x, noseBase.y);
      ctx.lineTo(noseTip.x, noseTip.y);
      ctx.stroke();

      // 11. Fighter-Jet PFD Velocity Tape (Left of Clear Stage) & Altitude/Depth Tape (Right of Clear Stage)
      if (camMode !== 'TOP-DOWN') {
        const tapeH = 152;
        const tapeTop = cy - tapeH * 0.5;

        // Left Velocity Tape
        const spdX = 24;
        ctx.save();
        ctx.fillStyle = 'rgba(7, 10, 15, 0.72)';
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.fillRect(spdX, tapeTop, 48, tapeH);
        ctx.strokeRect(spdX, tapeTop, 48, tapeH);

        ctx.beginPath();
        ctx.rect(spdX, tapeTop + 2, 48, tapeH - 4);
        ctx.clip();

        ctx.font = '500 8.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        const spdCenter = s.groundSpeed;
        const pxPerUnitSpd = 12;
        for (let v = Math.floor(spdCenter - 6); v <= Math.ceil(spdCenter + 6); v += 2) {
          if (v < 0) continue;
          const y = cy - (v - spdCenter) * pxPerUnitSpd;
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
          ctx.beginPath();
          ctx.moveTo(spdX + 38, y);
          ctx.lineTo(spdX + 48, y);
          ctx.stroke();
          ctx.fillStyle = '#94A3B8';
          ctx.fillText(`${v}`, spdX + 34, y + 3);
        }
        ctx.restore();

        // Velocity readout box
        ctx.fillStyle = '#0B0F17';
        ctx.strokeStyle = activeAccent;
        ctx.fillRect(spdX, cy - 10, 52, 20);
        ctx.strokeRect(spdX, cy - 10, 52, 20);
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#F1F5F9';
        ctx.textAlign = 'center';
        ctx.fillText(`${s.groundSpeed.toFixed(1)}`, spdX + 26, cy + 3.5);
        ctx.font = '600 7.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#64748B';
        ctx.fillText('M/S', spdX + 24, tapeTop - 5);

        // Right Altitude / Depth Tape
        const altX = isWide ? w - 474 : w - 72;
        if (altX > spdX + 180) {
          ctx.save();
          ctx.fillStyle = 'rgba(7, 10, 15, 0.72)';
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
          ctx.fillRect(altX, tapeTop, 50, tapeH);
          ctx.strokeRect(altX, tapeTop, 50, tapeH);

          ctx.beginPath();
          ctx.rect(altX, tapeTop + 2, 50, tapeH - 4);
          ctx.clip();

          ctx.font = '500 8.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          const altCenter = s.verticalPos;
          const pxPerM = 4.2;
          const startM = Math.floor((altCenter - 18) / 5) * 5;
          const endM = Math.ceil((altCenter + 18) / 5) * 5;
          for (let m = startM; m <= endM; m += 5) {
            if (m < 0) continue;
            const y = isUAV
              ? cy - (m - altCenter) * pxPerM
              : cy + (m - altCenter) * pxPerM;
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.4)';
            ctx.beginPath();
            ctx.moveTo(altX, y);
            ctx.lineTo(altX + 9, y);
            ctx.stroke();
            ctx.fillStyle = '#94A3B8';
            ctx.fillText(`${m}`, altX + 12, y + 3);
          }

          // Target Setpoint Bug
          const tgtY = isUAV
            ? cy - (s.targetVerticalPos - altCenter) * pxPerM
            : cy + (s.targetVerticalPos - altCenter) * pxPerM;
          ctx.fillStyle = activeAccent;
          ctx.beginPath();
          ctx.moveTo(altX, tgtY);
          ctx.lineTo(altX + 7, tgtY - 4);
          ctx.lineTo(altX + 7, tgtY + 4);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          ctx.fillStyle = '#0B0F17';
          ctx.strokeStyle = activeAccent;
          ctx.fillRect(altX - 4, cy - 10, 54, 20);
          ctx.strokeRect(altX - 4, cy - 10, 54, 20);
          ctx.font = '700 10px "JetBrains Mono", monospace';
          ctx.fillStyle = '#F1F5F9';
          ctx.textAlign = 'center';
          ctx.fillText(`${s.verticalPos.toFixed(1)}`, altX + 23, cy + 3.5);
          ctx.font = '600 7.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#64748B';
          ctx.fillText(isUAV ? 'ALT M' : 'DEP M', altX + 25, tapeTop - 5);
        }
      }

      // 12. Top Compass Heading Tape (centered over clear 3D stage)
      const tapeWidth = isWide ? Math.min(460, w - 450) : w - 20;
      const tapeLeft = cx - tapeWidth * 0.5;
      ctx.fillStyle = 'rgba(7, 10, 15, 0.82)';
      ctx.fillRect(tapeLeft, 6, tapeWidth, 28);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.strokeRect(tapeLeft, 6, tapeWidth, 28);

      const pxPerDeg = 3.5;
      const cardinals: Record<number, string> = {
        0: 'N',
        45: 'NE',
        90: 'E',
        135: 'SE',
        180: 'S',
        225: 'SW',
        270: 'W',
        315: 'NW',
      };

      ctx.save();
      ctx.beginPath();
      ctx.rect(tapeLeft + 4, 6, tapeWidth - 8, 28);
      ctx.clip();

      const startDeg = Math.floor((s.attitude.yaw - tapeWidth / (2 * pxPerDeg)) / 5) * 5;
      const endDeg = Math.ceil((s.attitude.yaw + tapeWidth / (2 * pxPerDeg)) / 5) * 5;

      ctx.font = '500 9.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';

      for (let d = startDeg; d <= endDeg; d += 5) {
        const wrapped = ((d % 360) + 360) % 360;
        const x = cx + (d - s.attitude.yaw) * pxPerDeg;
        const isMajor = wrapped % 15 === 0;
        ctx.strokeStyle = isMajor ? 'rgba(241, 245, 249, 0.45)' : 'rgba(148, 163, 184, 0.25)';
        ctx.beginPath();
        ctx.moveTo(x, 34);
        ctx.lineTo(x, isMajor ? 24 : 28);
        ctx.stroke();

        if (isMajor) {
          const label = cardinals[wrapped] ?? wrapped.toString().padStart(3, '0');
          ctx.fillStyle = cardinals[wrapped] ? activeAccent : '#94A3B8';
          ctx.fillText(label, x, 19);
        }
      }
      ctx.restore();

      ctx.fillStyle = '#0B0F17';
      ctx.strokeStyle = activeAccent;
      ctx.lineWidth = 1.25;
      ctx.fillRect(cx - 29, 7, 58, 22);
      ctx.strokeRect(cx - 29, 7, 58, 22);
      ctx.fillStyle = '#F1F5F9';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `${Math.round(s.attitude.yaw).toString().padStart(3, '0')}°`,
        cx,
        21.5
      );

      ctx.restore();
      animId = requestAnimationFrame(render);
    };

    animId = requestAnimationFrame(render);
    return () => {
      cancelAnimationFrame(animId);
      observer.disconnect();
    };
  }, [snapshotRef]);

  const labels = VEHICLE_LABELS[snapshot.vehicleMode];
  const isFailsafe = snapshot.flightMode === 'SAFE_FAILSAFE';
  const showDriftPill =
    snapshot.nav.posUncertaintyM > 1.2 ||
    snapshot.nav.lockState === 'DEAD_RECKON' ||
    snapshot.nav.lockState === 'LOST';
  const showThrustCapPill = snapshot.power.thrustCapPct < 92;

  return (
    <div className="stage-viewport" ref={containerRef}>
      <canvas ref={canvasRef} className="viewport-canvas" />

      {/* Top-Left Tactical Micro-Labels & Camera Mode Pill */}
      <div className="stage-top-left">
        <div className="stage-meta-tag mono">
          <span className="status-led" data-state={isFailsafe ? 'crit' : 'ok'} />
          <span>SYS.01 // {labels.modeTitle}</span>
          <span className="sep">|</span>
          <span>{snapshot.pressureLabel}</span>
        </div>

        <div className="camera-mode-pill mono" role="group" aria-label="3D Camera Mode">
          {(['CHASE', 'ORBIT', 'TOP-DOWN'] as CameraMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={`cam-btn ${cameraMode === mode ? 'active' : ''}`}
              onClick={() => setCameraMode(mode)}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      {/* Compact Attitude & Nav Readout Strip below PFD */}
      <div className="stage-attitude-strip mono">
        <div className="att-chip">
          <span className="att-k">ROLL</span>
          <span className="att-v">
            {snapshot.attitude.roll >= 0 ? '+' : ''}
            {snapshot.attitude.roll.toFixed(1)}°
          </span>
        </div>
        <div className="att-chip">
          <span className="att-k">PITCH</span>
          <span className="att-v">
            {snapshot.attitude.pitch >= 0 ? '+' : ''}
            {snapshot.attitude.pitch.toFixed(1)}°
          </span>
        </div>
        <div className="att-chip">
          <span className="att-k">EKF RES</span>
          <span
            className={`att-v ${
              snapshot.imuInnovationDeg > 11
                ? 'text-crit'
                : snapshot.imuInnovationDeg > 4.5
                  ? 'text-warn'
                  : ''
            }`}
          >
            {snapshot.imuInnovationDeg.toFixed(2)}°
          </span>
        </div>
        <div className="att-chip">
          <span className="att-k">{labels.disturbanceShort}</span>
          <span className="att-v">
            {snapshot.disturbance.speed.toFixed(1)} m/s @{' '}
            {Math.round(snapshot.disturbance.headingDeg).toString().padStart(3, '0')}°
          </span>
        </div>
        <div className="att-chip">
          <span className="att-k">{labels.navSensorName.split(' ')[0]}</span>
          <span
            className={`att-v ${
              snapshot.nav.lockState === 'LOST'
                ? 'text-crit'
                : snapshot.nav.lockState === 'DEAD_RECKON'
                  ? 'text-warn'
                  : 'text-ok'
            }`}
          >
            {snapshot.nav.lockState}
          </span>
        </div>
      </div>

      {/* Viewport Semantic Fault Pills */}
      {(showDriftPill || showThrustCapPill || isFailsafe) && (
        <div className="stage-alert-stack mono">
          {isFailsafe && (
            <div className="vp-badge vp-crit pulse-crit">
              ! SAFE_FAILSAFE ENGAGED // {labels.failsafeActionLabel} !
            </div>
          )}
          {showDriftPill && (
            <div
              className={`vp-badge ${
                snapshot.nav.lockState === 'LOST' ? 'vp-crit' : 'vp-warn'
              }`}
            >
              DEAD-RECKONING DRIFT ±{snapshot.nav.posUncertaintyM.toFixed(1)}m
            </div>
          )}
          {showThrustCapPill && (
            <div
              className={`vp-badge ${
                snapshot.power.thrustCapPct < 72 ? 'vp-crit' : 'vp-warn'
              }`}
            >
              SAG THRUST CAP {Math.round(snapshot.power.thrustCapPct)}%
            </div>
          )}
        </div>
      )}
    </div>
  );
};
