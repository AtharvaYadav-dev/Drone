import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { avionicsAudio } from '../audio/avionicsAudio';
import {
  buildRovModel,
  buildUavModel,
  BuiltVehicle,
} from '../three/buildVehicles';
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

const DEG2RAD = Math.PI / 180;
const WORLD_TO_3D = 0.085;
const TERRAIN_Y = -1.65;

function terrainHeight(wx: number, wz: number, isUAV: boolean): number {
  if (isUAV) {
    return (
      Math.sin(wx * 0.95) * Math.cos(wz * 0.85) * 0.34 +
      Math.sin(wx * 2.1 + wz * 1.3) * 0.11
    );
  }
  return (
    Math.sin(wx * 0.75 + 0.5) * Math.cos(wz * 0.75) * 0.28 +
    Math.cos(wx * 1.7 - wz * 1.1) * 0.1
  );
}

function lerpRgb(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number
): [number, number, number] {
  const u = Math.max(0, Math.min(1, t));
  return [
    (c1[0] + (c2[0] - c1[0]) * u) / 255,
    (c1[1] + (c2[1] - c1[1]) * u) / 255,
    (c1[2] + (c2[2] - c1[2]) * u) / 255,
  ];
}

function getHeatColorHex(pct: number, isFailsafe: boolean): number {
  if (isFailsafe || pct >= 85) return 0xff3b30;
  if (pct >= 68) return 0xf59e0b;
  if (pct >= 45) return 0x10b981;
  return 0x22d3ee;
}

function getHeatColorCss(pct: number, isFailsafe: boolean): string {
  if (isFailsafe || pct >= 85) return '#FF3B30';
  if (pct >= 68) return '#F59E0B';
  if (pct >= 45) return '#10B981';
  return '#22D3EE';
}

