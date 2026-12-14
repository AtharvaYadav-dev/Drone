import * as THREE from 'three';

export interface RotorAssembly {
  idx: number;
  id: string;
  spinGroup: THREE.Group;
  blurDisc: THREE.Mesh;
  blurMat: THREE.MeshBasicMaterial;
  thrustRing: THREE.Mesh;
  thrustRingMat: THREE.MeshBasicMaterial;
  thrustCone: THREE.Mesh;
  thrustConeMat: THREE.MeshBasicMaterial;
  worldAnchor: THREE.Object3D;
}

export interface StrobeAssembly {
  bulbMat: THREE.MeshBasicMaterial;
  haloMat: THREE.SpriteMaterial;
  pointLight?: THREE.PointLight;
  baseColor: THREE.Color;
  phaseOffset: number;
}

export interface BuiltVehicle {
  root: THREE.Group;
  rotors: RotorAssembly[];
  strobes: StrobeAssembly[];
  batteryLedMat?: THREE.MeshBasicMaterial;
  gimbalPitchGroup?: THREE.Group;
  floodCones?: THREE.MeshBasicMaterial[];
  dispose: () => void;
}

// Shared procedural textures (created lazily once)
let cachedCarbonTex: THREE.CanvasTexture | null = null;
let cachedPropBlurTex: THREE.CanvasTexture | null = null;
let cachedGlowSpriteTex: THREE.CanvasTexture | null = null;

function getCarbonTexture(): THREE.CanvasTexture {
  if (cachedCarbonTex) return cachedCarbonTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#181d26';
  ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 8) {
    for (let x = 0; x < 64; x += 8) {
      const alt = ((x + y) / 8) % 2 === 0;
      ctx.fillStyle = alt ? '#232a36' : '#10141b';
      ctx.fillRect(x, y, 4, 8);
      ctx.fillStyle = alt ? '#141922' : '#28303e';
      ctx.fillRect(x + 4, y, 4, 8);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  cachedCarbonTex = tex;
  return tex;
}

function getPropBlurTexture(): THREE.CanvasTexture {
  if (cachedPropBlurTex) return cachedPropBlurTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const cx = 64;
  const cy = 64;
  const grad = ctx.createRadialGradient(cx, cy, 8, cx, cy, 62);
  grad.addColorStop(0, 'rgba(200, 220, 240, 0.02)');
  grad.addColorStop(0.35, 'rgba(180, 205, 230, 0.14)');
  grad.addColorStop(0.82, 'rgba(210, 230, 250, 0.22)');
  grad.addColorStop(0.96, 'rgba(226, 238, 252, 0.08)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);

  // Subtle swept motion arcs
  ctx.strokeStyle = 'rgba(226, 238, 252, 0.22)';
  ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 42 + (i % 2) * 8, a, a + 0.75);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  cachedPropBlurTex = tex;
  return tex;
}

export function getGlowSpriteTexture(): THREE.CanvasTexture {
  if (cachedGlowSpriteTex) return cachedGlowSpriteTex;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.55)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  cachedGlowSpriteTex = tex;
  return tex;
}

