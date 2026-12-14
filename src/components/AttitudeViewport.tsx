import React, { useEffect, useRef, useState } from 'react';
import { avionicsAudio } from '../audio/avionicsAudio';
import {
  ManualControlInput,
  SwarmMode,
  TelemetrySnapshot,
  VEHICLE_LABELS,
} from '../types/telemetry';
import { ManualJoystick } from './ManualJoystick';
import { PiPTacticalFeed } from './PiPTacticalFeed';

type CameraMode = 'CHASE' | 'ORBIT' | 'TOP-DOWN';

interface AttitudeViewportProps {
  snapshotRef: React.MutableRefObject<TelemetrySnapshot>;
  snapshot: TelemetrySnapshot;
  isReplay: boolean;
  onChangeSwarmMode: (mode: SwarmMode) => void;
  onAddWaypoint: (x: number, z: number) => void;
  onEngageRth: () => void;
  onChangeManualInput: (patch: Partial<ManualControlInput>) => void;
  onCancelDemo: () => void;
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
const WORLD_TO_3D = 0.068;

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

function lerpRgb(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number
): [number, number, number] {
  const u = Math.max(0, Math.min(1, t));
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * u),
    Math.round(c1[1] + (c2[1] - c1[1]) * u),
    Math.round(c1[2] + (c2[2] - c1[2]) * u),
  ];
}

function getHeatColor(pct: number, isFailsafe: boolean): string {
  if (isFailsafe || pct >= 85) return '#FF3B30';
  if (pct >= 68) return '#F59E0B';
  if (pct >= 45) return '#10B981';
  return '#22D3EE';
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
  const f = scale / Math.max(1.15, zDist);

  return {
    x: cx + p.x * f,
    y: cy - yr * f,
    depth: zr,
  };
}

function worldToCameraSpace(
  wx: number,
  wz: number,
  wy: number,
  vehX: number,
  vehZ: number,
  vehYawDeg: number,
  yawView: number
): Vec3 {
  const dx = (wx - vehX) * WORLD_TO_3D;
  const dz = (wz - vehZ) * WORLD_TO_3D;
  return rotateYawOnly({ x: dx, y: wy, z: dz }, -vehYawDeg + yawView);
}

function addShadedBox(
  faces: ProjectedFace[],
  min: Vec3,
  max: Vec3,
  offset: Vec3,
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
  ].map((pt) => {
    const rot = rotateVehiclePoint(pt, roll, pitch, yawView);
    return { x: rot.x + offset.x, y: rot.y + offset.y, z: rot.z + offset.z };
  });

  const pv = worldVerts.map((pt) => project3D(pt, cx, cy, scale, camElev));

  const quadIndices: Array<[number, number, number, number]> = [
    [4, 5, 6, 7],
    [1, 0, 3, 2],
    [3, 7, 6, 2],
    [0, 1, 5, 4],
    [5, 1, 2, 6],
    [0, 4, 7, 3],
  ];

  for (const idx of quadIndices) {
    const w0 = worldVerts[idx[0]];
    const w1 = worldVerts[idx[1]];
    const w2 = worldVerts[idx[2]];
    const n = norm3(cross3(sub3(w1, w0), sub3(w2, w0)));
    const diff = Math.max(0.15, Math.min(1, 0.38 + dot3(n, LIGHT_DIR) * 0.66));
    const r = Math.min(255, Math.round(baseRgb[0] * diff + 16 * Math.pow(diff, 3)));
    const g = Math.min(255, Math.round(baseRgb[1] * diff + 18 * Math.pow(diff, 3)));
    const b = Math.min(255, Math.round(baseRgb[2] * diff + 24 * Math.pow(diff, 3)));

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
      Math.sin(wx * 1.15) * Math.cos(wz * 0.95) * 0.28 +
      Math.sin(wx * 2.3 + wz * 1.4) * 0.1
    );
  }
  return (
    Math.sin(wx * 0.85 + 0.5) * Math.cos(wz * 0.85) * 0.24 +
    Math.cos(wx * 1.9 - wz * 1.2) * 0.09
  );
}