function worldToScene(
  wx: number,
  wz: number,
  wy: number,
  vehX: number,
  vehZ: number,
  vehYawDeg: number
): THREE.Vector3 {
  const dx = (wx - vehX) * WORLD_TO_3D;
  const dz = (wz - vehZ) * WORLD_TO_3D;
  // Rotate so vehicle heading is aligned along +Z in scene local space
  const rad = (-vehYawDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return new THREE.Vector3(dx * c - dz * s, wy, dx * s + dz * c);
}

function projectToScreen(
  v: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  w: number,
  h: number
): { x: number; y: number; visible: boolean } {
  const p = v.clone().project(camera);
  return {
    x: (p.x * 0.5 + 0.5) * w,
    y: (-p.y * 0.5 + 0.5) * h,
    visible: p.z < 1 && p.z > -1,
  };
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

  const containerRef = useRef<HTMLDivElement | null>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const hudCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    const glCanvas = webglCanvasRef.current;
    const hudCanvas = hudCanvasRef.current;
    if (!container || !glCanvas || !hudCanvas) return;

    // 1. Initialize Three.js WebGLRenderer, Scene & Camera
    const renderer = new THREE.WebGLRenderer({
      canvas: glCanvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x05070a);
    scene.fog = new THREE.FogExp2(0x060a14, 0.065);

    const camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 80);

    // 2. Cinematic 3-Point Tactical Lighting Setup
    const hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x1e293b, 0.72);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xe2e8f0, 2.35);
    keyLight.position.set(2.5, 5.5, 3.0);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 2.8);
    rimLight.position.set(-2.8, 2.4, -4.5);
    scene.add(rimLight);

    const bounceLight = new THREE.DirectionalLight(0xf59e0b, 0.95);
    bounceLight.position.set(0.5, -4.0, 1.5);
    scene.add(bounceLight);

    // 3. Lead & Wingmen Vehicles (UAV + ROV built once and toggled cleanly)
    const uavLead: BuiltVehicle = buildUavModel(false);
    const rovLead: BuiltVehicle = buildRovModel(false);
    uavLead.root.rotation.order = 'YXZ';
    rovLead.root.rotation.order = 'YXZ';
    scene.add(uavLead.root);
    scene.add(rovLead.root);

    const uavWingmen = [buildUavModel(true), buildUavModel(true)];
    const rovWingmen = [buildRovModel(true), buildRovModel(true)];
    [...uavWingmen, ...rovWingmen].forEach((wm) => {
      wm.root.scale.setScalar(0.62);
      wm.root.rotation.order = 'YXZ';
      wm.root.visible = false;
      scene.add(wm.root);
    });

    // Inter-vehicle Swarm Mesh Beams
    const meshBeamGeo = new THREE.BufferGeometry();
    meshBeamGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(6 * 3), 3)
    );
    const meshBeamMat = new THREE.LineBasicMaterial({
      color: 0xa855f7,
      transparent: true,
      opacity: 0.78,
    });
    const meshBeamLines = new THREE.LineSegments(meshBeamGeo, meshBeamMat);
    meshBeamLines.visible = false;
    scene.add(meshBeamLines);

    // 4. Hypsometric 3D Terrain / Bioluminescent Seabed Mesh
    const terrainGeo = new THREE.PlaneGeometry(15, 15, 34, 34);
    terrainGeo.rotateX(-Math.PI / 2);
    const tPosAttr = terrainGeo.attributes.position as THREE.BufferAttribute;
    const tColorArr = new Float32Array(tPosAttr.count * 3);
    terrainGeo.setAttribute('color', new THREE.BufferAttribute(tColorArr, 3));

    const terrainSolidMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.75,
      metalness: 0.15,
      transparent: true,
      opacity: 0.55,
    });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainSolidMat);
    terrainMesh.position.y = TERRAIN_Y;
    scene.add(terrainMesh);

    const terrainWireMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      wireframe: true,
      transparent: true,
      opacity: 0.34,
    });
    const terrainWire = new THREE.Mesh(terrainGeo, terrainWireMat);
    terrainWire.position.y = TERRAIN_Y + 0.005;
    scene.add(terrainWire);

    // 5. Live Color-Coded LiDAR / Sonar Point Cloud
    const lidarCount = 35;
    const lidarGeo = new THREE.BufferGeometry();
    const lidarPos = new Float32Array(lidarCount * 3);
    const lidarCol = new Float32Array(lidarCount * 3);
    lidarGeo.setAttribute('position', new THREE.BufferAttribute(lidarPos, 3));
    lidarGeo.setAttribute('color', new THREE.BufferAttribute(lidarCol, 3));
    const lidarMat = new THREE.PointsMaterial({
      size: 0.085,
      vertexColors: true,
      transparent: true,
      opacity: 0.92,
    });
    const lidarPoints = new THREE.Points(lidarGeo, lidarMat);
    scene.add(lidarPoints);

    // 6. Volumetric Scan Frustum (UAV)
    const frustumGeo = new THREE.BufferGeometry();
    frustumGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(8 * 3), 3)
    );
    const frustumMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.35,
    });
    const frustumLines = new THREE.LineSegments(frustumGeo, frustumMat);
    scene.add(frustumLines);

    // 7. Geofence Ring, Mission Trajectory Spline & Avoidance Arc
    const fenceGeo = new THREE.BufferGeometry();
    fenceGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(65 * 3), 3)
    );
    const fenceMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.32,
    });
    const fenceLine = new THREE.LineLoop(fenceGeo, fenceMat);
    scene.add(fenceLine);

    const maxWpLines = 16;
    const missionGeo = new THREE.BufferGeometry();
    missionGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(maxWpLines * 3), 3)
    );
    const missionMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.55,
    });
    const missionLine = new THREE.Line(missionGeo, missionMat);
    scene.add(missionLine);

    // Waypoint diamond markers pool
    const wpGroup = new THREE.Group();
    scene.add(wpGroup);
    const wpGeo = new THREE.OctahedronGeometry(0.11, 0);
    const wpMeshes: Array<{ mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }> = [];
    for (let i = 0; i < 12; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const mesh = new THREE.Mesh(wpGeo, mat);
      mesh.visible = false;
      wpGroup.add(mesh);
      wpMeshes.push({ mesh, mat });
    }

    // 8. Hazard Obstacle Cylinder & Avoidance Arc
    const hazardGroup = new THREE.Group();
    const hazardCylGeo = new THREE.CylinderGeometry(1, 1, 1.4, 24, 1, true);
    const hazardCylMat = new THREE.MeshBasicMaterial({
      color: 0xf43f5e,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const hazardCyl = new THREE.Mesh(hazardCylGeo, hazardCylMat);
    const hazardRingGeo = new THREE.TorusGeometry(1, 0.02, 8, 32);
    const hazardRingMat = new THREE.MeshBasicMaterial({
      color: 0xff3b30,
      transparent: true,
      opacity: 0.9,
    });
    const hazardRing = new THREE.Mesh(hazardRingGeo, hazardRingMat);
    hazardRing.rotation.x = Math.PI / 2;
    hazardRing.position.y = 0.65;
    hazardGroup.add(hazardCyl, hazardRing);
    hazardGroup.visible = false;
    scene.add(hazardGroup);

    const avoidGeo = new THREE.BufferGeometry();
    avoidGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(12 * 3), 3)
    );
    const avoidMat = new THREE.LineBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.9,
    });
    const avoidLine = new THREE.Line(avoidGeo, avoidMat);
    avoidLine.visible = false;
    scene.add(avoidLine);

    // 9. Flight Ribbon Trail & Nav Uncertainty Halo
    const trailMax = 32;
    const trailGeo = new THREE.BufferGeometry();
    trailGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array(trailMax * 3), 3)
    );
    const trailMat = new THREE.LineBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.68,
    });
    const trailLine = new THREE.Line(trailGeo, trailMat);
    scene.add(trailLine);
    const trailBuffer: THREE.Vector3[] = [];
    let lastTrailT = 0;

    const cepGeo = new THREE.RingGeometry(0.95, 1.0, 48);
    cepGeo.rotateX(-Math.PI / 2);
    const cepMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    });
    const cepRing = new THREE.Mesh(cepGeo, cepMat);
    cepRing.position.y = -0.55;
    cepRing.visible = false;
    scene.add(cepRing);

    const fsHaloGeo = new THREE.TorusGeometry(1.18, 0.022, 8, 48);
    fsHaloGeo.rotateX(Math.PI / 2);
    const fsHaloMat = new THREE.MeshBasicMaterial({
      color: 0xff3b30,
      transparent: true,
      opacity: 0.85,
    });
    const fsHalo = new THREE.Mesh(fsHaloGeo, fsHaloMat);
    fsHalo.visible = false;
    scene.add(fsHalo);

    // 10. 3D Wind / Current Vector Arrow
    const windGroup = new THREE.Group();
    const windArrow = new THREE.ArrowHelper(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(0, -0.55, -0.8),
      1.6,
      0x38bdf8,
      0.24,
      0.12
    );
    windGroup.add(windArrow);
    scene.add(windGroup);

    // 11. 3D Atmospheric Particles (Wind Streaks / Bioluminescent Bubbles)
    const pCount = 48;
    const pGeo = new THREE.BufferGeometry();
    const pPos = new Float32Array(pCount * 3);
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
    const pSeeds = Array.from({ length: pCount }, () => ({
      x: (Math.random() - 0.5) * 7,
      y: -1.3 + Math.random() * 2.8,
      z: (Math.random() - 0.5) * 7,
      spd: 0.6 + Math.random() * 0.9,
    }));
    const pMat = new THREE.PointsMaterial({
      color: 0x7dd3fc,
      size: 0.055,
      transparent: true,
      opacity: 0.55,
    });
    const envParticles = new THREE.Points(pGeo, pMat);
    scene.add(envParticles);

    // Resize handling
    let width = 800;
    let height = 500;
    const resize = () => {
      const rect = container.getBoundingClientRect();
      width = Math.max(10, rect.width);
      height = Math.max(10, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      renderer.setSize(width, height, false);
      hudCanvas.width = Math.floor(width * dpr);
      hudCanvas.height = Math.floor(height * dpr);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    let animId = 0;
    let lastTime = performance.now();
    let rotorSpin = 0;

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const s = snapshotRef.current;
      const isUAV = s.vehicleMode === 'UAV';
      const isFailsafe = s.flightMode === 'SAFE_FAILSAFE';
      const thrustCapped = s.power.thrustCapPct < 92;
      const t = s.missionElapsedSec;

      // Update scene atmosphere & 3-point bounce color
      if (isUAV) {
        (scene.background as THREE.Color).setHex(0x05070e);
        (scene.fog as THREE.FogExp2).color.setHex(0x080e1d);
        bounceLight.color.setHex(0xf59e0b);
        rimLight.color.setHex(0x38bdf8);
        pMat.color.setHex(s.disturbance.gustFactor > 0.55 ? 0xfbbf24 : 0x94a3b8);
      } else {
        (scene.background as THREE.Color).setHex(0x020812);
        (scene.fog as THREE.FogExp2).color.setHex(0x031828);
        bounceLight.color.setHex(0x14b8a6);
        rimLight.color.setHex(0x2dd4bf);
        pMat.color.setHex(0x67e8f9);
      }

      // Toggle Lead UAV vs ROV visibility
      uavLead.root.visible = isUAV;
      rovLead.root.visible = !isUAV;
      const activeLead = isUAV ? uavLead : rovLead;

      // Subtle micro-hover stabilization & physical attitude
      const microRoll = Math.sin(t * 7.3) * 0.45 + Math.cos(t * 11.1) * 0.25;
      const microPitch = Math.cos(t * 6.1) * 0.4 + Math.sin(t * 9.4) * 0.2;
      const hoverBob = Math.sin(t * 2.6) * 0.025;

      activeLead.root.position.set(0, hoverBob, 0);
      activeLead.root.rotation.set(
        (s.attitude.pitch + microPitch) * DEG2RAD,
        0,
        -(s.attitude.roll + microRoll) * DEG2RAD
      );

      // Stabilize EO/IR gimbal slightly counter to body tilt
      if (uavLead.gimbalPitchGroup) {
        uavLead.gimbalPitchGroup.rotation.x =
          0.18 - s.attitude.pitch * DEG2RAD * 0.65;
      }

      // Battery charge LED strip color
      if (uavLead.batteryLedMat) {
        uavLead.batteryLedMat.color.setHex(
          s.power.voltage < s.limits.critVoltRth
            ? 0xff3b30
            : s.power.voltage < 22.2
              ? 0xf59e0b
              : 0x10b981
        );
      }

      // Animate Rotors / Thrusters, Blur Discs & Dynamic Thrust Rings
      const avgOut =
        s.actuators.reduce((acc, a) => acc + a.outputPct, 0) /
        Math.max(1, s.actuators.length);
      rotorSpin += dt * (12 + (avgOut / 100) * 42);

      activeLead.rotors.forEach((r) => {
        const act = s.actuators[r.idx];
        const out = act?.outputPct ?? 45;
        const isDead = s.m2MotorLoss && r.idx === 1;
        const dir = r.idx % 2 === 0 ? 1 : -1;

        if (!isDead) {
          r.spinGroup.rotation.y = rotorSpin * dir + r.idx * 0.9;
        }
        r.blurMat.opacity = isDead ? 0.04 : 0.28 + (out / 100) * 0.55;

        const heatHex = isDead ? 0xff3b30 : getHeatColorHex(out, isFailsafe);
        r.thrustRingMat.color.setHex(heatHex);
        // Ultra-thin subtle ring in nominal; brightens cleanly under high load / M2 loss / failsafe
        r.thrustRingMat.opacity =
          isDead || isFailsafe || out >= 70 || thrustCapped
            ? 0.85
            : 0.22;

        r.thrustConeMat.color.setHex(heatHex);
        r.thrustConeMat.opacity = isDead ? 0 : 0.04 + (out / 100) * 0.14;
        r.thrustCone.scale.set(1, 0.7 + (out / 100) * 0.8, 1);
      });

      // Animate Micro-LED Aviation Strobes (dimmed in STEALTH 15M)
      const stealthScale = s.stealthMode ? 0.14 : 1.0;
      activeLead.strobes.forEach((st) => {
        const pulse = Math.sin(t * 9.5 + st.phaseOffset);
        const on = pulse > 0.55;
        const intensity = (on ? 1.0 : 0.16) * stealthScale;
        st.bulbMat.color.copy(st.baseColor).multiplyScalar(0.35 + intensity * 0.9);
        st.haloMat.opacity = intensity * 0.88;
        if (st.pointLight) {
          st.pointLight.intensity = intensity * 0.65;
        }
      });

      // Update Camera Mode & Optical Center Offset (keeps vehicle centered in clear left-center stage)
      const camMode = cameraModeRef.current;
      const isWide = width > 820;
      const cx = isWide ? width * 0.34 : width * 0.5;
      const cy = isWide ? height * 0.42 : height * 0.47;

      camera.aspect = width / height;
      camera.setViewOffset(width, height, width * 0.5 - cx, height * 0.5 - cy, width, height);
      camera.updateProjectionMatrix();

      if (camMode === 'ORBIT') {
        const orbAng = t * 0.34;
        camera.position.set(Math.sin(orbAng) * 3.4, 1.35, Math.cos(orbAng) * 3.4);
      } else if (camMode === 'TOP-DOWN') {
        camera.position.set(0, 4.4, 0.35);
      } else {
        // CHASE mode
        camera.position.set(-0.75, 1.15, -3.15);
      }
      camera.lookAt(0, -0.08, 0.15);

      // Update Hypsometric 3D Terrain / Seabed Mesh
      {
        const colorAttr = terrainGeo.attributes.color as THREE.BufferAttribute;
        const offX = s.position.x * WORLD_TO_3D;
        const offZ = s.position.z * WORLD_TO_3D;
        const yawRad = (-s.attitude.yaw * Math.PI) / 180;
        const cosY = Math.cos(yawRad);
        const sinY = Math.sin(yawRad);

        for (let i = 0; i < tPosAttr.count; i++) {
          const lx = tPosAttr.getX(i);
          const lz = tPosAttr.getZ(i);
          // Rotate local grid vertex back to world frame to sample coherent continuous terrain
          const wx = lx * cosY + lz * sinY + offX;
          const wz = -lx * sinY + lz * cosY + offZ;
          const hVal = terrainHeight(wx, wz, isUAV);
          tPosAttr.setY(i, hVal);

          const normH = Math.max(0, Math.min(1, (hVal + 0.4) / 0.8));
          const rgb = isUAV
            ? normH < 0.5
              ? lerpRgb([30, 27, 115], [16, 185, 129], normH * 2)
              : lerpRgb([16, 185, 129], [245, 130, 56], (normH - 0.5) * 2)
            : normH < 0.5
              ? lerpRgb([10, 32, 84], [6, 182, 212], normH * 2)
              : lerpRgb([6, 182, 212], [94, 234, 212], (normH - 0.5) * 2);

          colorAttr.setXYZ(i, rgb[0], rgb[1], rgb[2]);
        }
        tPosAttr.needsUpdate = true;
        colorAttr.needsUpdate = true;
        terrainGeo.computeVertexNormals();
      }

      // Update Color-Coded LiDAR Point Cloud
      {
        const lp = lidarGeo.attributes.position as THREE.BufferAttribute;
        const lc = lidarGeo.attributes.color as THREE.BufferAttribute;
        const sweepZ = Math.sin(t * 2.4) * 0.32;
        const offX = s.position.x * WORLD_TO_3D;
        const offZ = s.position.z * WORLD_TO_3D;
        const yawRad = (-s.attitude.yaw * Math.PI) / 180;
        const cosY = Math.cos(yawRad);
        const sinY = Math.sin(yawRad);

        let idx = 0;
        for (let row = 0; row < 5; row++) {
          for (let col = 0; col < 7; col++) {
            const lx = -0.78 + (col / 6) * 1.56 + Math.sin(t * 6 + row) * 0.03;
            const lz = 0.8 + (row / 4) * 1.05 + sweepZ;
            const wx = lx * cosY + lz * sinY + offX;
            const wz = -lx * sinY + lz * cosY + offZ;
            const hVal = terrainHeight(wx, wz, isUAV);

            lp.setXYZ(idx, lx, TERRAIN_Y + hVal + 0.05, lz);
            let r = 0.2;
            let g = 0.83;
            let b = 0.6; // Emerald
            if (Math.abs(hVal) > 0.17) {
              r = 0.98;
              g = 0.75;
              b = 0.14; // Amber slope
            }
            if (s.obstacle.active && s.obstacle.distanceM < 24 && row >= 2 && col >= 2 && col <= 4) {
              r = 0.96;
              g = 0.25;
              b = 0.37; // Magenta/Red hazard
            }
            lc.setXYZ(idx, r, g, b);
            idx++;
          }
        }
        lp.needsUpdate = true;
        lc.needsUpdate = true;

        // Volumetric scan frustum lines (UAV)
        frustumLines.visible = isUAV;
        if (isUAV) {
          const fp = frustumGeo.attributes.position as THREE.BufferAttribute;
          const ox = 0;
          const oy = -0.14;
          const oz = 0.52;
          const corners = [
            [-0.78, TERRAIN_Y + 0.1, 0.8 + sweepZ],
            [0.78, TERRAIN_Y + 0.1, 0.8 + sweepZ],
            [0.78, TERRAIN_Y + 0.1, 1.85 + sweepZ],
            [-0.78, TERRAIN_Y + 0.1, 1.85 + sweepZ],
          ];
          for (let i = 0; i < 4; i++) {
            fp.setXYZ(i * 2, ox, oy, oz);
            fp.setXYZ(i * 2 + 1, corners[i][0], corners[i][1], corners[i][2]);
          }
          fp.needsUpdate = true;
        }
      }

      // Update Geofence, Mission Waypoints & Spline
      {
        const fAttr = fenceGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i <= 64; i++) {
          const ang = (i / 64) * Math.PI * 2;
          const pt = worldToScene(
            Math.cos(ang) * s.geofenceRadiusM,
            Math.sin(ang) * s.geofenceRadiusM,
            TERRAIN_Y + 0.1,
            s.position.x,
            s.position.z,
            s.attitude.yaw
          );
          fAttr.setXYZ(i, pt.x, pt.y, pt.z);
        }
        fAttr.needsUpdate = true;
        fenceMat.color.setHex(isUAV ? 0x38bdf8 : 0x2dd4bf);

        const mAttr = missionGeo.attributes.position as THREE.BufferAttribute;
        const wps = s.waypoints;
        const wpCount = Math.min(maxWpLines - 1, wps.length);
        for (let i = 0; i <= wpCount; i++) {
          const wp = wps[i % wps.length];
          const pt = worldToScene(
            wp.x,
            wp.z,
            0.0,
            s.position.x,
            s.position.z,
            s.attitude.yaw
          );
          mAttr.setXYZ(i, pt.x, pt.y, pt.z);
        }
        missionGeo.setDrawRange(0, wpCount + 1);
        mAttr.needsUpdate = true;
        missionMat.color.setHex(
          s.rthActive ? 0xf59e0b : isUAV ? 0x22d3ee : 0x2dd4bf
        );

        wpMeshes.forEach((item, idx) => {
          if (idx < wps.length) {
            const wp = wps[idx];
            const pt = worldToScene(
              wp.x,
              wp.z,
              0.04,
              s.position.x,
              s.position.z,
              s.attitude.yaw
            );
            item.mesh.position.copy(pt);
            item.mesh.rotation.y = t * 1.8;
            item.mesh.visible = true;
            item.mat.color.setHex(
              idx === s.activeWaypointIdx
                ? 0x10b981
                : wp.id === 'HOME'
                  ? 0xf59e0b
                  : 0x38bdf8
            );
          } else {
            item.mesh.visible = false;
          }
        });
      }

      // Update Dynamic Hazard Cylinder & Avoidance Arc
      if (s.obstacle.active) {
        const obs = s.obstacle;
        const pulse = 1 + Math.sin(t * 6.5) * 0.08;
        const pos = worldToScene(
          obs.x,
          obs.z,
          TERRAIN_Y + 0.72,
          s.position.x,
          s.position.z,
          s.attitude.yaw
        );
        hazardGroup.position.copy(pos);
        const r3d = obs.radiusM * WORLD_TO_3D * pulse;
        hazardGroup.scale.set(r3d, 1, r3d);
        hazardGroup.visible = true;

        if (obs.avoidanceArc.length > 1) {
          const aAttr = avoidGeo.attributes.position as THREE.BufferAttribute;
          const cnt = Math.min(12, obs.avoidanceArc.length);
          for (let i = 0; i < cnt; i++) {
            const ap = obs.avoidanceArc[i];
            const pt = worldToScene(
              ap.x,
              ap.z,
              0.04,
              s.position.x,
              s.position.z,
              s.attitude.yaw
            );
            aAttr.setXYZ(i, pt.x, pt.y, pt.z);
          }
          avoidGeo.setDrawRange(0, cnt);
          aAttr.needsUpdate = true;
          avoidLine.visible = true;
        }
      } else {
        hazardGroup.visible = false;
        avoidLine.visible = false;
      }

      // Update SWARM x3 Wingmen & Inter-Vehicle Mesh Beams
      const activeWingmen = isUAV ? uavWingmen : rovWingmen;
      const inactiveWingmen = isUAV ? rovWingmen : uavWingmen;
      inactiveWingmen.forEach((wm) => {
        wm.root.visible = false;
      });

      if (s.swarmMode === 'SWARM_X3' && s.wingmen.length === 2) {
        const bAttr = meshBeamGeo.attributes.position as THREE.BufferAttribute;
        s.wingmen.forEach((wm, idx) => {
          const model = activeWingmen[idx];
          const pos = worldToScene(
            wm.x,
            wm.z,
            wm.yOffset,
            s.position.x,
            s.position.z,
            s.attitude.yaw
          );
          model.root.position.copy(pos);
          model.root.rotation.set(wm.pitch * DEG2RAD, 0, -wm.roll * DEG2RAD);
          model.root.visible = true;

          model.rotors.forEach((r) => {
            r.spinGroup.rotation.y = rotorSpin * (r.idx % 2 === 0 ? 1 : -1);
          });

          // Lead -> Wingman beam
          bAttr.setXYZ(idx * 2, 0, hoverBob, 0);
          bAttr.setXYZ(idx * 2 + 1, pos.x, pos.y, pos.z);
        });
        // Wingman 1 -> Wingman 2 cross-link
        bAttr.setXYZ(4, activeWingmen[0].root.position.x, activeWingmen[0].root.position.y, activeWingmen[0].root.position.z);
        bAttr.setXYZ(5, activeWingmen[1].root.position.x, activeWingmen[1].root.position.y, activeWingmen[1].root.position.z);
        bAttr.needsUpdate = true;
        meshBeamLines.visible = true;
      } else {
        activeWingmen.forEach((wm) => {
          wm.root.visible = false;
        });
        meshBeamLines.visible = false;
      }

      // Update Flight Ribbon Trail
      if (t - lastTrailT >= 0.06) {
        lastTrailT = t;
        trailBuffer.push(new THREE.Vector3(0, hoverBob, -0.58));
        if (trailBuffer.length > trailMax) trailBuffer.shift();
      }
      if (trailBuffer.length > 1) {
        const trAttr = trailGeo.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < trailBuffer.length; i++) {
          const age = 1 - i / trailBuffer.length;
          trAttr.setXYZ(i, trailBuffer[i].x, trailBuffer[i].y, trailBuffer[i].z - age * 1.9);
        }
        trailGeo.setDrawRange(0, trailBuffer.length);
        trAttr.needsUpdate = true;
        trailMat.color.setHex(
          isFailsafe ? 0xff3b30 : isUAV ? 0x22d3ee : 0x2dd4bf
        );
      }

      // Update CEP Uncertainty Halo & Failsafe Containment Halo
      const showUncert =
        s.nav.posUncertaintyM > 1.0 ||
        s.nav.lockState === 'DEAD_RECKON' ||
        s.nav.lockState === 'LOST';
      cepRing.visible = showUncert;
      if (showUncert) {
        const cepR = Math.min(2.6, 0.55 + (s.nav.posUncertaintyM / 28) * 2.0);
        const pulse = 1 + Math.sin(t * 5.2) * 0.06;
        cepRing.scale.setScalar(cepR * pulse);
        cepMat.color.setHex(s.nav.lockState === 'LOST' ? 0xff3b30 : 0xf59e0b);
      }

      fsHalo.visible = isFailsafe;
      if (isFailsafe) {
        const fsP = 1 + Math.sin(t * 7) * 0.07;
        fsHalo.scale.setScalar(fsP);
      }

      // Update 3D Wind / Current Vector Arrow
      {
        const relRad = ((s.disturbance.headingDeg - s.attitude.yaw) * Math.PI) / 180;
        const dir = new THREE.Vector3(Math.sin(relRad), 0, Math.cos(relRad)).normalize();
        const len = 0.8 + s.disturbance.gustFactor * 1.25;
        windArrow.setDirection(dir);
        windArrow.setLength(len, 0.24, 0.12);
        windArrow.setColor(
          s.disturbance.gustFactor > 0.6
            ? 0xf59e0b
            : isUAV
              ? 0x38bdf8
              : 0x2dd4bf
        );
      }

      // Update 3D Atmospheric Particles (Wind Streaks / Bubbles)
      {
        const pa = pGeo.attributes.position as THREE.BufferAttribute;
        const relRad = ((s.disturbance.headingDeg - s.attitude.yaw) * Math.PI) / 180;
        const dx = Math.sin(relRad);
        const dz = Math.cos(relRad);
        const spd = isUAV
          ? (1.8 + s.disturbance.gustFactor * 6.0) * dt
          : (0.45 + s.disturbance.gustFactor * 1.4) * dt;

        for (let i = 0; i < pCount; i++) {
          const ps = pSeeds[i];
          if (isUAV) {
            ps.x += dx * ps.spd * spd;
            ps.z += dz * ps.spd * spd;
          } else {
            ps.y += ps.spd * spd * 0.7;
            ps.x += dx * ps.spd * spd * 0.4;
          }
          if (ps.x > 3.5) ps.x -= 7;
          if (ps.x < -3.5) ps.x += 7;
          if (ps.z > 3.5) ps.z -= 7;
          if (ps.z < -3.5) ps.z += 7;
          if (ps.y > 1.5) ps.y -= 2.8;
          pa.setXYZ(i, ps.x, ps.y, ps.z);
        }
        pa.needsUpdate = true;
      }

      // Render 3D WebGL Scene
      renderer.render(scene, camera);

      // 12. Render 2D Fighter-Jet PFD & Projected 3D Labels on Overlay Canvas
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const hudCtx = hudCanvas.getContext('2d');
      if (hudCtx) {
        hudCtx.save();
        hudCtx.scale(dpr, dpr);
        hudCtx.clearRect(0, 0, width, height);

        const activeAccent = isFailsafe
          ? '#FF3B30'
          : thrustCapped
            ? '#F59E0B'
            : isUAV
              ? '#22D3EE'
              : '#2DD4BF';

        // Screen-space projected labels for Waypoints, Motors, Swarm Wingmen, Hazard
        hudCtx.font = '600 8.5px "JetBrains Mono", monospace';
        hudCtx.textAlign = 'center';

        s.waypoints.forEach((wp, idx) => {
          if (idx >= wpMeshes.length) return;
          const proj = projectToScreen(
            wpMeshes[idx].mesh.position.clone().add(new THREE.Vector3(0, 0.18, 0)),
            camera,
            width,
            height
          );
          if (!proj.visible) return;
          hudCtx.fillStyle =
            idx === s.activeWaypointIdx
              ? '#34D399'
              : wp.id === 'HOME'
                ? '#FBBF24'
                : '#7DD3FC';
          hudCtx.fillText(wp.label, proj.x, proj.y);
        });

        // Rotor / Thruster percentage tags
        const tmpWorld = new THREE.Vector3();
        activeLead.rotors.forEach((r) => {
          r.worldAnchor.getWorldPosition(tmpWorld);
          tmpWorld.y += 0.16;
          const proj = projectToScreen(tmpWorld, camera, width, height);
          if (!proj.visible) return;
          const out = s.actuators[r.idx]?.outputPct ?? 50;
          const isDead = s.m2MotorLoss && r.idx === 1;
          hudCtx.fillStyle = isDead ? '#FF3B30' : getHeatColorCss(out, isFailsafe);
          hudCtx.fillText(
            isDead ? 'M2 OFFLINE' : `${r.id} ${Math.round(out)}%`,
            proj.x,
            proj.y
          );
        });

        // Swarm Wingmen tags
        if (s.swarmMode === 'SWARM_X3') {
          activeWingmen.forEach((wm, idx) => {
            const proj = projectToScreen(
              wm.root.position.clone().add(new THREE.Vector3(0, 0.24, 0)),
              camera,
              width,
              height
            );
            if (!proj.visible) return;
            hudCtx.fillStyle = '#C084FC';
            hudCtx.fillText(s.wingmen[idx]?.id ?? `WM-${idx + 2}`, proj.x, proj.y);
          });
        }

        // Hazard label
        if (s.obstacle.active) {
          const hProj = projectToScreen(
            hazardGroup.position.clone().add(new THREE.Vector3(0, 0.9, 0)),
            camera,
            width,
            height
          );
          if (hProj.visible) {
            hudCtx.fillStyle = '#FB7185';
            hudCtx.fillText(
              s.obstacle.rerouting
                ? 'HAZARD // REROUTING'
                : `HAZARD ${s.obstacle.distanceM.toFixed(0)}m`,
              hProj.x,
              hProj.y
            );
          }
        }

        // Central Pitch Ladder & Roll Bank Arc
        if (camMode !== 'TOP-DOWN') {
          hudCtx.save();
          hudCtx.translate(cx, cy);
          hudCtx.rotate((-s.attitude.roll * Math.PI) / 180);
          const pitchPx = s.attitude.pitch * 2.5;
          hudCtx.font = '500 8.5px "JetBrains Mono", monospace';
          hudCtx.fillStyle = 'rgba(226, 232, 240, 0.45)';
          hudCtx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
          hudCtx.lineWidth = 1;
          for (const deg of [-20, -10, 10, 20]) {
            const yOff = pitchPx - deg * 2.5;
            if (Math.abs(yOff) > height * 0.26) continue;
            const barW = Math.abs(deg) === 10 ? 34 : 22;
            if (deg < 0) hudCtx.setLineDash([4, 3]);
            else hudCtx.setLineDash([]);
            hudCtx.beginPath();
            hudCtx.moveTo(-barW - 34, yOff);
            hudCtx.lineTo(-34, yOff);
            hudCtx.moveTo(34, yOff);
            hudCtx.lineTo(barW + 34, yOff);
            hudCtx.stroke();
            hudCtx.setLineDash([]);
            hudCtx.textAlign = 'right';
            hudCtx.fillText(`${deg > 0 ? '+' : ''}${deg}`, -barW - 38, yOff + 3);
            hudCtx.textAlign = 'left';
            hudCtx.fillText(`${deg > 0 ? '+' : ''}${deg}`, barW + 38, yOff + 3);
          }
          hudCtx.restore();

          // Roll Bank Arc
          const arcR = Math.min(width * 0.22, height * 0.31);
          hudCtx.save();
          hudCtx.translate(cx, cy);
          hudCtx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
          hudCtx.lineWidth = 1;
          hudCtx.beginPath();
          hudCtx.arc(0, 0, arcR, -Math.PI * 0.72, -Math.PI * 0.28);
          hudCtx.stroke();
          const rollRad = (-90 - s.attitude.roll) * DEG2RAD;
          hudCtx.fillStyle = activeAccent;
          hudCtx.beginPath();
          hudCtx.arc(
            Math.cos(rollRad) * (arcR + 2),
            Math.sin(rollRad) * (arcR + 2),
            3.3,
            0,
            Math.PI * 2
          );
          hudCtx.fill();
          hudCtx.restore();

          // Left Velocity Tape & Right Altitude/Depth Tape
          const tapeH = 142;
          const tapeTop = cy - tapeH * 0.5;
          const spdX = Math.max(14, cx - 210);
          const altX = cx + 160;

          hudCtx.save();
          hudCtx.fillStyle = 'rgba(7, 10, 15, 0.74)';
          hudCtx.strokeStyle = 'rgba(56, 189, 248, 0.24)';
          hudCtx.fillRect(spdX, tapeTop, 46, tapeH);
          hudCtx.strokeRect(spdX, tapeTop, 46, tapeH);
          hudCtx.beginPath();
          hudCtx.rect(spdX, tapeTop + 2, 46, tapeH - 4);
          hudCtx.clip();
          hudCtx.font = '500 8.5px "JetBrains Mono", monospace';
          hudCtx.textAlign = 'right';
          for (let v = Math.floor(s.groundSpeed - 6); v <= Math.ceil(s.groundSpeed + 6); v += 2) {
            if (v < 0) continue;
            const y = cy - (v - s.groundSpeed) * 12;
            hudCtx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
            hudCtx.beginPath();
            hudCtx.moveTo(spdX + 36, y);
            hudCtx.lineTo(spdX + 46, y);
            hudCtx.stroke();
            hudCtx.fillStyle = '#94A3B8';
            hudCtx.fillText(`${v}`, spdX + 32, y + 3);
          }
          hudCtx.restore();

          hudCtx.fillStyle = '#0B0F17';
          hudCtx.strokeStyle = activeAccent;
          hudCtx.fillRect(spdX, cy - 10, 50, 20);
          hudCtx.strokeRect(spdX, cy - 10, 50, 20);
          hudCtx.font = '700 10px "JetBrains Mono", monospace';
          hudCtx.fillStyle = '#F1F5F9';
          hudCtx.textAlign = 'center';
          hudCtx.fillText(`${s.groundSpeed.toFixed(1)}`, spdX + 25, cy + 3.5);
          hudCtx.font = '600 7.5px "JetBrains Mono", monospace';
          hudCtx.fillStyle = '#38BDF8';
          hudCtx.fillText('M/S', spdX + 23, tapeTop - 5);

          if (altX < (isWide ? width - 456 : width - 58)) {
            hudCtx.save();
            hudCtx.fillStyle = 'rgba(7, 10, 15, 0.74)';
            hudCtx.strokeStyle = 'rgba(245, 158, 11, 0.25)';
            hudCtx.fillRect(altX, tapeTop, 48, tapeH);
            hudCtx.strokeRect(altX, tapeTop, 48, tapeH);
            hudCtx.beginPath();
            hudCtx.rect(altX, tapeTop + 2, 48, tapeH - 4);
            hudCtx.clip();
            hudCtx.font = '500 8.5px "JetBrains Mono", monospace';
            hudCtx.textAlign = 'left';
            const altCenter = s.verticalPos;
            const pxPerM = 4.2;
            for (
              let m = Math.floor((altCenter - 18) / 5) * 5;
              m <= Math.ceil((altCenter + 18) / 5) * 5;
              m += 5
            ) {
              if (m < 0) continue;
              const y = isUAV
                ? cy - (m - altCenter) * pxPerM
                : cy + (m - altCenter) * pxPerM;
              hudCtx.strokeStyle = 'rgba(148, 163, 184, 0.42)';
              hudCtx.beginPath();
              hudCtx.moveTo(altX, y);
              hudCtx.lineTo(altX + 9, y);
              hudCtx.stroke();
              hudCtx.fillStyle = '#94A3B8';
              hudCtx.fillText(`${m}`, altX + 12, y + 3);
            }
            const tgtY = isUAV
              ? cy - (s.targetVerticalPos - altCenter) * pxPerM
              : cy + (s.targetVerticalPos - altCenter) * pxPerM;
            hudCtx.fillStyle = '#F59E0B';
            hudCtx.beginPath();
            hudCtx.moveTo(altX, tgtY);
            hudCtx.lineTo(altX + 7, tgtY - 4);
            hudCtx.lineTo(altX + 7, tgtY + 4);
            hudCtx.closePath();
            hudCtx.fill();
            hudCtx.restore();

            hudCtx.fillStyle = '#0B0F17';
            hudCtx.strokeStyle = '#F59E0B';
            hudCtx.fillRect(altX - 4, cy - 10, 52, 20);
            hudCtx.strokeRect(altX - 4, cy - 10, 52, 20);
            hudCtx.font = '700 10px "JetBrains Mono", monospace';
            hudCtx.fillStyle = '#F1F5F9';
            hudCtx.textAlign = 'center';
            hudCtx.fillText(`${s.verticalPos.toFixed(1)}`, altX + 22, cy + 3.5);
            hudCtx.font = '600 7.5px "JetBrains Mono", monospace';
            hudCtx.fillStyle = '#F59E0B';
            hudCtx.fillText(isUAV ? 'ALT M' : 'DEP M', altX + 24, tapeTop - 5);
          }
        }

        // Top Compass Heading Tape
        const tapeWidth = isWide ? Math.min(350, width - 450) : width - 20;
        const tapeLeft = cx - tapeWidth * 0.5;
        hudCtx.fillStyle = 'rgba(7, 10, 15, 0.84)';
        hudCtx.fillRect(tapeLeft, 6, tapeWidth, 28);
        hudCtx.strokeStyle = 'rgba(56, 189, 248, 0.22)';
        hudCtx.strokeRect(tapeLeft, 6, tapeWidth, 28);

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
        hudCtx.save();
        hudCtx.beginPath();
        hudCtx.rect(tapeLeft + 4, 6, tapeWidth - 8, 28);
        hudCtx.clip();
        const startDeg = Math.floor((s.attitude.yaw - tapeWidth / (2 * pxPerDeg)) / 5) * 5;
        const endDeg = Math.ceil((s.attitude.yaw + tapeWidth / (2 * pxPerDeg)) / 5) * 5;
        hudCtx.font = '500 9.5px "JetBrains Mono", monospace';
        hudCtx.textAlign = 'center';
        for (let d = startDeg; d <= endDeg; d += 5) {
          const wrapped = ((d % 360) + 360) % 360;
          const x = cx + (d - s.attitude.yaw) * pxPerDeg;
          const isMajor = wrapped % 15 === 0;
          hudCtx.strokeStyle = isMajor ? 'rgba(241, 245, 249, 0.45)' : 'rgba(148, 163, 184, 0.25)';
          hudCtx.beginPath();
          hudCtx.moveTo(x, 34);
          hudCtx.lineTo(x, isMajor ? 24 : 28);
          hudCtx.stroke();
          if (isMajor) {
            const label = cardinals[wrapped] ?? wrapped.toString().padStart(3, '0');
            hudCtx.fillStyle = cardinals[wrapped] ? activeAccent : '#94A3B8';
            hudCtx.fillText(label, x, 19);
          }
        }
        hudCtx.restore();

        hudCtx.fillStyle = '#0B0F17';
        hudCtx.strokeStyle = activeAccent;
        hudCtx.lineWidth = 1.25;
        hudCtx.fillRect(cx - 29, 7, 58, 22);
        hudCtx.strokeRect(cx - 29, 7, 58, 22);
        hudCtx.fillStyle = '#F1F5F9';
        hudCtx.font = '700 11px "JetBrains Mono", monospace';
        hudCtx.textAlign = 'center';
        hudCtx.fillText(
          `${Math.round(s.attitude.yaw).toString().padStart(3, '0')}°`,
          cx,
          21.5
        );

        hudCtx.restore();
      }

      animId = requestAnimationFrame(renderFrame);
    };

    animId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(animId);
      observer.disconnect();
      uavLead.dispose();
      rovLead.dispose();
      uavWingmen.forEach((w) => w.dispose());
      rovWingmen.forEach((w) => w.dispose());
      meshBeamGeo.dispose();
      meshBeamMat.dispose();
      terrainGeo.dispose();
      terrainSolidMat.dispose();
      terrainWireMat.dispose();
      lidarGeo.dispose();
      lidarMat.dispose();
      frustumGeo.dispose();
      frustumMat.dispose();
      fenceGeo.dispose();
      fenceMat.dispose();
      missionGeo.dispose();
      missionMat.dispose();
      wpGeo.dispose();
      wpMeshes.forEach((w) => w.mat.dispose());
      hazardCylGeo.dispose();
      hazardCylMat.dispose();
      hazardRingGeo.dispose();
      hazardRingMat.dispose();
      avoidGeo.dispose();
      avoidMat.dispose();
      trailGeo.dispose();
      trailMat.dispose();
      cepGeo.dispose();
      cepMat.dispose();
      fsHaloGeo.dispose();
      fsHaloMat.dispose();
      pGeo.dispose();
      pMat.dispose();
      renderer.dispose();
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
      <canvas ref={webglCanvasRef} className="viewport-canvas" />
      <canvas ref={hudCanvasRef} className="viewport-hud-canvas" />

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

      {/* Always-Visible Expanded PiP Window */}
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
            <span className="att-v">{snapshot.formationSpacingM.toFixed(1)}m</span>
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