function createExtrudedHull(
  points: Array<[number, number]>,
  depth: number,
  bevelSize = 0.025
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  points.forEach(([x, y], idx) => {
    if (idx === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 2,
  });
  geo.rotateX(Math.PI / 2);
  geo.translate(0, depth * 0.5, 0);
  geo.computeVertexNormals();
  return geo;
}

export function buildUavModel(isWingman = false): BuiltVehicle {
  const root = new THREE.Group();
  const rotors: RotorAssembly[] = [];
  const strobes: StrobeAssembly[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const carbonTex = getCarbonTexture();
  const blurTex = getPropBlurTexture();
  const glowTex = getGlowSpriteTexture();

  const carbonMat = new THREE.MeshStandardMaterial({
    color: 0x141820,
    roughness: 0.44,
    metalness: 0.35,
    bumpMap: carbonTex,
    bumpScale: 0.008,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x2c3442,
    roughness: 0.28,
    metalness: 0.78,
  });
  const anodizedMat = new THREE.MeshStandardMaterial({
    color: 0x3b4556,
    roughness: 0.24,
    metalness: 0.88,
  });
  const copperMat = new THREE.MeshStandardMaterial({
    color: 0xc26d27,
    roughness: 0.26,
    metalness: 0.92,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x0b0d12,
    roughness: 0.88,
    metalness: 0.05,
  });
  const lensGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0ea5e9,
    roughness: 0.06,
    metalness: 0.12,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    reflectivity: 0.95,
    emissive: 0x082f49,
    emissiveIntensity: 0.45,
  });
  const batteryLedMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });

  disposables.push(
    carbonMat,
    titaniumMat,
    anodizedMat,
    copperMat,
    rubberMat,
    lensGlassMat,
    batteryLedMat
  );

  // 1. Sculpted Tapered Carbon-Fiber Fuselage (Matrice 350 / Skydio X10 silhouette)
  // Shape coords: (x, -z) before rotateX(PI/2) -> +Z is forward!
  const lowerHullGeo = createExtrudedHull(
    [
      [0, -0.58], // sharp nose tip (+Z after rotate)
      [0.16, -0.44],
      [0.24, -0.14],
      [0.22, 0.28],
      [0.14, 0.52],
      [0, 0.58], // tapered tail (-Z)
      [-0.14, 0.52],
      [-0.22, 0.28],
      [-0.24, -0.14],
      [-0.16, -0.44],
    ],
    0.1,
    0.025
  );
  disposables.push(lowerHullGeo);
  const lowerHull = new THREE.Mesh(lowerHullGeo, carbonMat);
  lowerHull.position.y = 0.0;
  root.add(lowerHull);

  // Angled Aerodynamic Upper Canopy
  const canopyGeo = createExtrudedHull(
    [
      [0, -0.44],
      [0.12, -0.32],
      [0.17, -0.05],
      [0.15, 0.26],
      [0.09, 0.44],
      [-0.09, 0.44],
      [-0.15, 0.26],
      [-0.17, -0.05],
      [-0.12, -0.32],
    ],
    0.075,
    0.022
  );
  disposables.push(canopyGeo);
  const canopy = new THREE.Mesh(canopyGeo, titaniumMat);
  canopy.position.set(0, 0.085, 0.01);
  root.add(canopy);

  // Recessed Side Cooling Vents (Port & Starboard louvered fins)
  const ventGeo = new THREE.BoxGeometry(0.02, 0.018, 0.055);
  disposables.push(ventGeo);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const fin = new THREE.Mesh(ventGeo, anodizedMat);
      fin.position.set(side * 0.235, 0.02, 0.14 - i * 0.085);
      fin.rotation.y = side * 0.22;
      root.add(fin);
    }
  }

  // Top-Mounted Dual-Battery Bay + Glowing LED Charge Strip
  const batGeo = new THREE.BoxGeometry(0.095, 0.065, 0.34);
  const ledStripGeo = new THREE.BoxGeometry(0.18, 0.012, 0.024);
  disposables.push(batGeo, ledStripGeo);
  for (const side of [-1, 1]) {
    const bat = new THREE.Mesh(batGeo, carbonMat);
    bat.position.set(side * 0.062, 0.145, -0.02);
    root.add(bat);
  }
  const ledStrip = new THREE.Mesh(ledStripGeo, batteryLedMat);
  ledStrip.position.set(0, 0.18, 0.08);
  root.add(ledStrip);

  // Raised Cylindrical RTK / GNSS Puck Mast on Rear Deck
  const mastStemGeo = new THREE.CylinderGeometry(0.018, 0.022, 0.12, 12);
  const puckGeo = new THREE.CylinderGeometry(0.075, 0.082, 0.036, 20);
  const puckRingGeo = new THREE.TorusGeometry(0.076, 0.006, 8, 24);
  disposables.push(mastStemGeo, puckGeo, puckRingGeo);

  const mastStem = new THREE.Mesh(mastStemGeo, anodizedMat);
  mastStem.position.set(0, 0.2, -0.34);
  root.add(mastStem);

  const rtkPuck = new THREE.Mesh(puckGeo, titaniumMat);
  rtkPuck.position.set(0, 0.27, -0.34);
  root.add(rtkPuck);

  const rtkRing = new THREE.Mesh(puckRingGeo, anodizedMat);
  rtkRing.rotation.x = Math.PI / 2;
  rtkRing.position.set(0, 0.27, -0.34);
  root.add(rtkRing);

  // 2. Twin Angled Carbon Landing Skids with Rubberized Feet
  const legGeo = new THREE.CylinderGeometry(0.015, 0.014, 0.28, 10);
  const skidGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.72, 12);
  const footGeo = new THREE.SphereGeometry(0.024, 10, 10);
  disposables.push(legGeo, skidGeo, footGeo);

  for (const side of [-1, 1]) {
    for (const zOff of [-0.22, 0.2]) {
      const leg = new THREE.Mesh(legGeo, carbonMat);
      leg.position.set(side * 0.21, -0.14, zOff);
      leg.rotation.z = side * 0.3;
      root.add(leg);
    }
    const skid = new THREE.Mesh(skidGeo, carbonMat);
    skid.rotation.x = Math.PI / 2;
    skid.position.set(side * 0.255, -0.265, -0.01);
    root.add(skid);

    for (const zTip of [-0.36, 0.34]) {
      const foot = new THREE.Mesh(footGeo, rubberMat);
      foot.scale.set(1.1, 0.8, 1.3);
      foot.position.set(side * 0.255, -0.265, zTip);
      root.add(foot);
    }
  }

  // 3. Stabilized 2-Axis Under-Nose EO/IR Gimbal Turret
  const gimbalYawGroup = new THREE.Group();
  gimbalYawGroup.position.set(0, -0.08, 0.5);
  root.add(gimbalYawGroup);

  const yokeGeo = new THREE.CylinderGeometry(0.036, 0.032, 0.055, 14);
  const turretGeo = new THREE.SphereGeometry(0.088, 18, 16);
  const barrelGeo = new THREE.CylinderGeometry(0.044, 0.048, 0.06, 18);
  const glassGeo = new THREE.CircleGeometry(0.04, 18);
  const irBarrelGeo = new THREE.CylinderGeometry(0.022, 0.024, 0.05, 14);
  const irGlassGeo = new THREE.CircleGeometry(0.019, 14);
  disposables.push(yokeGeo, turretGeo, barrelGeo, glassGeo, irBarrelGeo, irGlassGeo);

  const yoke = new THREE.Mesh(yokeGeo, anodizedMat);
  gimbalYawGroup.add(yoke);

  const gimbalPitchGroup = new THREE.Group();
  gimbalPitchGroup.position.set(0, -0.065, 0.01);
  gimbalYawGroup.add(gimbalPitchGroup);

  const turretSphere = new THREE.Mesh(turretGeo, titaniumMat);
  turretSphere.scale.set(1.05, 0.92, 1.12);
  gimbalPitchGroup.add(turretSphere);

  const mainBarrel = new THREE.Mesh(barrelGeo, anodizedMat);
  mainBarrel.rotation.x = Math.PI / 2;
  mainBarrel.position.set(-0.022, -0.005, 0.075);
  gimbalPitchGroup.add(mainBarrel);

  const mainLens = new THREE.Mesh(glassGeo, lensGlassMat);
  mainLens.position.set(-0.022, -0.005, 0.106);
  gimbalPitchGroup.add(mainLens);

  const irBarrel = new THREE.Mesh(irBarrelGeo, anodizedMat);
  irBarrel.rotation.x = Math.PI / 2;
  irBarrel.position.set(0.044, 0.01, 0.072);
  gimbalPitchGroup.add(irBarrel);

  const irLens = new THREE.Mesh(irGlassGeo, lensGlassMat);
  irLens.position.set(0.044, 0.01, 0.098);
  gimbalPitchGroup.add(irLens);

  // 4. Four Angled Carbon-Fiber Tubular Arms, CNC Hinge Clamps, Brushless Motors & Propellers
  const armMounts: Array<{
    id: string;
    joint: THREE.Vector3;
    tip: THREE.Vector3;
    strobeColor: number;
  }> = [
    {
      id: 'M1',
      joint: new THREE.Vector3(-0.2, 0.03, 0.24),
      tip: new THREE.Vector3(-0.78, 0.11, 0.72),
      strobeColor: 0xff3b30, // Port Red
    },
    {
      id: 'M2',
      joint: new THREE.Vector3(0.2, 0.03, 0.24),
      tip: new THREE.Vector3(0.78, 0.11, 0.72),
      strobeColor: 0x10b981, // Starboard Green
    },
    {
      id: 'M3',
      joint: new THREE.Vector3(-0.19, 0.03, -0.24),
      tip: new THREE.Vector3(-0.76, 0.11, -0.7),
      strobeColor: 0xff3b30, // Port Red
    },
    {
      id: 'M4',
      joint: new THREE.Vector3(0.19, 0.03, -0.24),
      tip: new THREE.Vector3(0.76, 0.11, -0.7),
      strobeColor: 0x10b981, // Starboard Green
    },
  ];

  const clampGeo = new THREE.CylinderGeometry(0.046, 0.046, 0.068, 12);
  const motorBaseGeo = new THREE.CylinderGeometry(0.074, 0.08, 0.022, 18);
  const statorGeo = new THREE.CylinderGeometry(0.062, 0.062, 0.022, 18);
  const bellGeo = new THREE.CylinderGeometry(0.07, 0.072, 0.038, 20);
  const spinnerGeo = new THREE.ConeGeometry(0.024, 0.035, 14);
  const bladeGeo = new THREE.BoxGeometry(0.35, 0.007, 0.044);
  const blurDiscGeo = new THREE.CircleGeometry(0.39, 32);
  const ringGeo = new THREE.TorusGeometry(0.4, 0.0065, 8, 36);
  const coneGeo = new THREE.ConeGeometry(0.26, 0.48, 20, 1, true);
  const strobeBulbGeo = new THREE.SphereGeometry(0.02, 10, 10);

  disposables.push(
    clampGeo,
    motorBaseGeo,
    statorGeo,
    bellGeo,
    spinnerGeo,
    bladeGeo,
    blurDiscGeo,
    ringGeo,
    coneGeo,
    strobeBulbGeo
  );

  armMounts.forEach((m, idx) => {
    const dir = new THREE.Vector3().subVectors(m.tip, m.joint);
    const len = dir.length();
    const mid = new THREE.Vector3().addVectors(m.joint, m.tip).multiplyScalar(0.5);

    // Thick Carbon Tubular Arm
    const armGeo = new THREE.CylinderGeometry(0.027, 0.033, len, 12);
    disposables.push(armGeo);
    const armMesh = new THREE.Mesh(armGeo, carbonMat);
    armMesh.position.copy(mid);
    armMesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
    root.add(armMesh);

    // Metallic CNC Hinge Clamp at chassis joint
    const clampMesh = new THREE.Mesh(clampGeo, anodizedMat);
    clampMesh.position.copy(m.joint);
    clampMesh.rotation.z = Math.PI / 2;
    root.add(clampMesh);

    // Motor Mount Group at Arm Tip
    const motorGroup = new THREE.Group();
    motorGroup.position.copy(m.tip);
    root.add(motorGroup);

    const mountPlate = new THREE.Mesh(motorBaseGeo, anodizedMat);
    mountPlate.position.y = 0.01;
    motorGroup.add(mountPlate);

    // Exposed Copper Stator Ring
    const stator = new THREE.Mesh(statorGeo, copperMat);
    stator.position.y = 0.028;
    motorGroup.add(stator);

    // Anodized Motor Bell
    const bell = new THREE.Mesh(bellGeo, titaniumMat);
    bell.position.y = 0.052;
    motorGroup.add(bell);

    // Spinning Pitched 2-Blade Carbon Propeller
    const spinGroup = new THREE.Group();
    spinGroup.position.y = 0.075;
    motorGroup.add(spinGroup);

    const spinner = new THREE.Mesh(spinnerGeo, anodizedMat);
    spinner.position.y = 0.014;
    spinGroup.add(spinner);

    for (const side of [-1, 1]) {
      const blade = new THREE.Mesh(bladeGeo, carbonMat);
      blade.position.set(side * 0.185, 0.004, 0);
      blade.rotation.x = side * 0.24; // aerodynamic pitch twist
      spinGroup.add(blade);
    }

    // Translucent Motion-Blur Rotor Disc
    const blurMat = new THREE.MeshBasicMaterial({
      map: blurTex,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    disposables.push(blurMat);
    const blurDisc = new THREE.Mesh(blurDiscGeo, blurMat);
    blurDisc.rotation.x = -Math.PI / 2;
    blurDisc.position.y = 0.076;
    motorGroup.add(blurDisc);

    // Ultra-Thin Crisp Thrust Ring (shifts color on load/sag/failsafe)
    const thrustRingMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
    });
    disposables.push(thrustRingMat);
    const thrustRing = new THREE.Mesh(ringGeo, thrustRingMat);
    thrustRing.rotation.x = Math.PI / 2;
    thrustRing.position.y = 0.076;
    motorGroup.add(thrustRing);

    // Subtle Volumetric Downwash Thrust Cone
    const thrustConeMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    disposables.push(thrustConeMat);
    const thrustCone = new THREE.Mesh(coneGeo, thrustConeMat);
    thrustCone.position.y = -0.24;
    motorGroup.add(thrustCone);

    // Micro-LED Aviation Strobe on each arm tip (skip heavy pointlights on wingmen)
    const bulbMat = new THREE.MeshBasicMaterial({ color: m.strobeColor });
    const haloMat = new THREE.SpriteMaterial({
      map: glowTex,
      color: m.strobeColor,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.push(bulbMat, haloMat);

    const bulb = new THREE.Mesh(strobeBulbGeo, bulbMat);
    bulb.position.set(0, -0.018, 0);
    motorGroup.add(bulb);

    const halo = new THREE.Sprite(haloMat);
    halo.scale.set(0.18, 0.18, 1);
    halo.position.set(0, -0.018, 0);
    motorGroup.add(halo);

    let ptLight: THREE.PointLight | undefined;
    if (!isWingman && idx < 2) {
      ptLight = new THREE.PointLight(m.strobeColor, 0.45, 1.4);
      ptLight.position.set(0, -0.02, 0);
      motorGroup.add(ptLight);
    }

    strobes.push({
      bulbMat,
      haloMat,
      pointLight: ptLight,
      baseColor: new THREE.Color(m.strobeColor),
      phaseOffset: idx * 0.4,
    });

    rotors.push({
      idx,
      id: m.id,
      spinGroup,
      blurDisc,
      blurMat,
      thrustRing,
      thrustRingMat,
      thrustCone,
      thrustConeMat,
      worldAnchor: motorGroup,
    });
  });

  // White Rear Tail Anti-Collision Strobe
  const tailBulbMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
  const tailHaloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xf8fafc,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposables.push(tailBulbMat, tailHaloMat);
  const tailBulb = new THREE.Mesh(strobeBulbGeo, tailBulbMat);
  tailBulb.position.set(0, 0.14, -0.54);
  root.add(tailBulb);

  const tailHalo = new THREE.Sprite(tailHaloMat);
  tailHalo.scale.set(0.2, 0.2, 1);
  tailHalo.position.set(0, 0.14, -0.54);
  root.add(tailHalo);

  strobes.push({
    bulbMat: tailBulbMat,
    haloMat: tailHaloMat,
    baseColor: new THREE.Color(0xf8fafc),
    phaseOffset: 1.5,
  });

  return {
    root,
    rotors,
    strobes,
    batteryLedMat,
    gimbalPitchGroup,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

export function buildRovModel(isWingman = false): BuiltVehicle {
  const root = new THREE.Group();
  const rotors: RotorAssembly[] = [];
  const strobes: StrobeAssembly[] = [];
  const floodCones: THREE.MeshBasicMaterial[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  const glowTex = getGlowSpriteTexture();

  const yellowFoamMat = new THREE.MeshStandardMaterial({
    color: 0xeab308,
    roughness: 0.36,
    metalness: 0.18,
  });
  const obsidianFrameMat = new THREE.MeshStandardMaterial({
    color: 0x141820,
    roughness: 0.38,
    metalness: 0.72,
  });
  const titaniumMat = new THREE.MeshStandardMaterial({
    color: 0x2c3442,
    roughness: 0.26,
    metalness: 0.85,
  });
  const domeGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    roughness: 0.05,
    metalness: 0.05,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.72,
    emissive: 0x083344,
    emissiveIntensity: 0.35,
  });
  const ledWhiteMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe });

  disposables.push(
    yellowFoamMat,
    obsidianFrameMat,
    titaniumMat,
    domeGlassMat,
    ledWhiteMat
  );

  // 1. Open-Frame Industrial Chassis Rails & Skids
  const sideRailGeo = new THREE.BoxGeometry(0.05, 0.05, 0.94);
  const crossBarGeo = new THREE.BoxGeometry(0.74, 0.045, 0.05);
  const vertPostGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.38, 10);
  disposables.push(sideRailGeo, crossBarGeo, vertPostGeo);

  for (const sx of [-0.35, 0.35]) {
    for (const sy of [-0.2, 0.06]) {
      const rail = new THREE.Mesh(sideRailGeo, obsidianFrameMat);
      rail.position.set(sx, sy, 0);
      root.add(rail);
    }
    for (const sz of [-0.42, 0.42]) {
      const post = new THREE.Mesh(vertPostGeo, obsidianFrameMat);
      post.position.set(sx, -0.04, sz);
      root.add(post);
    }
  }
  for (const sy of [-0.2, 0.12]) {
    for (const sz of [-0.42, 0.42]) {
      const bar = new THREE.Mesh(crossBarGeo, obsidianFrameMat);
      bar.position.set(0, sy, sz);
      root.add(bar);
    }
  }

  // Central Anodized Obsidian Electronics Pressure Tube
  const tubeGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.76, 20);
  disposables.push(tubeGeo);
  const tube = new THREE.Mesh(tubeGeo, obsidianFrameMat);
  tube.rotation.x = Math.PI / 2;
  tube.position.set(0, -0.05, 0.02);
  root.add(tube);

  // 2. Twin Sculpted Yellow Syntactic Buoyancy Foam Blocks on Top
  const foamGeo = createExtrudedHull(
    [
      [-0.14, -0.44],
      [0.14, -0.44],
      [0.16, 0.4],
      [-0.16, 0.4],
    ],
    0.16,
    0.03
  );
  disposables.push(foamGeo);
  for (const sx of [-0.19, 0.19]) {
    const foam = new THREE.Mesh(foamGeo, yellowFoamMat);
    foam.position.set(sx, 0.17, 0);
    root.add(foam);
  }

  // 3. Forward Acrylic Optical Dome & Twin LED Floodlights with Volumetric Cones
  const domeGeo = new THREE.SphereGeometry(0.135, 20, 16, 0, Math.PI * 2, 0, Math.PI * 0.55);
  const floodHousingGeo = new THREE.CylinderGeometry(0.036, 0.04, 0.07, 14);
  const floodLensGeo = new THREE.CircleGeometry(0.034, 14);
  const floodConeGeo = new THREE.ConeGeometry(0.32, 1.15, 18, 1, true);
  disposables.push(domeGeo, floodHousingGeo, floodLensGeo, floodConeGeo);

  const dome = new THREE.Mesh(domeGeo, domeGlassMat);
  dome.rotation.x = Math.PI / 2;
  dome.position.set(0, -0.05, 0.4);
  root.add(dome);

  for (const sx of [-0.24, 0.24]) {
    const housing = new THREE.Mesh(floodHousingGeo, titaniumMat);
    housing.rotation.x = Math.PI / 2;
    housing.position.set(sx, 0.02, 0.44);
    root.add(housing);

    const lens = new THREE.Mesh(floodLensGeo, ledWhiteMat);
    lens.position.set(sx, 0.02, 0.476);
    root.add(lens);

    if (!isWingman) {
      const coneMat = new THREE.MeshBasicMaterial({
        color: 0x67e8f9,
        transparent: true,
        opacity: 0.12,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      disposables.push(coneMat);
      floodCones.push(coneMat);

      const fCone = new THREE.Mesh(floodConeGeo, coneMat);
      fCone.rotation.x = -Math.PI / 2;
      fCone.position.set(sx, 0.01, 1.05);
      root.add(fCone);
    }
  }

  // 4. Vectored Horizontal & Vertical Ducted Thrusters
  const thrusterDefs: Array<{
    id: string;
    pos: THREE.Vector3;
    rot: THREE.Euler;
  }> = [
    { id: 'T1', pos: new THREE.Vector3(-0.41, -0.07, 0.3), rot: new THREE.Euler(Math.PI / 2, 0, -0.45) },
    { id: 'T2', pos: new THREE.Vector3(0.41, -0.07, 0.3), rot: new THREE.Euler(Math.PI / 2, 0, 0.45) },
    { id: 'T3', pos: new THREE.Vector3(-0.41, -0.07, -0.3), rot: new THREE.Euler(Math.PI / 2, 0, 0.45) },
    { id: 'T4', pos: new THREE.Vector3(0.41, -0.07, -0.3), rot: new THREE.Euler(Math.PI / 2, 0, -0.45) },
    { id: 'T5', pos: new THREE.Vector3(0, 0.2, 0.24), rot: new THREE.Euler(0, 0, 0) },
    { id: 'T6', pos: new THREE.Vector3(0, 0.2, -0.24), rot: new THREE.Euler(0, 0, 0) },
  ];

  const shroudGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.11, 18, 1, true);
  const hubGeo = new THREE.CylinderGeometry(0.028, 0.028, 0.09, 12);
  const tBladeGeo = new THREE.BoxGeometry(0.15, 0.008, 0.032);
  const tRingGeo = new THREE.TorusGeometry(0.125, 0.006, 8, 24);
  const tBlurGeo = new THREE.CircleGeometry(0.1, 20);
  const tConeGeo = new THREE.ConeGeometry(0.09, 0.24, 14, 1, true);

  disposables.push(shroudGeo, hubGeo, tBladeGeo, tRingGeo, tBlurGeo, tConeGeo);

  thrusterDefs.forEach((td, idx) => {
    const tGroup = new THREE.Group();
    tGroup.position.copy(td.pos);
    tGroup.rotation.copy(td.rot);
    root.add(tGroup);

    const shroud = new THREE.Mesh(shroudGeo, obsidianFrameMat);
    shroud.material = new THREE.MeshStandardMaterial({
      color: 0x141820,
      roughness: 0.35,
      metalness: 0.7,
      side: THREE.DoubleSide,
    });
    disposables.push(shroud.material);
    tGroup.add(shroud);

    const hub = new THREE.Mesh(hubGeo, titaniumMat);
    tGroup.add(hub);

    const spinGroup = new THREE.Group();
    tGroup.add(spinGroup);
    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(tBladeGeo, yellowFoamMat);
      blade.rotation.y = (b * Math.PI) / 3;
      blade.rotation.x = 0.28;
      spinGroup.add(blade);
    }

    const blurMat = new THREE.MeshBasicMaterial({
      color: 0x5eead4,
      transparent: true,
      opacity: 0.15,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    disposables.push(blurMat);
    const blurDisc = new THREE.Mesh(tBlurGeo, blurMat);
    blurDisc.rotation.x = Math.PI / 2;
    tGroup.add(blurDisc);

    const thrustRingMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.35,
    });
    disposables.push(thrustRingMat);
    const thrustRing = new THREE.Mesh(tRingGeo, thrustRingMat);
    thrustRing.rotation.x = Math.PI / 2;
    tGroup.add(thrustRing);

    const thrustConeMat = new THREE.MeshBasicMaterial({
      color: 0x2dd4bf,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    disposables.push(thrustConeMat);
    const thrustCone = new THREE.Mesh(tConeGeo, thrustConeMat);
    thrustCone.position.y = -0.14;
    tGroup.add(thrustCone);

    rotors.push({
      idx,
      id: td.id,
      spinGroup,
      blurDisc,
      blurMat,
      thrustRing,
      thrustRingMat,
      thrustCone,
      thrustConeMat,
      worldAnchor: tGroup,
    });
  });

  // Top Beacon Strobe
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0x2dd4bf });
  const beaconHaloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0x2dd4bf,
    transparent: true,
    opacity: 0.85,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  disposables.push(beaconMat, beaconHaloMat);
  const beaconMesh = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 10), beaconMat);
  beaconMesh.geometry && disposables.push(beaconMesh.geometry);
  beaconMesh.position.set(0, 0.34, -0.32);
  root.add(beaconMesh);

  const beaconHalo = new THREE.Sprite(beaconHaloMat);
  beaconHalo.scale.set(0.22, 0.22, 1);
  beaconHalo.position.set(0, 0.34, -0.32);
  root.add(beaconHalo);

  strobes.push({
    bulbMat: beaconMat,
    haloMat: beaconHaloMat,
    baseColor: new THREE.Color(0x2dd4bf),
    phaseOffset: 0,
  });

  return {
    root,
    rotors,
    strobes,
    floodCones,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