export const AttitudeViewport: React.FC<AttitudeViewportProps> = ({
  snapshotRef,
  snapshot,
  isReplay,
  onChangeSwarmMode,
  onAddWaypoint,
  onEngageRth,
  onChangeManualInput,
  onCancelDemo,
}) => {
  const [cameraMode, setCameraMode] = useState<CameraMode>('CHASE');
  const cameraModeRef = useRef<CameraMode>('CHASE');
  cameraModeRef.current = cameraMode;

  useEffect(() => {
    if (snapshot.autoDemo.active && snapshot.autoDemo.cameraHint) {
      setCameraMode(snapshot.autoDemo.cameraHint);
    }
  }, [snapshot.autoDemo.active, snapshot.autoDemo.cameraHint]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rotorPhaseRef = useRef(0);
  const flowPhaseRef = useRef(0);
  const driftTrailRef = useRef<Array<{ x: number; z: number }>>([]);
  const flightRibbonRef = useRef<Vec3[]>([]);
  const lastSampleRef = useRef(0);

  const particlesRef = useRef(
    Array.from({ length: 34 }, (_, i) => ({
      x: ((i * 73) % 100) / 100,
      y: ((i * 41) % 100) / 100,
      size: 0.9 + (i % 3) * 0.6,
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

      const nominalAccent = isUAV ? '#22D3EE' : '#2DD4BF';
      const activeAccent = isFailsafe
        ? '#FF3B30'
        : thrustCapped
          ? '#F59E0B'
          : nominalAccent;
      const wireHighlight = isFailsafe
        ? 'rgba(255, 59, 48, 0.85)'
        : thrustCapped
          ? 'rgba(245, 158, 11, 0.78)'
          : isUAV
            ? 'rgba(34, 211, 238, 0.65)'
            : 'rgba(45, 212, 191, 0.72)';

      const avgOut =
        s.actuators.reduce((acc, a) => acc + a.outputPct, 0) /
        Math.max(1, s.actuators.length);
      rotorPhaseRef.current += dt * (5 + (avgOut / 100) * 34);
      flowPhaseRef.current += dt * (1.2 + s.disturbance.gustFactor * 4.2);

      const camMode = cameraModeRef.current;
      const camElev =
        camMode === 'TOP-DOWN' ? 1.18 : camMode === 'ORBIT' ? 0.42 : 0.36;
      const yawView =
        camMode === 'ORBIT'
          ? (s.missionElapsedSec * 16) % 360
          : camMode === 'TOP-DOWN'
            ? 0
            : 12;

      const isWide = w > 820;
      const cx = isWide ? w * 0.34 : w * 0.5;
      const cy = isWide ? h * 0.41 : h * 0.47;
      const modelScale = Math.min(w * (isWide ? 0.56 : 0.9), h * 0.82) * 1.16;

      // 1. Vibrant Obsidian + Aerospace Horizon Gradient
      ctx.fillStyle = isUAV ? '#05070A' : '#020912';
      ctx.fillRect(0, 0, w, h);

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate((-s.attitude.roll * Math.PI) / 180);
      const pitchPx = camMode === 'TOP-DOWN' ? 0 : s.attitude.pitch * 2.8;

      const upperGrad = ctx.createLinearGradient(0, -h, 0, pitchPx);
      if (isUAV) {
        upperGrad.addColorStop(0, '#05070E');
        upperGrad.addColorStop(1, '#111833');
      } else {
        upperGrad.addColorStop(0, '#020814');
        upperGrad.addColorStop(1, '#06273B');
      }
      ctx.fillStyle = upperGrad;
      ctx.fillRect(-w * 1.6, -h * 1.6, w * 3.2, h * 1.6 + pitchPx);

      const lowerGrad = ctx.createLinearGradient(0, pitchPx, 0, h);
      if (isUAV) {
        lowerGrad.addColorStop(0, '#090D1A');
        lowerGrad.addColorStop(1, '#04060A');
      } else {
        lowerGrad.addColorStop(0, '#031926');
        lowerGrad.addColorStop(1, '#02060C');
      }
      ctx.fillStyle = lowerGrad;
      ctx.fillRect(-w * 1.6, pitchPx, w * 3.2, h * 1.6);

      if (camMode !== 'TOP-DOWN') {
        // Glowing horizon atmospheric fog/haze band
        const fogGrad = ctx.createLinearGradient(0, pitchPx - 28, 0, pitchPx + 28);
        fogGrad.addColorStop(0, 'rgba(0,0,0,0)');
        fogGrad.addColorStop(
          0.5,
          isFailsafe
            ? 'rgba(255, 59, 48, 0.16)'
            : isUAV
              ? 'rgba(56, 189, 248, 0.14)'
              : 'rgba(45, 212, 191, 0.18)'
        );
        fogGrad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = fogGrad;
        ctx.fillRect(-w * 1.2, pitchPx - 28, w * 2.4, 56);

        ctx.strokeStyle = isFailsafe
          ? 'rgba(255, 59, 48, 0.45)'
          : isUAV
            ? 'rgba(34, 211, 238, 0.28)'
            : 'rgba(45, 212, 191, 0.34)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-w * 0.55, pitchPx);
        ctx.lineTo(w * 0.55, pitchPx);
        ctx.stroke();

        // Crisp PFD Pitch Ladder
        ctx.font = '500 9px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.5)';
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.24)';
        ctx.lineWidth = 1;
        for (const deg of [-20, -10, 10, 20]) {
          const yOff = pitchPx - deg * 2.8;
          if (Math.abs(yOff) > h * 0.32) continue;
          const barW = Math.abs(deg) === 10 ? 36 : 24;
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

      // ROV Volumetric Caustic Light Rays
      if (!isUAV) {
        ctx.save();
        for (let i = 0; i < 4; i++) {
          const rx = w * (0.12 + i * 0.16) + Math.sin(s.missionElapsedSec * 0.4 + i) * 24;
          const rayGrad = ctx.createLinearGradient(rx, 0, rx + 70, h * 0.72);
          rayGrad.addColorStop(0, 'rgba(103, 232, 249, 0.12)');
          rayGrad.addColorStop(1, 'rgba(6, 182, 212, 0)');
          ctx.fillStyle = rayGrad;
          ctx.beginPath();
          ctx.moveTo(rx - 14, 0);
          ctx.lineTo(rx + 26, 0);
          ctx.lineTo(rx + 115, h * 0.78);
          ctx.lineTo(rx + 35, h * 0.78);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }

      // Environmental Particles: Fast Wind-Streak Lines (UAV) / Rising Bioluminescent Bubbles (ROV)
      {
        const relAng = ((s.disturbance.headingDeg - s.attitude.yaw - 90) * Math.PI) / 180;
        const dx = Math.cos(relAng);
        const dy = isUAV ? Math.sin(relAng) : -0.65;
        const speedMul = isUAV
          ? 0.16 + s.disturbance.gustFactor * 0.55
          : 0.08 + s.disturbance.gustFactor * 0.22;
        ctx.save();
        for (const p of particlesRef.current) {
          const pxNorm = (((p.x + s.missionElapsedSec * dx * p.speed * speedMul) % 1) + 1) % 1;
          const pyNorm = (((p.y + s.missionElapsedSec * dy * p.speed * speedMul) % 1) + 1) % 1;
          const sx = pxNorm * w;
          const sy = 36 + pyNorm * (h - 36);
          if (isUAV) {
            const streakLen = 10 + s.disturbance.gustFactor * 26;
            ctx.strokeStyle =
              s.disturbance.gustFactor > 0.55
                ? 'rgba(251, 191, 36, 0.26)'
                : 'rgba(148, 163, 184, 0.2)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(sx, sy);
            ctx.lineTo(sx - dx * streakLen, sy - dy * streakLen);
            ctx.stroke();
          } else {
            ctx.fillStyle = 'rgba(103, 232, 249, 0.34)';
            ctx.strokeStyle = 'rgba(165, 243, 252, 0.55)';
            ctx.lineWidth = 0.7;
            ctx.beginPath();
            ctx.arc(sx, sy, p.size * 1.4, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 2. Elevation-Colored 3D Hypsometric Topographic / Bioluminescent Seabed Mesh
      const terrainBaseY = -1.05;
      {
        const cols = 12;
        const rows = 12;
        const span = 3.2;
        const step = (span * 2) / cols;
        const offX = (s.position.x * WORLD_TO_3D) % step;
        const offZ = (s.position.z * WORLD_TO_3D) % step;
        const gridPts: Array<Array<{ x: number; y: number; hVal: number }>> = [];

        for (let r = 0; r <= rows; r++) {
          const rowPts: Array<{ x: number; y: number; hVal: number }> = [];
          const lz = -span + r * step - offZ;
          const wz = lz + s.position.z * WORLD_TO_3D;
          for (let c = 0; c <= cols; c++) {
            const lx = -span + c * step - offX;
            const wx = lx + s.position.x * WORLD_TO_3D;
            const hVal = terrainHeight(wx, wz, isUAV);
            const pt = rotateYawOnly(
              { x: lx, y: terrainBaseY + hVal, z: lz },
              -s.attitude.yaw + yawView
            );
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
            const normH = Math.max(0, Math.min(1, (avgH + 0.32) / 0.64));

            let rgb: [number, number, number];
            if (isUAV) {
              // Deep Indigo/Cobalt -> Electric Teal/Emerald -> Warm Amber/Coral ridges
              rgb =
                normH < 0.5
                  ? lerpRgb([30, 27, 115], [16, 185, 129], normH * 2)
                  : lerpRgb([16, 185, 129], [245, 130, 56], (normH - 0.5) * 2);
            } else {
              // Bioluminescent Ocean: Deep Navy -> Electric Cyan -> Neon Aqua
              rgb =
                normH < 0.5
                  ? lerpRgb([10, 32, 84], [6, 182, 212], normH * 2)
                  : lerpRgb([6, 182, 212], [94, 234, 212], (normH - 0.5) * 2);
            }

            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.lineTo(p3.x, p3.y);
            ctx.closePath();

            ctx.fillStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.12 + normH * 0.14})`;
            ctx.fill();

            ctx.strokeStyle = `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${0.28 + normH * 0.25})`;
            ctx.lineWidth = 0.85;
            ctx.stroke();
          }
        }
        ctx.restore();
      }

      // 3. Geofence Perimeter Ring, Mission Spline & Floating Waypoints
      {
        const fenceR = s.geofenceRadiusM;
        ctx.save();
        ctx.beginPath();
        for (let i = 0; i <= 48; i++) {
          const ang = (i / 48) * Math.PI * 2;
          const camPt = worldToCameraSpace(
            Math.cos(ang) * fenceR,
            Math.sin(ang) * fenceR,
            terrainBaseY + 0.05,
            s.position.x,
            s.position.z,
            s.attitude.yaw,
            yawView
          );
          const pr = project3D(camPt, cx, cy, modelScale, camElev);
          if (i === 0) ctx.moveTo(pr.x, pr.y);
          else ctx.lineTo(pr.x, pr.y);
        }
        ctx.setLineDash([7, 5]);
        ctx.strokeStyle = isUAV
          ? 'rgba(56, 189, 248, 0.36)'
          : 'rgba(45, 212, 191, 0.42)';
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.setLineDash([]);

        const wps = s.waypoints;
        if (wps.length > 1) {
          ctx.beginPath();
          for (let i = 0; i <= wps.length; i++) {
            const wp = wps[i % wps.length];
            const camPt = worldToCameraSpace(
              wp.x,
              wp.z,
              0.02,
              s.position.x,
              s.position.z,
              s.attitude.yaw,
              yawView
            );
            const pr = project3D(camPt, cx, cy, modelScale, camElev);
            if (i === 0) ctx.moveTo(pr.x, pr.y);
            else ctx.lineTo(pr.x, pr.y);
          }
          ctx.strokeStyle = s.rthActive
            ? 'rgba(245, 158, 11, 0.52)'
            : isUAV
              ? 'rgba(34, 211, 238, 0.38)'
              : 'rgba(45, 212, 191, 0.42)';
          ctx.lineWidth = 1.8;
          ctx.stroke();

          ctx.font = '600 8.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          wps.forEach((wp, idx) => {
            const topCam = worldToCameraSpace(
              wp.x,
              wp.z,
              0.06,
              s.position.x,
              s.position.z,
              s.attitude.yaw,
              yawView
            );
            const botCam = worldToCameraSpace(
              wp.x,
              wp.z,
              terrainBaseY + 0.04,
              s.position.x,
              s.position.z,
              s.attitude.yaw,
              yawView
            );
            if (topCam.z < -2.6) return;

            const topP = project3D(topCam, cx, cy, modelScale, camElev);
            const botP = project3D(botCam, cx, cy, modelScale, camElev);
            const isTarget = idx === s.activeWaypointIdx;
            const wpColor = isTarget
              ? '#10B981'
              : wp.id === 'HOME'
                ? '#F59E0B'
                : '#38BDF8';

            ctx.strokeStyle = wpColor;
            ctx.lineWidth = 1.1;
            ctx.setLineDash([2, 2]);
            ctx.beginPath();
            ctx.moveTo(topP.x, topP.y);
            ctx.lineTo(botP.x, botP.y);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.fillStyle = wpColor;
            ctx.beginPath();
            ctx.moveTo(topP.x, topP.y - 4.8);
            ctx.lineTo(topP.x + 4.8, topP.y);
            ctx.lineTo(topP.x, topP.y + 4.8);
            ctx.lineTo(topP.x - 4.8, topP.y);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = wpColor;
            ctx.fillText(wp.label, topP.x, topP.y - 8);
          });
        }
        ctx.restore();
      }

      // 4. Dynamic 3D Hazard Obstacle Volume & Avoidance Arc
      if (s.obstacle.active) {
        const obs = s.obstacle;
        const obsPulse = 1 + Math.sin(s.missionElapsedSec * 6.5) * 0.08;

        ctx.save();
        for (const ringY of [terrainBaseY + 0.05, 0.25]) {
          ctx.beginPath();
          for (let i = 0; i <= 24; i++) {
            const ang = (i / 24) * Math.PI * 2;
            const pt = worldToCameraSpace(
              obs.x + Math.cos(ang) * obs.radiusM * obsPulse,
              obs.z + Math.sin(ang) * obs.radiusM * obsPulse,
              ringY,
              s.position.x,
              s.position.z,
              s.attitude.yaw,
              yawView
            );
            const pr = project3D(pt, cx, cy, modelScale, camElev);
            if (i === 0) ctx.moveTo(pr.x, pr.y);
            else ctx.lineTo(pr.x, pr.y);
          }
          ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.9)';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }

        const centerObs = project3D(
          worldToCameraSpace(
            obs.x,
            obs.z,
            0.38,
            s.position.x,
            s.position.z,
            s.attitude.yaw,
            yawView
          ),
          cx,
          cy,
          modelScale,
          camElev
        );
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.fillStyle = '#FB7185';
        ctx.textAlign = 'center';
        ctx.fillText(
          obs.rerouting ? 'HAZARD // REROUTING' : `HAZARD ${obs.distanceM.toFixed(0)}m`,
          centerObs.x,
          centerObs.y
        );

        if (obs.avoidanceArc.length > 1) {
          ctx.beginPath();
          obs.avoidanceArc.forEach((ap, idx) => {
            const camP = worldToCameraSpace(
              ap.x,
              ap.z,
              0.04,
              s.position.x,
              s.position.z,
              s.attitude.yaw,
              yawView
            );
            const pr = project3D(camP, cx, cy, modelScale, camElev);
            if (idx === 0) ctx.moveTo(pr.x, pr.y);
            else ctx.lineTo(pr.x, pr.y);
          });
          ctx.setLineDash([5, 4]);
          ctx.strokeStyle = '#34D399';
          ctx.lineWidth = 2.2;
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();
      }

      // 5. Volumetric Scan Cone + Live Color-Coded LiDAR Point Cloud on Terrain
      {
        const sensorOrigin = project3D(
          rotateVehiclePoint({ x: 0, y: -0.04, z: 0.45 }, s.attitude.roll, s.attitude.pitch, yawView),
          cx,
          cy,
          modelScale,
          camElev
        );

        ctx.save();
        if (isUAV) {
          const sweep = Math.sin(s.missionElapsedSec * 2.4) * 0.25;
          const corners = [
            { x: -0.68, y: terrainBaseY + 0.08, z: 0.9 + sweep },
            { x: 0.68, y: terrainBaseY + 0.08, z: 0.9 + sweep },
            { x: 0.52, y: terrainBaseY + 0.08, z: 1.55 + sweep },
            { x: -0.52, y: terrainBaseY + 0.08, z: 1.55 + sweep },
          ].map((c) =>
            project3D(rotateYawOnly(c, yawView), cx, cy, modelScale, camElev)
          );

          ctx.fillStyle = 'rgba(34, 211, 238, 0.06)';
          ctx.strokeStyle = 'rgba(34, 211, 238, 0.28)';
          ctx.lineWidth = 1;
          for (let i = 0; i < 4; i++) {
            const c1 = corners[i];
            const c2 = corners[(i + 1) % 4];
            ctx.beginPath();
            ctx.moveTo(sensorOrigin.x, sensorOrigin.y);
            ctx.lineTo(c1.x, c1.y);
            ctx.lineTo(c2.x, c2.y);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(sensorOrigin.x, sensorOrigin.y);
            ctx.lineTo(c1.x, c1.y);
            ctx.stroke();
          }

          ctx.beginPath();
          corners.forEach((c, idx) =>
            idx === 0 ? ctx.moveTo(c.x, c.y) : ctx.lineTo(c.x, c.y)
          );
          ctx.closePath();
          ctx.fillStyle = 'rgba(16, 185, 129, 0.08)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(16, 185, 129, 0.45)';
          ctx.stroke();
        } else {
          const fanPts: Array<{ x: number; y: number }> = [sensorOrigin];
          for (let i = -5; i <= 5; i++) {
            const ang = (i / 5) * 0.58;
            const range = 1.9;
            const pt = rotateVehiclePoint(
              { x: Math.sin(ang) * range, y: -0.35, z: 0.45 + Math.cos(ang) * range },
              s.attitude.roll * 0.3,
              s.attitude.pitch * 0.5,
              yawView
            );
            const pr = project3D(pt, cx, cy, modelScale, camElev);
            fanPts.push({ x: pr.x, y: pr.y });
          }
          ctx.beginPath();
          fanPts.forEach((p, idx) =>
            idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)
          );
          ctx.closePath();
          ctx.fillStyle = 'rgba(34, 211, 238, 0.1)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(45, 212, 191, 0.5)';
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Animated Multi-Color LiDAR / Sonar Return Point Cloud
        const sweepZ = Math.sin(s.missionElapsedSec * 2.4) * 0.25;
        for (let row = 0; row < 5; row++) {
          for (let col = 0; col < 7; col++) {
            const lx = -0.62 + (col / 6) * 1.24 + Math.sin(s.missionElapsedSec * 6 + row) * 0.03;
            const lz = 0.85 + (row / 4) * 0.82 + sweepZ;
            const wx = lx + s.position.x * WORLD_TO_3D;
            const wz = lz + s.position.z * WORLD_TO_3D;
            const hVal = terrainHeight(wx, wz, isUAV);
            const ptCam = rotateYawOnly(
              { x: lx, y: terrainBaseY + hVal + 0.04, z: lz },
              yawView
            );
            const pr = project3D(ptCam, cx, cy, modelScale, camElev);

            // Determine return color: magenta/red near hazard, amber on slope, emerald on clear ground
            let dotCol = '#34D399';
            if (Math.abs(hVal) > 0.15) dotCol = '#FBBF24';
            if (s.obstacle.active && s.obstacle.distanceM < 24 && row >= 2 && col >= 2 && col <= 4) {
              dotCol = '#F43F5E';
            }
            ctx.fillStyle = dotCol;
            ctx.beginPath();
            ctx.arc(pr.x, pr.y, 1.9, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
      }

      // 6. Glowing 3D Flight-Path Ribbon Trail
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
            const ageNorm = i / ribbon.length;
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
              ? `rgba(255, 59, 48, ${ageNorm * 0.7})`
              : isUAV
                ? `rgba(34, 211, 238, ${ageNorm * 0.62})`
                : `rgba(45, 212, 191, ${ageNorm * 0.65})`;
            ctx.lineWidth = 1.4 + ageNorm * 3.8;
            ctx.beginPath();
            ctx.moveTo(pPrev.x, pPrev.y);
            ctx.lineTo(pCurr.x, pCurr.y);
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // 7. Expanding Nav Uncertainty Ring & Dead-Reckoning Drift Trail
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
            ? 'rgba(255, 59, 48, 0.85)'
            : 'rgba(245, 158, 11, 0.78)';
        const fillColor =
          s.nav.lockState === 'LOST'
            ? 'rgba(255, 59, 48, 0.1)'
            : 'rgba(245, 158, 11, 0.08)';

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
        ctx.lineWidth = 1.7;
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
          ctx.lineWidth = 1.9;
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
          ctx.arc(headPr.x, headPr.y, 3.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // 8. SWARM x3 Autonomous Wingmen + Glowing Mesh-Link Beams
      if (s.swarmMode === 'SWARM_X3' && s.wingmen.length > 0) {
        const leadProj = project3D({ x: 0, y: 0, z: 0 }, cx, cy, modelScale, camElev);
        const wmProjs: Array<{ x: number; y: number; id: string }> = [];
        const wmFaces: ProjectedFace[] = [];

        s.wingmen.forEach((wm) => {
          const offset = worldToCameraSpace(
            wm.x,
            wm.z,
            wm.yOffset,
            s.position.x,
            s.position.z,
            s.attitude.yaw,
            yawView
          );
          const pr = project3D(offset, cx, cy, modelScale, camElev);
          wmProjs.push({ x: pr.x, y: pr.y, id: wm.id });

          addShadedBox(
            wmFaces,
            { x: -0.14, y: -0.05, z: -0.19 },
            { x: 0.14, y: 0.06, z: 0.2 },
            offset,
            wm.roll,
            wm.pitch,
            yawView,
            cx,
            cy,
            modelScale,
            camElev,
            isUAV ? [45, 65, 95] : [20, 88, 96],
            '#A855F7',
            0.8
          );
        });

        // Glowing Cyan / Violet Inter-Vehicle Mesh-Link Laser Beams
        ctx.save();
        for (const wp of wmProjs) {
          const beamGrad = ctx.createLinearGradient(leadProj.x, leadProj.y, wp.x, wp.y);
          beamGrad.addColorStop(0, 'rgba(34, 211, 238, 0.85)');
          beamGrad.addColorStop(1, 'rgba(168, 85, 247, 0.85)');
          ctx.strokeStyle = beamGrad;
          ctx.lineWidth = 1.6;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(leadProj.x, leadProj.y);
          ctx.lineTo(wp.x, wp.y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        if (wmProjs.length === 2) {
          ctx.strokeStyle = 'rgba(168, 85, 247, 0.45)';
          ctx.lineWidth = 1.1;
          ctx.setLineDash([3, 4]);
          ctx.beginPath();
          ctx.moveTo(wmProjs[0].x, wmProjs[0].y);
          ctx.lineTo(wmProjs[1].x, wmProjs[1].y);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.restore();

        wmFaces.sort((a, b) => a.depth - b.depth);
        for (const face of wmFaces) {
          ctx.beginPath();
          face.pts.forEach((pt, idx) =>
            idx === 0 ? ctx.moveTo(pt.x, pt.y) : ctx.lineTo(pt.x, pt.y)
          );
          ctx.closePath();
          ctx.fillStyle = face.fill;
          ctx.fill();
          ctx.strokeStyle = face.stroke;
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        ctx.save();
        ctx.font = '600 8px "JetBrains Mono", monospace';
        ctx.fillStyle = '#C084FC';
        ctx.textAlign = 'center';
        wmProjs.forEach((wp) => {
          ctx.fillText(wp.id, wp.x, wp.y - 14);
        });
        ctx.restore();
      }

      // 9. Failsafe Containment Halo & Vertical Recovery Vector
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
        ctx.strokeStyle = 'rgba(255, 59, 48, 0.9)';
        ctx.lineWidth = 2;
        ctx.stroke();

        const dirY = isUAV ? -1 : 1;
        const aStart = project3D({ x: 1.26, y: 0.14 * -dirY, z: 0 }, cx, cy, modelScale, camElev);
        const aEnd = project3D({ x: 1.26, y: 0.62 * dirY, z: 0 }, cx, cy, modelScale, camElev);
        ctx.strokeStyle = '#FF3B30';
        ctx.lineWidth = 2.4;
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

      // 10. Animated 3D Wind / Current Vector Arrow
      {
        const relAng = ((s.disturbance.headingDeg - s.attitude.yaw) * Math.PI) / 180;
        const dirX = Math.sin(relAng);
        const dirZ = Math.cos(relAng);
        const vecLength = 0.78 + s.disturbance.gustFactor * 0.95;
        const arrowColor =
          s.disturbance.gustFactor > 0.6
            ? '#F59E0B'
            : isUAV
              ? '#38BDF8'
              : '#2DD4BF';

        const tail = project3D(
          rotateYawOnly({ x: -dirX * vecLength, y: -0.48, z: -dirZ * vecLength }, yawView),
          cx,
          cy,
          modelScale,
          camElev
        );
        const tip = project3D(
          rotateYawOnly({ x: dirX * vecLength, y: -0.48, z: dirZ * vecLength }, yawView),
          cx,
          cy,
          modelScale,
          camElev
        );

        ctx.save();
        ctx.strokeStyle = arrowColor;
        ctx.lineWidth = 2 + s.disturbance.gustFactor * 1.8;
        ctx.globalAlpha = 0.85;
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
        ctx.fillStyle = '#F8FAFC';
        ctx.beginPath();
        ctx.arc(fx, fy, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // 11. Roll Bank Arc
      if (camMode !== 'TOP-DOWN') {
        const arcR = Math.min(w * 0.22, h * 0.32);
        ctx.save();
        ctx.translate(cx, cy);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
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
          3.4,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.restore();
      }

      // 12. Lead Shaded Carbon-Fiber / Dark-Metallic 3D Vehicle
      const faces: ProjectedFace[] = [];
      const zeroOffset = { x: 0, y: 0, z: 0 };
      if (isUAV) {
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
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(pA.x, pA.y);
          ctx.lineTo(pB.x, pB.y);
          ctx.stroke();
        }

        addShadedBox(
          faces,
          { x: -0.25, y: -0.09, z: -0.36 },
          { x: 0.25, y: 0.06, z: 0.38 },
          zeroOffset,
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [34, 46, 66],
          wireHighlight,
          0.92
        );
        addShadedBox(
          faces,
          { x: -0.19, y: 0.06, z: -0.26 },
          { x: 0.19, y: 0.15, z: 0.28 },
          zeroOffset,
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [56, 74, 102],
          wireHighlight,
          0.74
        );
        // Rear tail battery & avionics spine
        addShadedBox(
          faces,
          { x: -0.14, y: 0.04, z: -0.44 },
          { x: 0.14, y: 0.14, z: -0.22 },
          zeroOffset,
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [42, 54, 78],
          wireHighlight,
          0.72
        );
        // Front stabilized EO-IR Camera Gimbal suspended beneath nose
        addShadedBox(
          faces,
          { x: -0.1, y: -0.18, z: 0.32 },
          { x: 0.1, y: -0.05, z: 0.5 },
          zeroOffset,
          s.attitude.roll * 0.25,
          s.attitude.pitch * 0.25,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [22, 32, 48],
          '#38BDF8',
          0.85
        );
        addShadedBox(
          faces,
          { x: -0.12, y: -0.05, z: 0.38 },
          { x: 0.12, y: 0.07, z: 0.56 },
          zeroOffset,
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [74, 102, 134],
          activeAccent,
          0.76
        );
      } else {
        addShadedBox(
          faces,
          { x: -0.36, y: -0.22, z: -0.46 },
          { x: 0.36, y: 0.04, z: 0.46 },
          zeroOffset,
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [26, 40, 56],
          'rgba(56, 189, 248, 0.55)',
          0.96
        );
        addShadedBox(
          faces,
          { x: -0.34, y: 0.05, z: -0.44 },
          { x: 0.34, y: 0.28, z: 0.44 },
          zeroOffset,
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [24, 108, 118],
          wireHighlight,
          0.84
        );
        addShadedBox(
          faces,
          { x: -0.15, y: -0.09, z: 0.46 },
          { x: 0.15, y: 0.11, z: 0.6 },
          zeroOffset,
          s.attitude.roll,
          s.attitude.pitch,
          yawView,
          cx,
          cy,
          modelScale,
          camElev,
          [60, 128, 148],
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
          const isMotorDead = s.m2MotorLoss && item.idx === 1;
          const color = isMotorDead ? '#FF3B30' : getHeatColor(out, isFailsafe);

          // Ground downwash glow ring matching rotor heatmap color
          const washPt = project3D(
            rotateYawOnly(
              { x: item.pos.x, y: terrainBaseY + 0.06, z: item.pos.z },
              yawView
            ),
            cx,
            cy,
            modelScale,
            camElev
          );
          const washR = 9 + (out / 100) * 10;
          ctx.save();
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.ellipse(washPt.x, washPt.y, washR, washR * 0.45, 0, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();

          ctx.strokeStyle = '#64748B';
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
          coneGrad.addColorStop(0, `${color}66`);
          coneGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = coneGrad;
          ctx.beginPath();
          ctx.moveTo(item.proj.x, item.proj.y);
          ctx.lineTo(coneL.x, coneL.y);
          ctx.lineTo(coneR.x, coneR.y);
          ctx.closePath();
          ctx.fill();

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
          ctx.fillStyle = `${color}22`;
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.7;
          ctx.stroke();

          for (const offset of [0, Math.PI / 2]) {
            const bladeAngle = isMotorDead
              ? 0.4 + offset
              : rotorPhaseRef.current * (item.idx % 2 === 0 ? 1 : -1) +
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
            ctx.strokeStyle = 'rgba(241, 245, 249, 0.65)';
            ctx.lineWidth = 1.3;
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
          ctx.fillText(
            isMotorDead ? 'M2 OFFLINE' : `${act?.id ?? ''} ${Math.round(out)}%`,
            item.proj.x,
            item.proj.y - 12
          );
        }

        // Blinking Aviation Navigation Strobes (Port Red, Starboard Green, Tail White; dimmed in STEALTH)
        const strobeBlink = Math.sin(s.missionElapsedSec * 9.5) > 0.45;
        const strobeAlpha = s.stealthMode ? 0.18 : strobeBlink ? 0.95 : 0.25;
        const strobeList: Array<{ pos: Vec3; color: string; r: number }> = [
          { pos: { x: -0.78, y: 0.06, z: 0.72 }, color: '#FF3B30', r: 3.8 }, // Port Crimson
          { pos: { x: 0.78, y: 0.06, z: 0.72 }, color: '#10B981', r: 3.8 }, // Starboard Emerald
          { pos: { x: 0, y: 0.14, z: -0.45 }, color: '#F8FAFC', r: strobeBlink ? 4.4 : 2.2 }, // Tail White
          { pos: { x: 0, y: -0.12, z: 0.51 }, color: '#38BDF8', r: 2.8 }, // Gimbal Lens Glint
        ];
        ctx.save();
        for (const st of strobeList) {
          const sp = project3D(
            rotateVehiclePoint(st.pos, s.attitude.roll, s.attitude.pitch, yawView),
            cx,
            cy,
            modelScale,
            camElev
          );
          ctx.globalAlpha = strobeAlpha * 0.4;
          ctx.fillStyle = st.color;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, st.r * 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = strobeAlpha;
          ctx.beginPath();
          ctx.arc(sp.x, sp.y, st.r, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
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
          const color = getHeatColor(out, isFailsafe);
          const r = 10 + (out / 100) * 6;

          ctx.beginPath();
          ctx.arc(item.proj.x, item.proj.y, r, 0, Math.PI * 2);
          ctx.fillStyle = `${color}26`;
          ctx.fill();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.7;
          ctx.stroke();

          for (const offset of [0, Math.PI / 2]) {
            const ang =
              rotorPhaseRef.current * (item.idx % 2 === 0 ? 1 : -1) + offset;
            ctx.strokeStyle = 'rgba(241, 245, 249, 0.72)';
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

      // 13. Nose Heading Vector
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
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(noseBase.x, noseBase.y);
      ctx.lineTo(noseTip.x, noseTip.y);
      ctx.stroke();

      // 14. Fighter-Jet PFD Velocity & Altitude/Depth Tapes
      if (camMode !== 'TOP-DOWN') {
        const tapeH = 144;
        const tapeTop = cy - tapeH * 0.5;
        const spdX = Math.max(14, cx - 210);
        const altX = cx + 160;

        ctx.save();
        ctx.fillStyle = 'rgba(7, 10, 15, 0.75)';
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
        ctx.fillRect(spdX, tapeTop, 46, tapeH);
        ctx.strokeRect(spdX, tapeTop, 46, tapeH);

        ctx.beginPath();
        ctx.rect(spdX, tapeTop + 2, 46, tapeH - 4);
        ctx.clip();

        ctx.font = '500 8.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        const spdCenter = s.groundSpeed;
        const pxPerUnitSpd = 12;
        for (let v = Math.floor(spdCenter - 6); v <= Math.ceil(spdCenter + 6); v += 2) {
          if (v < 0) continue;
          const y = cy - (v - spdCenter) * pxPerUnitSpd;
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
          ctx.beginPath();
          ctx.moveTo(spdX + 36, y);
          ctx.lineTo(spdX + 46, y);
          ctx.stroke();
          ctx.fillStyle = '#94A3B8';
          ctx.fillText(`${v}`, spdX + 32, y + 3);
        }
        ctx.restore();

        ctx.fillStyle = '#0B0F17';
        ctx.strokeStyle = activeAccent;
        ctx.fillRect(spdX, cy - 10, 50, 20);
        ctx.strokeRect(spdX, cy - 10, 50, 20);
        ctx.font = '700 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#F1F5F9';
        ctx.textAlign = 'center';
        ctx.fillText(`${s.groundSpeed.toFixed(1)}`, spdX + 25, cy + 3.5);
        ctx.font = '600 7.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#38BDF8';
        ctx.fillText('M/S', spdX + 23, tapeTop - 5);

        if (altX < (isWide ? w - 456 : w - 58)) {
          ctx.save();
          ctx.fillStyle = 'rgba(7, 10, 15, 0.75)';
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.25)';
          ctx.fillRect(altX, tapeTop, 48, tapeH);
          ctx.strokeRect(altX, tapeTop, 48, tapeH);

          ctx.beginPath();
          ctx.rect(altX, tapeTop + 2, 48, tapeH - 4);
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
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
            ctx.beginPath();
            ctx.moveTo(altX, y);
            ctx.lineTo(altX + 9, y);
            ctx.stroke();
            ctx.fillStyle = '#94A3B8';
            ctx.fillText(`${m}`, altX + 12, y + 3);
          }

          const tgtY = isUAV
            ? cy - (s.targetVerticalPos - altCenter) * pxPerM
            : cy + (s.targetVerticalPos - altCenter) * pxPerM;
          ctx.fillStyle = '#F59E0B';
          ctx.beginPath();
          ctx.moveTo(altX, tgtY);
          ctx.lineTo(altX + 7, tgtY - 4);
          ctx.lineTo(altX + 7, tgtY + 4);
          ctx.closePath();
          ctx.fill();
          ctx.restore();

          ctx.fillStyle = '#0B0F17';
          ctx.strokeStyle = '#F59E0B';
          ctx.fillRect(altX - 4, cy - 10, 52, 20);
          ctx.strokeRect(altX - 4, cy - 10, 52, 20);
          ctx.font = '700 10px "JetBrains Mono", monospace';
          ctx.fillStyle = '#F1F5F9';
          ctx.textAlign = 'center';
          ctx.fillText(`${s.verticalPos.toFixed(1)}`, altX + 22, cy + 3.5);
          ctx.font = '600 7.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#F59E0B';
          ctx.fillText(isUAV ? 'ALT M' : 'DEP M', altX + 24, tapeTop - 5);
        }
      }

      // 15. Top Compass Heading Tape
      const tapeWidth = isWide ? Math.min(350, w - 450) : w - 20;
      const tapeLeft = cx - tapeWidth * 0.5;
      ctx.fillStyle = 'rgba(7, 10, 15, 0.84)';
      ctx.fillRect(tapeLeft, 6, tapeWidth, 28);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.strokeRect(tapeLeft, 6, tapeWidth, 28);

      const pxPerDeg = 3.4;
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

      {/* Top-Left Tactical Controls: Camera Mode + Swarm Formation Mode */}
      <div className="stage-top-left">
        <div className="stage-meta-tag mono">
          <span className="status-led" data-state={isFailsafe ? 'crit' : 'ok'} />
          <span>SYS.01 // {labels.modeTitle}</span>
          <span className="sep">|</span>
          <span>{snapshot.pressureLabel}</span>
          {isReplay && <span className="replay-chip">REPLAY</span>}
        </div>

        <div className="stage-pill-row">
          <div className="camera-mode-pill mono" role="group" aria-label="3D Camera Mode">
            {(['CHASE', 'ORBIT', 'TOP-DOWN'] as CameraMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`cam-btn ${cameraMode === mode ? 'active' : ''}`}
                onClick={() => {
                  avionicsAudio.playClick();
                  onCancelDemo();
                  setCameraMode(mode);
                }}
              >
                {mode}
              </button>
            ))}
          </div>

          <div className="camera-mode-pill swarm-pill mono" role="group" aria-label="Swarm Mode">
            {(['SOLO', 'SWARM_X3'] as SwarmMode[]).map((sm) => (
              <button
                key={sm}
                type="button"
                className={`cam-btn ${snapshot.swarmMode === sm ? 'active-swarm' : ''}`}
                onClick={() => {
                  avionicsAudio.playClick();
                  onChangeSwarmMode(sm);
                }}
              >
                {sm === 'SOLO' ? 'SOLO' : 'SWARM x3'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Always-Visible Expanded PiP Window (with interactive waypoint drop + RTH) */}
      <PiPTacticalFeed
        snapshotRef={snapshotRef}
        snapshot={snapshot}
        onAddWaypoint={onAddWaypoint}
        onEngageRth={onEngageRth}
      />

      {/* Manual Override Virtual Joystick */}
      {snapshot.flightMode === 'MANUAL' && (
        <ManualJoystick
          vehicleMode={snapshot.vehicleMode}
          onChangeInput={onChangeManualInput}
        />
      )}

      {/* Compact Attitude & Nav Readout Strip */}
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
              snapshot.imuInnovationDeg > snapshot.limits.ekfGateDeg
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
        {snapshot.swarmMode === 'SWARM_X3' && (
          <div className="att-chip att-swarm">
            <span className="att-k">MESH x3</span>
            <span className="att-v">
              {snapshot.formationSpacingM.toFixed(1)}m
            </span>
          </div>
        )}
      </div>

      {(showDriftPill || showThrustCapPill || isFailsafe || snapshot.obstacle.rerouting) && (
        <div className="stage-alert-stack mono">
          {isFailsafe && (
            <div className="vp-badge vp-crit pulse-crit">
              ! SAFE_FAILSAFE ENGAGED // {labels.failsafeActionLabel} !
            </div>
          )}
          {snapshot.obstacle.rerouting && (
            <div className="vp-badge vp-warn">
              OBSTACLE DETECTED ({snapshot.obstacle.distanceM.toFixed(1)}m) // AUTO-REROUTE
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
