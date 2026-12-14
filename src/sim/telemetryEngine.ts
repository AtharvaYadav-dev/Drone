import { avionicsAudio } from '../audio/avionicsAudio';
import {
  ActuatorState,
  BlackboxFrame,
  ChartEventMarker,
  FailsafeLimits,
  FaultConfig,
  FaultKey,
  FlightMode,
  LogEvent,
  ManualControlInput,
  MitigationId,
  ObstacleState,
  ScenarioPreset,
  SwarmMode,
  TelemetryPoint,
  TelemetrySnapshot,
  TelemetryWarning,
  VehicleMode,
  WaypointNode,
  WingmanState,
} from '../types/telemetry';

export const DEFAULT_FAULTS: FaultConfig = {
  batterySag: { enabled: false, severity: 0 },
  navDropout: { enabled: false, severity: 0 },
  imuDrift: { enabled: false, severity: 0 },
  packetLoss: { enabled: false, severity: 0 },
};

const clamp = (v: number, min: number, max: number) =>
  Math.max(min, Math.min(max, v));

const lerp = (a: number, b: number, t: number) => a + (b - a) * clamp(t, 0, 1);

const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

export class TelemetryEngine {
  private vehicleMode: VehicleMode = 'UAV';
  private flightMode: FlightMode = 'AUTO';
  private prevFlightMode: FlightMode = 'AUTO';
  private manualHold = false;
  private manualOverride = false;
  private manualFailsafe = false;
  private manualInput: ManualControlInput = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
  };
  private swarmMode: SwarmMode = 'SOLO';
  private wingmen: WingmanState[] = [
    { id: 'ALPHA-2', x: -6, z: -26, yOffset: 0.14, roll: 0, pitch: -4, yaw: 42, spacingM: 12.0 },
    { id: 'ALPHA-3', x: 14, z: -26, yOffset: -0.1, roll: 0, pitch: -4, yaw: 42, spacingM: 12.0 },
  ];
  private rthActive = false;
  private stealthMode = false;
  private m2MotorLoss = false;
  private m2LossElapsed = 0;
  private diagnosticsActive = false;
  private diagElapsed = 0;
  private diagStep = 0;
  private autoDemoActive = false;
  private autoDemoElapsed = 0;
  private autoDemoStep = 0;
  private autoDemoStageText = '';
  private autoDemoCamHint: 'CHASE' | 'ORBIT' | 'TOP-DOWN' | null = null;
  private activeMitigations = new Set<MitigationId>();
  private scenario: ScenarioPreset = 'NOMINAL_PATROL';
  private faults: FaultConfig = structuredClone(DEFAULT_FAULTS);
  private highDisturbance = false;

  // Choreographed Cascade Fault Demo state
  private cascadeActive = false;
  private cascadeElapsed = 0;
  private cascadeStage = 0;
  private cascadeStageLabel = '';

  private missionElapsedSec = 0;
  private lastChartSampleSec = -1;
  private chartHistory: TelemetryPoint[] = [];
  private chartMarkers: ChartEventMarker[] = [];
  private blackboxFrames: BlackboxFrame[] = [];
  private readonly maxHistoryPoints = 240;
  private readonly maxBlackboxFrames = 300; // 30s at 10Hz

  // Mission Navigation, Waypoints & Dynamic Obstacle
  private waypoints: WaypointNode[] = [
    { id: 'HOME', label: 'HOME/RTH', x: 0, z: -26 },
    { id: 'WP-01', label: 'WP-01', x: 32, z: -4 },
    { id: 'WP-02', label: 'WP-02', x: 16, z: 32 },
    { id: 'WP-03', label: 'WP-03', x: -30, z: 16 },
  ];
  private activeWaypointIdx = 1;
  private readonly geofenceRadiusM = 58;
  private posX = 4;
  private posZ = -18;
  private obstacle: ObstacleState = {
    active: false,
    detected: false,
    rerouting: false,
    x: 0,
    z: 0,
    radiusM: 8.5,
    distanceM: 99,
    avoidanceArc: [],
  };
  private obstacleElapsed = 0;

  // Live Operator Failsafe Limits
  private limits: FailsafeLimits = {
    critVoltRth: 20.6,
    maxDisturbanceMs: 18.0,
    ekfGateDeg: 11.0,
  };

  // Continuous physical state
  private roll = 0;
  private pitch = -4.2;
  private yaw = 42;
  private rollRate = 0;
  private pitchRate = 0;
  private yawRate = 0;

  private verticalPos = 42.0;
  private verticalVel = 0;
  private targetVerticalPos = 42.0;
  private groundSpeed = 8.4;

  private disturbanceSpeed = 3.2;
  private disturbanceHeading = 245;

  private voltage = 24.6;
  private sagVolts = 0.25;
  private current = 16.4;
  private soc = 88.4;
  private thrustCapPct = 100;

  private navConfidence = 98.5;
  private posUncertaintyM = 0.35;
  private latencyMs = 18;
  private packetLossPct = 0.1;
  private imuInnovation = 0.35;
  private tetherTensionN = 42;

  private actuatorOutputs: number[] = [54, 55, 52, 53, 0, 0];
  private actuatorTemps: number[] = [41, 42, 40, 41, 28, 28];

  private activeWarningIds = new Set<string>();
  private eventCounter = 0;
  private logs: LogEvent[] = [];

  constructor() {
    this.seedInitialHistory();
    this.pushLog('INFO', 'SYS', 'AEGIS-NAV console online // UAV HEX-X4 armed');
    this.pushLog('INFO', 'NAV', 'GNSS RTK-FIX locked (18 SATS, ±0.35m CEP)');
    this.pushLog('INFO', 'FSM', 'Flight mode AUTO // NOMINAL PATROL active');
  }

  private seedInitialHistory() {
    const step = 0.1;
    for (let i = 120; i >= 1; i--) {
      const t = -i * step;
      const wave = Math.sin(t * 0.6) * 0.4;
      this.chartHistory.push({
        t: 0,
        voltage: 24.65 - 0.04 * Math.sin(t * 1.1),
        sagVolts: 0.25 + 0.03 * Math.cos(t * 0.9),
        verticalPos: 42.0 + wave,
        verticalTarget: 42.0,
        confidence: 98.4 + Math.sin(t * 0.8) * 0.6,
        latencyMs: 18 + Math.cos(t * 1.4) * 2.5,
      });
    }
    this.chartHistory.forEach((pt, idx) => {
      pt.t = (idx - this.chartHistory.length) * step;
    });
  }

  private pushLog(
    severity: LogEvent['severity'],
    source: string,
    message: string
  ) {
    this.eventCounter += 1;
    const entry: LogEvent = {
      id: `evt-${this.eventCounter}`,
      timestampMs: Date.now(),
      missionElapsedSec: this.missionElapsedSec,
      severity,
      source,
      message,
    };
    this.logs = [entry, ...this.logs].slice(0, 120);
  }

  public getLogs(): LogEvent[] {
    return this.logs;
  }

  public clearLogs() {
    this.logs = [];
    this.pushLog('INFO', 'SYS', 'Operator cleared telemetry event buffer');
  }

  public getChartHistory(): TelemetryPoint[] {
    return this.chartHistory;
  }

  public getChartMarkers(): ChartEventMarker[] {
    return this.chartMarkers;
  }

  public getBlackboxFrames(): BlackboxFrame[] {
    return this.blackboxFrames;
  }

  public getLimits(): FailsafeLimits {
    return this.limits;
  }

  public setLimits(patch: Partial<FailsafeLimits>) {
    this.stopAutoDemo(false);
    this.limits = { ...this.limits, ...patch };
    this.pushLog(
      'INFO',
      'LIM',
      `Thresholds updated: V_CRIT=${this.limits.critVoltRth.toFixed(1)}V, DIST_MAX=${this.limits.maxDisturbanceMs.toFixed(1)}m/s, EKF_GATE=${this.limits.ekfGateDeg.toFixed(1)}°`
    );
    this.evaluateFailsafeTransitions();
  }

  public startAutoDemo() {
    this.cascadeActive = false;
    this.cascadeStage = 0;
    this.cascadeStageLabel = '';
    this.faults = structuredClone(DEFAULT_FAULTS);
    this.activeMitigations.clear();
    this.clearObstacle(false);
    this.m2MotorLoss = false;
    this.stealthMode = false;
    this.highDisturbance = false;
    this.manualFailsafe = false;
    this.manualHold = false;
    this.manualOverride = false;
    this.rthActive = false;
    this.flightMode = 'AUTO';
    this.targetVerticalPos = this.vehicleMode === 'UAV' ? 42.0 : 85.0;

    this.autoDemoActive = true;
    this.autoDemoElapsed = 0;
    this.autoDemoStep = 1;
    this.autoDemoCamHint = 'ORBIT';
    this.autoDemoStageText = '01/04 // ORBIT + SWARM x3 FORMATION';
    this.setSwarmMode('SWARM_X3');
    this.pushChartMarker('DEMO', 'info');
    this.pushLog(
      'INFO',
      'DEMO',
      'AUTO DEMO STARTED (20s showcase) // Orbiting with SWARM x3 formation'
    );
  }

  public stopAutoDemo(logStop = true) {
    if (!this.autoDemoActive) return;
    this.autoDemoActive = false;
    this.autoDemoStep = 0;
    this.autoDemoStageText = '';
    this.autoDemoCamHint = null;
    if (logStop) {
      this.pushLog('INFO', 'DEMO', 'AUTO DEMO STOPPED // Manual operator control restored');
    }
  }

  public executeAiCommand(rawCmd: string) {
    const cmd = rawCmd.trim().toUpperCase();
    if (!cmd) return;
    this.stopAutoDemo(false);

    if (cmd.includes('SWARM') || cmd.includes('PERIMETER')) {
      this.setSwarmMode('SWARM_X3');
      this.waypoints = [
        { id: 'HOME', label: 'HOME/RTH', x: 0, z: -36 },
        { id: 'WP-01', label: 'WP-01', x: 42, z: -6 },
        { id: 'WP-02', label: 'WP-02', x: 22, z: 42 },
        { id: 'WP-03', label: 'WP-03', x: -38, z: 22 },
      ];
      this.pushChartMarker('SWARM', 'info');
      this.pushLog(
        'INFO',
        'AI',
        'SWARM PERIMETER ENGAGED // V-Formation active, patrol radius widened +25%'
      );
      return;
    }

    if (cmd.includes('M2') || cmd.includes('MOTOR')) {
      this.m2MotorLoss = !this.m2MotorLoss;
      this.m2LossElapsed = 0;
      if (this.m2MotorLoss) {
        this.pushChartMarker('M2 LOSS', 'crit');
        avionicsAudio.playMasterCaution();
        this.pushLog(
          'CRIT',
          'AI',
          `M2 ${this.vehicleMode === 'UAV' ? 'MOTOR' : 'THRUSTER'} LOSS INJECTED // Asymmetric mix compensating`
        );
      } else {
        this.pushLog('INFO', 'AI', 'M2 actuator restored // Symmetric mix nominal');
      }
      return;
    }

    if (cmd.includes('STEALTH') || cmd.includes('15M')) {
      this.stealthMode = !this.stealthMode;
      if (this.stealthMode) {
        this.targetVerticalPos = 15.0;
        this.pushChartMarker('STEALTH', 'info');
        this.pushLog(
          'INFO',
          'AI',
          'STEALTH 15M ENGAGED // Target 15.0m, navigation strobes dimmed, terrain-follow'
        );
      } else {
        this.targetVerticalPos = this.vehicleMode === 'UAV' ? 42.0 : 85.0;
        this.pushLog('INFO', 'AI', 'STEALTH mode disengaged // Normal flight profile');
      }
      return;
    }

    if (cmd.includes('DIAG')) {
      this.diagnosticsActive = true;
      this.diagElapsed = 0;
      this.diagStep = 0;
      this.pushChartMarker('DIAG', 'info');
      this.pushLog('INFO', 'DIAG', 'INITIATING FULL 3S AVIONICS & ESC DIAGNOSTIC SWEEP...');
      return;
    }

    if (cmd.includes('RTH') || cmd.includes('HOME')) {
      this.engageRth();
      return;
    }
    if (cmd.includes('OBSTACLE') || cmd.includes('HAZARD')) {
      this.spawnObstacle();
      return;
    }
    if (cmd.includes('RESET') || cmd.includes('NOMINAL') || cmd.includes('CLEAR')) {
      this.applyScenario('NOMINAL_PATROL');
      return;
    }
    if (cmd.includes('MANUAL')) {
      this.setFlightMode('MANUAL');
      return;
    }
    if (cmd.includes('HOLD')) {
      this.setFlightMode('HOLD');
      return;
    }
    if (cmd.includes('AUTO')) {
      this.setFlightMode('AUTO');
      return;
    }

    this.pushLog('INFO', 'AI', `Co-Pilot parsed command: "${rawCmd.trim()}" // Executing`);
  }

  public setSwarmMode(mode: SwarmMode) {
    if (mode === this.swarmMode) return;
    this.swarmMode = mode;
    if (mode === 'SWARM_X3') {
      const yawRad = (this.yaw * Math.PI) / 180;
      const fx = Math.sin(yawRad);
      const fz = Math.cos(yawRad);
      const rx = fz;
      const rz = -fx;
      this.wingmen = [
        {
          id: 'ALPHA-2',
          x: this.posX - fx * 10 - rx * 11,
          z: this.posZ - fz * 10 - rz * 11,
          yOffset: 0.16,
          roll: this.roll,
          pitch: this.pitch,
          yaw: this.yaw,
          spacingM: 14.8,
        },
        {
          id: 'ALPHA-3',
          x: this.posX - fx * 10 + rx * 11,
          z: this.posZ - fz * 10 + rz * 11,
          yOffset: -0.1,
          roll: this.roll,
          pitch: this.pitch,
          yaw: this.yaw,
          spacingM: 14.8,
        },
      ];
      this.pushLog(
        'INFO',
        'SWM',
        'SWARM x3 ENGAGED // ALPHA-2 & ALPHA-3 synced in V-formation mesh'
      );
    } else {
      this.pushLog('INFO', 'SWM', 'SWARM DISBANDED // SOLO vehicle operation');
    }
  }

  public setManualInput(patch: Partial<ManualControlInput>) {
    this.manualInput = { ...this.manualInput, ...patch };
  }

  public addWaypoint(x: number, z: number) {
    const r = Math.hypot(x, z);
    const maxR = this.geofenceRadiusM - 4;
    const wx = r > maxR ? (x / r) * maxR : x;
    const wz = r > maxR ? (z / r) * maxR : z;
    const num = this.waypoints.length;
    const id = `WP-${String(num).padStart(2, '0')}`;
    this.waypoints = [
      ...this.waypoints,
      { id, label: id, x: Number(wx.toFixed(1)), z: Number(wz.toFixed(1)) },
    ];
    this.rthActive = false;
    this.activeWaypointIdx = this.waypoints.length - 1;
    this.pushChartMarker(id, 'info');
    this.pushLog(
      'INFO',
      'NAV',
      `WAYPOINT ${id} LOCKED (${wx >= 0 ? '+' : ''}${wx.toFixed(0)}m, ${wz >= 0 ? '+' : ''}${wz.toFixed(0)}m) // ROUTING`
    );
  }

  public engageRth() {
    this.rthActive = true;
    this.activeWaypointIdx = 0;
    this.manualOverride = false;
    this.manualHold = false;
    if (this.flightMode === 'MANUAL' || this.flightMode === 'HOLD') {
      this.prevFlightMode = this.flightMode;
      this.flightMode = 'AUTO';
    }
    this.pushChartMarker('RTH', 'warn');
    avionicsAudio.playCaution();
    this.pushLog('WARN', 'NAV', 'RTH ENGAGED // RETURNING DIRECT TO HOME/RTH');
  }

  public applyMitigation(id: MitigationId) {
    if (this.activeMitigations.has(id)) {
      this.activeMitigations.delete(id);
      this.pushLog('INFO', 'MIT', `Mitigation ${id} disengaged`);
      return;
    }
    this.activeMitigations.add(id);
    if (id === 'CAP_CRUISE') {
      this.pushChartMarker('MIT:CAP', 'info');
      this.pushLog(
        'INFO',
        'MIT',
        'CAP CRUISE 60% ENGAGED // Limiting propulsion load & recovering bus voltage'
      );
    } else if (id === 'OPTICAL_FLOW') {
      this.pushChartMarker('MIT:FLOW', 'info');
      this.pushLog(
        'INFO',
        'MIT',
        'OPTICAL FLOW + VIO BACKUP ENABLED // Stabilizing CEP drift & EKF residual'
      );
    } else if (id === 'ENGAGE_RTH') {
      this.engageRth();
      this.pushLog(
        'INFO',
        'MIT',
        'AUTO-RTH + LOW-BW TELEMETRY ENGAGED // Reducing link frame overhead'
      );
    }
    avionicsAudio.playCaution();
    this.evaluateFailsafeTransitions();
  }

  public spawnObstacle() {
    if (this.obstacle.active) {
      this.clearObstacle(false);
      return;
    }
    const wp = this.waypoints[this.activeWaypointIdx];
    const dx = wp.x - this.posX;
    const dz = wp.z - this.posZ;
    const dist = Math.hypot(dx, dz) || 1;
    const placeDist = Math.min(20, Math.max(12, dist * 0.52));
    const ox = this.posX + (dx / dist) * placeDist;
    const oz = this.posZ + (dz / dist) * placeDist;

    // Precompute lateral avoidance arc around hazard
    const perpX = -(dz / dist);
    const perpZ = dx / dist;
    const arcPts: Array<{ x: number; z: number }> = [];
    for (let i = 0; i <= 10; i++) {
      const s = i / 10;
      const along = (s - 0.1) * (placeDist + 14);
      const lateral = Math.sin(s * Math.PI) * 14.5;
      arcPts.push({
        x: this.posX + (dx / dist) * along + perpX * lateral,
        z: this.posZ + (dz / dist) * along + perpZ * lateral,
      });
    }

    this.obstacle = {
      active: true,
      detected: false,
      rerouting: false,
      x: ox,
      z: oz,
      radiusM: 8.5,
      distanceM: placeDist,
      avoidanceArc: arcPts,
    };
    this.obstacleElapsed = 0;
    this.pushLog('INFO', 'SIM', 'Dynamic hazard injected along active flight corridor');
  }

  public clearObstacle(logClear = true) {
    if (!this.obstacle.active) return;
    this.obstacle = {
      active: false,
      detected: false,
      rerouting: false,
      x: 0,
      z: 0,
      radiusM: 8.5,
      distanceM: 99,
      avoidanceArc: [],
    };
    if (logClear) {
      this.pushLog('INFO', 'NAV', 'HAZARD CLEARED // RESUMING NOMINAL CORRIDOR');
    }
  }

  public exportBlackboxJson(): string {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        platform: this.vehicleMode,
        flightMode: this.flightMode,
        limits: this.limits,
        events: this.logs,
        frames: this.blackboxFrames.map((f) => ({
          t: Number(f.t.toFixed(2)),
          mode: f.snapshot.flightMode,
          roll: Number(f.snapshot.attitude.roll.toFixed(2)),
          pitch: Number(f.snapshot.attitude.pitch.toFixed(2)),
          yaw: Number(f.snapshot.attitude.yaw.toFixed(2)),
          verticalPos: Number(f.snapshot.verticalPos.toFixed(2)),
          voltage: Number(f.snapshot.power.voltage.toFixed(2)),
          confidence: Number(f.snapshot.nav.confidence.toFixed(1)),
          latencyMs: Number(f.snapshot.link.latencyMs.toFixed(1)),
          posX: Number(f.snapshot.position.x.toFixed(2)),
          posZ: Number(f.snapshot.position.z.toFixed(2)),
        })),
      },
      null,
      2
    );
  }

  private pushChartMarker(label: string, severity: ChartEventMarker['severity']) {
    const last = this.chartMarkers[this.chartMarkers.length - 1];
    if (last && Math.abs(last.t - this.missionElapsedSec) < 0.25 && last.label === label) {
      return;
    }
    this.chartMarkers.push({
      t: this.missionElapsedSec,
      label,
      severity,
    });
    if (this.chartMarkers.length > 24) {
      this.chartMarkers.shift();
    }
  }

  public getFaults(): FaultConfig {
    return this.faults;
  }

  public setVehicleMode(mode: VehicleMode) {
    if (mode === this.vehicleMode) return;
    const prev = this.vehicleMode;
    this.vehicleMode = mode;

    if (mode === 'ROV') {
      this.verticalPos = 84.5;
      this.targetVerticalPos = this.flightMode === 'SAFE_FAILSAFE' ? 0.0 : 85.0;
      this.verticalVel = 0;
      this.disturbanceSpeed = this.highDisturbance ? 2.4 : 0.45;
      this.limits = { ...this.limits, maxDisturbanceMs: 3.2 };
      this.actuatorOutputs = [44, 45, 22, 21, 38, 39];
      this.actuatorTemps = [24, 24, 21, 21, 23, 23];
      this.pushLog(
        'INFO',
        'VEH',
        `Switched platform: ${prev} -> UNDERWATER ROV (DVL + Hydrostatic Depth)`
      );
    } else {
      this.verticalPos = 42.0;
      this.targetVerticalPos = this.flightMode === 'SAFE_FAILSAFE' ? 0.5 : 42.0;
      this.verticalVel = 0;
      this.disturbanceSpeed = this.highDisturbance ? 13.8 : 3.4;
      this.limits = { ...this.limits, maxDisturbanceMs: 18.0 };
      this.actuatorOutputs = [54, 55, 52, 53, 0, 0];
      this.actuatorTemps = [41, 42, 40, 41, 28, 28];
      this.pushLog(
        'INFO',
        'VEH',
        `Switched platform: ${prev} -> UAV DRONE (GNSS RTK + Baro AGL)`
      );
    }

    const basePos = this.verticalPos;
    this.chartHistory = this.chartHistory.map((pt, idx) => ({
      ...pt,
      verticalPos: basePos + Math.sin(idx * 0.12) * 0.35,
      verticalTarget: basePos,
    }));
  }

  public setFlightMode(mode: FlightMode) {
    if (mode === this.flightMode) return;

    const critReason = this.evaluateCriticalFailsafeReason();
    if (mode !== 'SAFE_FAILSAFE' && critReason) {
      this.pushLog(
        'WARN',
        'FSM',
        `Mode change to ${mode} blocked — active failsafe (${critReason})`
      );
      return;
    }

    const prev = this.flightMode;
    this.prevFlightMode = prev;
    this.flightMode = mode;

    if (mode === 'SAFE_FAILSAFE') {
      this.manualFailsafe = true;
      this.manualHold = false;
      this.manualOverride = false;
      this.pushChartMarker('FAILSAFE', 'crit');
      this.pushLog(
        'CRIT',
        'FSM',
        `State transition: ${prev} -> SAFE_FAILSAFE (Operator commanded)`
      );
    } else {
      this.manualFailsafe = false;
      this.manualHold = mode === 'HOLD';
      this.manualOverride = mode === 'MANUAL';
      if (this.scenario === 'SENSOR_FAILSAFE' || this.scenario === 'CASCADE_DEMO') {
        this.scenario = 'CUSTOM';
      }
      this.cascadeActive = false;
      this.cascadeStageLabel = '';
      if (mode !== 'MANUAL') {
        this.targetVerticalPos = this.vehicleMode === 'UAV' ? 42.0 : 85.0;
      }
      this.pushChartMarker(mode, 'info');
      this.pushLog('INFO', 'FSM', `State transition: ${prev} -> ${mode}`);
    }
  }

  public triggerCascadeFault() {
    this.scenario = 'CASCADE_DEMO';
    this.manualFailsafe = false;
    this.manualHold = false;
    this.highDisturbance = true;
    this.faults = structuredClone(DEFAULT_FAULTS);
    this.prevFlightMode = this.flightMode;
    this.flightMode = 'AUTO';

    this.cascadeActive = true;
    this.cascadeElapsed = 0;
    this.cascadeStage = 1;
    this.cascadeStageLabel = 'STAGE 1/4 // LINK + NAV DEGRADATION';

    // Stage 1 immediate impact
    this.faults.packetLoss = { enabled: true, severity: 42 };
    this.faults.navDropout = { enabled: true, severity: 48 };
    this.pushChartMarker('CASCADE', 'warn');
    this.pushLog(
      'WARN',
      'DEMO',
      'Cascade Fault initiated: Stage 1/4 — Link packet loss & Nav degradation'
    );
    this.evaluateFailsafeTransitions();
  }

  public applyScenario(preset: Exclude<ScenarioPreset, 'CUSTOM'>) {
    if (preset === 'CASCADE_DEMO') {
      this.triggerCascadeFault();
      return;
    }

    this.cascadeActive = false;
    this.cascadeStage = 0;
    this.cascadeStageLabel = '';
    this.scenario = preset;
    this.manualFailsafe = false;
    this.manualHold = false;
    this.manualOverride = false;

    if (preset === 'NOMINAL_PATROL') {
      this.faults = structuredClone(DEFAULT_FAULTS);
      this.highDisturbance = false;
      this.rthActive = false;
      this.stealthMode = false;
      this.m2MotorLoss = false;
      this.diagnosticsActive = false;
      this.activeMitigations.clear();
      this.waypoints = [
        { id: 'HOME', label: 'HOME/RTH', x: 0, z: -26 },
        { id: 'WP-01', label: 'WP-01', x: 32, z: -4 },
        { id: 'WP-02', label: 'WP-02', x: 16, z: 32 },
        { id: 'WP-03', label: 'WP-03', x: -30, z: 16 },
      ];
      this.activeWaypointIdx = 1;
      this.soc = Math.max(this.soc, 86.0);
      this.targetVerticalPos = this.vehicleMode === 'UAV' ? 42.0 : 85.0;
      const prev = this.flightMode;
      this.prevFlightMode = prev;
      this.flightMode = 'AUTO';
      this.pushChartMarker('NOMINAL', 'info');
      this.pushLog(
        'INFO',
        'SCN',
        `Reset Nominal: ${prev} -> AUTO (faults cleared, full thrust restored)`
      );
    } else if (preset === 'HIGH_DISTURBANCE') {
      this.faults = structuredClone(DEFAULT_FAULTS);
      this.highDisturbance = true;
      this.targetVerticalPos = this.vehicleMode === 'UAV' ? 45.0 : 90.0;
      const prev = this.flightMode;
      this.prevFlightMode = prev;
      this.flightMode = 'AUTO';
      const label =
        this.vehicleMode === 'UAV' ? 'HIGH WIND GUSTS' : 'HIGH SUBSEA CURRENT';
      this.pushChartMarker(this.vehicleMode === 'UAV' ? 'GUST' : 'CURRENT', 'warn');
      this.pushLog(
        'WARN',
        'SCN',
        `Scenario: ${label} (environmental disturbance elevated, ${prev} -> AUTO)`
      );
    } else if (preset === 'SENSOR_FAILSAFE') {
      this.highDisturbance = false;
      this.faults = {
        batterySag: { enabled: true, severity: 35 },
        navDropout: { enabled: true, severity: 88 },
        imuDrift: { enabled: true, severity: 70 },
        packetLoss: { enabled: true, severity: 55 },
      };
      this.pushLog(
        'CRIT',
        'SCN',
        'Scenario: SENSOR FAULT FAILSAFE (Nav dropout + IMU drift + Link loss)'
      );
      this.evaluateFailsafeTransitions();
    }
  }

  public updateFault(
    key: FaultKey,
    patch: Partial<{ enabled: boolean; severity: number }>
  ) {
    this.cascadeActive = false;
    this.cascadeStageLabel = '';

    const prev = this.faults[key];
    const nextEnabled =
      patch.enabled !== undefined
        ? patch.enabled
        : patch.severity !== undefined && patch.severity > 0
          ? true
          : prev.enabled;
    const nextSeverity =
      patch.severity !== undefined
        ? clamp(patch.severity, 0, 100)
        : nextEnabled && prev.severity === 0
          ? 58
          : prev.severity;

    this.faults = {
      ...this.faults,
      [key]: {
        enabled: nextEnabled,
        severity: nextSeverity,
      },
    };
    this.scenario = 'CUSTOM';

    const faultNames: Record<FaultKey, string> = {
      batterySag: 'Battery Sag',
      navDropout: this.vehicleMode === 'UAV' ? 'GNSS/GPS Dropout' : 'DVL Lock Dropout',
      imuDrift: 'IMU Gyro Drift',
      packetLoss: 'Telemetry Packet Loss',
    };

    if (patch.enabled !== undefined && patch.enabled !== prev.enabled) {
      if (nextEnabled) {
        const markerTags: Record<FaultKey, string> = {
          batterySag: 'SAG',
          navDropout: 'LOCK LOSS',
          imuDrift: 'IMU DRIFT',
          packetLoss: 'PKT LOSS',
        };
        this.pushChartMarker(markerTags[key], 'warn');
      }
      this.pushLog(
        nextEnabled ? 'WARN' : 'INFO',
        'INJ',
        `${faultNames[key]} ${
          nextEnabled ? `ENGAGED (${Math.round(nextSeverity)}%)` : 'CLEARED'
        }`
      );
    }

    this.evaluateFailsafeTransitions();
  }

  private effectiveFault(key: FaultKey): number {
    const f = this.faults[key];
    return f.enabled ? f.severity / 100 : 0;
  }

  private evaluateCriticalFailsafeReason(): string | null {
    const bat =
      this.effectiveFault('batterySag') *
      (this.activeMitigations.has('CAP_CRUISE') ? 0.55 : 1.0);
    const nav =
      this.effectiveFault('navDropout') *
      (this.activeMitigations.has('OPTICAL_FLOW') ? 0.42 : 1.0);
    const imu =
      this.effectiveFault('imuDrift') *
      (this.activeMitigations.has('OPTICAL_FLOW') ? 0.45 : 1.0);
    const pkt =
      this.effectiveFault('packetLoss') *
      (this.activeMitigations.has('ENGAGE_RTH') ? 0.52 : 1.0);

    if (bat >= 0.72 || this.voltage < this.limits.critVoltRth) {
      return `CRITICAL VOLTAGE (< ${this.limits.critVoltRth.toFixed(1)}V)`;
    }
    if (nav >= 0.8) {
      return this.vehicleMode === 'UAV' ? 'GNSS NAV LOSS' : 'DVL BOTTOM-LOCK LOSS';
    }
    if (imu >= 0.78 || this.imuInnovation > this.limits.ekfGateDeg) {
      return `IMU EKF GATE (> ${this.limits.ekfGateDeg.toFixed(1)}°)`;
    }
    if (this.disturbanceSpeed > this.limits.maxDisturbanceMs) {
      return `ENV OVERRIDE (> ${this.limits.maxDisturbanceMs.toFixed(1)} m/s)`;
    }
    if (pkt >= 0.74) return 'TELEMETRY LINK LOSS';
    if (nav * 0.45 + imu * 0.35 + pkt * 0.35 >= 0.78) {
      return 'MULTI-SENSOR CONFIDENCE COLLAPSE';
    }
    return null;
  }

  private evaluateDegradedHoldReason(): string | null {
    const bat = this.effectiveFault('batterySag');
    const nav = this.effectiveFault('navDropout');
    const imu = this.effectiveFault('imuDrift');
    const pkt = this.effectiveFault('packetLoss');

    if (nav >= 0.38) return this.vehicleMode === 'UAV' ? 'GNSS DEGRADED' : 'DVL DEGRADED';
    if (pkt >= 0.36) return 'LINK LATENCY HIGH';
    if (imu >= 0.38) return 'IMU DRIFT CAUTION';
    if (bat >= 0.42) return 'POWER SAG THRUST LIMIT';
    return null;
  }

  private evaluateFailsafeTransitions() {
    const critReason = this.evaluateCriticalFailsafeReason();
    const holdReason = this.evaluateDegradedHoldReason();

    if (critReason) {
      if (this.flightMode !== 'SAFE_FAILSAFE') {
        const prev = this.flightMode;
        this.prevFlightMode = prev;
        this.flightMode = 'SAFE_FAILSAFE';
        this.pushChartMarker('FAILSAFE', 'crit');
        avionicsAudio.playMasterCaution();
        const action =
          this.vehicleMode === 'UAV' ? 'auto-land descent' : 'emergency surface';
        this.pushLog(
          'CRIT',
          'FSM',
          `FSM TRANSITION: ${prev} -> SAFE_FAILSAFE [${critReason}] // ${action}`
        );
      }
      return;
    }

    if (this.manualFailsafe) return;

    if (holdReason) {
      if (this.flightMode !== 'HOLD') {
        const prev = this.flightMode;
        this.prevFlightMode = prev;
        this.flightMode = 'HOLD';
        this.pushChartMarker('HOLD', 'warn');
        avionicsAudio.playCaution();
        this.pushLog(
          'WARN',
          'FSM',
          `FSM TRANSITION: ${prev} -> HOLD [${holdReason}]`
        );
      }
      return;
    }

    // Recovery back to AUTO when all faults drop below caution/critical
    if (this.flightMode !== 'AUTO' && !this.manualHold && !this.manualOverride) {
      const prev = this.flightMode;
      this.prevFlightMode = prev;
      this.flightMode = 'AUTO';
      this.targetVerticalPos = this.vehicleMode === 'UAV' ? 42.0 : 85.0;
      this.pushChartMarker('AUTO', 'info');
      this.pushLog(
        'INFO',
        'FSM',
        `FSM RECOVERY: ${prev} -> AUTO (nominal thresholds restored)`
      );
    }
  }

  private stepCascadeDemo(dt: number) {
    if (!this.cascadeActive) return;
    this.cascadeElapsed += dt;

    if (this.cascadeElapsed >= 1.3 && this.cascadeStage === 1) {
      this.cascadeStage = 2;
      this.cascadeStageLabel = 'STAGE 2/4 // AUTO -> HOLD (NAV DRIFT)';
      this.faults = {
        ...this.faults,
        navDropout: { enabled: true, severity: 62 },
        packetLoss: { enabled: true, severity: 54 },
      };
      this.pushLog(
        'WARN',
        'DEMO',
        'Cascade Stage 2/4 — Nav uncertainty expanding, forcing HOLD'
      );
    } else if (this.cascadeElapsed >= 2.7 && this.cascadeStage === 2) {
      this.cascadeStage = 3;
      this.cascadeStageLabel = 'STAGE 3/4 // BATTERY SAG + IMU DRIFT';
      this.faults = {
        ...this.faults,
        batterySag: { enabled: true, severity: 66 },
        imuDrift: { enabled: true, severity: 64 },
      };
      this.pushLog(
        'WARN',
        'DEMO',
        'Cascade Stage 3/4 — Battery sag clamping thrust + IMU gyro drift'
      );
    } else if (this.cascadeElapsed >= 4.0 && this.cascadeStage === 3) {
      this.cascadeStage = 4;
      this.cascadeStageLabel = 'STAGE 4/4 // SAFE_FAILSAFE ENGAGED';
      this.faults = {
        batterySag: { enabled: true, severity: 82 },
        navDropout: { enabled: true, severity: 88 },
        imuDrift: { enabled: true, severity: 76 },
        packetLoss: { enabled: true, severity: 78 },
      };
      this.pushLog(
        'CRIT',
        'DEMO',
        'Cascade Stage 4/4 — Critical multi-fault threshold breached'
      );
    }
  }

  private stepAutoDemo(dt: number) {
    if (!this.autoDemoActive) return;
    this.autoDemoElapsed += dt;
    const e = this.autoDemoElapsed;

    if (e >= 4.0 && this.autoDemoStep === 1) {
      this.autoDemoStep = 2;
      this.autoDemoStageText = '02/04 // DYNAMIC OBSTACLE AVOIDANCE';
      this.spawnObstacle();
    } else if (e >= 9.0 && this.autoDemoStep === 2) {
      this.autoDemoStep = 3;
      this.autoDemoCamHint = 'CHASE';
      this.autoDemoStageText = '03/04 // FAULT INJECTION -> FAILSAFE';
      this.faults = {
        ...this.faults,
        batterySag: { enabled: true, severity: 78 },
        navDropout: { enabled: true, severity: 84 },
      };
      this.pushChartMarker('DEMO FAULT', 'crit');
      this.pushLog(
        'CRIT',
        'DEMO',
        'Auto Demo Stage 3/4 — Battery Sag + Nav Dropout -> SAFE_FAILSAFE'
      );
      this.evaluateFailsafeTransitions();
    } else if (e >= 14.0 && this.autoDemoStep === 3) {
      this.autoDemoStep = 4;
      this.autoDemoStageText = '04/04 // AI RECOVERY + RTH STABILIZE';
      this.activeMitigations.add('CAP_CRUISE');
      this.activeMitigations.add('OPTICAL_FLOW');
      this.engageRth();
      this.pushLog(
        'INFO',
        'DEMO',
        'Auto Demo Stage 4/4 — AI Recovery engaged (CAP CRUISE + OPTICAL FLOW + RTH)'
      );
      this.evaluateFailsafeTransitions();
    } else if (e >= 20.0 && this.autoDemoStep === 4) {
      this.autoDemoActive = false;
      this.autoDemoStep = 0;
      this.autoDemoStageText = '';
      this.autoDemoCamHint = null;
      this.applyScenario('NOMINAL_PATROL');
      this.setSwarmMode('SOLO');
      this.pushLog('INFO', 'DEMO', 'AUTO DEMO COMPLETE // Returned to NOMINAL PATROL');
    }
  }

  private stepDiagnostics(dt: number) {
    if (!this.diagnosticsActive) return;
    this.diagElapsed += dt;
    const d = this.diagElapsed;

    if (d >= 0.6 && this.diagStep === 0) {
      this.diagStep = 1;
      this.pushLog(
        'INFO',
        'DIAG',
        `[1/4] EKF-60HZ IMU: PASS (Residual ${this.imuInnovation.toFixed(2)}° < Gate ${this.limits.ekfGateDeg.toFixed(1)}°)`
      );
    } else if (d >= 1.3 && this.diagStep === 1) {
      this.diagStep = 2;
      const navStatus =
        this.navConfidence >= 75
          ? 'LOCKED'
          : this.navConfidence >= 38
            ? 'DEGRADED'
            : 'LOST';
      this.pushLog(
        'INFO',
        'DIAG',
        `[2/4] ${this.vehicleMode === 'UAV' ? 'GNSS RTK' : 'DVL ACOUSTIC'}: ${navStatus} (${this.navConfidence.toFixed(1)}% conf, ±${this.posUncertaintyM.toFixed(1)}m)`
      );
    } else if (d >= 2.1 && this.diagStep === 2) {
      this.diagStep = 3;
      this.pushLog(
        'INFO',
        'DIAG',
        `[3/4] ACTUATORS & BUS: ${this.voltage.toFixed(2)}V, Cap ${Math.round(this.thrustCapPct)}%, M2 ${this.m2MotorLoss ? 'OFFLINE' : 'NOMINAL'}`
      );
    } else if (d >= 2.9 && this.diagStep === 3) {
      this.diagnosticsActive = false;
      this.diagStep = 0;
      this.pushLog(
        'INFO',
        'DIAG',
        `[4/4] CRYPTO LINK & FAILSAFE GATE: PASS (${Math.round(this.latencyMs)}ms) // SWEEP COMPLETE`
      );
    }
  }

  public step(dtSec: number): TelemetrySnapshot {
    const dt = clamp(dtSec, 0.001, 0.1);
    this.missionElapsedSec += dt;
    const t = this.missionElapsedSec;

    this.stepAutoDemo(dt);
    this.stepDiagnostics(dt);
    this.stepCascadeDemo(dt);

    const fBat = this.effectiveFault('batterySag');
    const fNav = this.effectiveFault('navDropout');
    const fImu = this.effectiveFault('imuDrift');
    const fPkt = this.effectiveFault('packetLoss');

    const mitCap = this.activeMitigations.has('CAP_CRUISE');
    const mitFlow = this.activeMitigations.has('OPTICAL_FLOW');
    const mitRth = this.activeMitigations.has('ENGAGE_RTH');

    this.evaluateFailsafeTransitions();

    const isUAV = this.vehicleMode === 'UAV';
    const isFailsafe = this.flightMode === 'SAFE_FAILSAFE';
    const isHold = this.flightMode === 'HOLD';
    const isManual = this.flightMode === 'MANUAL';

    // 1. Environmental disturbance (Wind Gust or Current Vector)
    const baseDist = isUAV
      ? this.highDisturbance
        ? 14.2
        : 3.1
      : this.highDisturbance
        ? 2.45
        : 0.42;

    const gustOsc =
      Math.sin(t * 0.9) * 0.55 +
      Math.sin(t * 2.3 + 1.1) * 0.3 +
      Math.cos(t * 4.1) * 0.15;
    const gustAmp = this.highDisturbance ? (isUAV ? 4.8 : 0.75) : isUAV ? 1.1 : 0.14;
    const targetDistSpeed = Math.max(0.1, baseDist + gustOsc * gustAmp);
    this.disturbanceSpeed = lerp(this.disturbanceSpeed, targetDistSpeed, dt * 3.5);
    this.disturbanceHeading = wrap360(
      (isUAV ? 248 : 118) + Math.sin(t * 0.22) * (this.highDisturbance ? 28 : 10)
    );
    const gustFactor = clamp(
      (this.disturbanceSpeed - (isUAV ? 2 : 0.3)) / (isUAV ? 16 : 2.8),
      0,
      1
    );

    // 2. Waypoint Navigation, Obstacle Avoidance & Attitude Motion
    let targetYawRate = 0;
    let targetRoll = 0;
    let targetPitch = 0;
    let targetSpeed = 0;

    // Obstacle detection & autonomous avoidance steering
    if (this.obstacle.active) {
      this.obstacleElapsed += dt;
      const dxObs = this.obstacle.x - this.posX;
      const dzObs = this.obstacle.z - this.posZ;
      const distObs = Math.hypot(dxObs, dzObs);
      this.obstacle.distanceM = distObs;

      if (!this.obstacle.detected && distObs <= 22) {
        this.obstacle.detected = true;
        this.obstacle.rerouting = true;
        this.pushChartMarker('REROUTE', 'warn');
        avionicsAudio.playCaution();
        this.pushLog(
          'WARN',
          'NAV',
          `OBSTACLE DETECTED (${distObs.toFixed(1)}m) // REROUTING AROUND HAZARD`
        );
      }

      if (this.obstacle.detected && (this.obstacleElapsed > 9.5 || (this.obstacleElapsed > 3.5 && distObs > 17))) {
        this.clearObstacle(true);
      }
    }

    if (isFailsafe) {
      this.targetVerticalPos = isUAV ? 0.5 : 0.0;
      targetSpeed = isUAV ? 0.6 : 0.4;
      targetYawRate = fImu * 14 * Math.sin(t * 0.8);
      targetRoll = Math.sin(t * 1.4) * (1.5 + fImu * 16);
      targetPitch = Math.cos(t * 1.1) * (1.2 + fImu * 13);
    } else if (isManual) {
      // Live Manual Override via Keyboard (WASD / Q-E / Shift-Space) or Virtual Joystick
      const maxRoll = isUAV ? 28 : 16;
      const maxPitch = isUAV ? 26 : 18;
      const maxYaw = isUAV ? 52 : 34;
      targetRoll = this.manualInput.roll * maxRoll;
      targetPitch = -this.manualInput.pitch * maxPitch;
      targetYawRate = this.manualInput.yaw * maxYaw;
      const fwdMag = Math.hypot(this.manualInput.pitch, this.manualInput.roll);
      targetSpeed = isUAV
        ? 2.2 + fwdMag * 10.5
        : 0.4 + fwdMag * 2.6;
      if (Math.abs(this.manualInput.throttle) > 0.05) {
        this.targetVerticalPos = clamp(
          this.targetVerticalPos +
            this.manualInput.throttle * (isUAV ? 7.5 : -4.5) * dt,
          0,
          isUAV ? 140 : 280
        );
      }
    } else if (isHold) {
      targetSpeed = 0.25 + fNav * 1.8;
      targetYawRate = Math.sin(t * 0.35) * 1.5 + fImu * 8 * Math.sin(t * 0.7);
      const relHeadingRad = ((this.disturbanceHeading - this.yaw) * Math.PI) / 180;
      const leanGain = isUAV ? 1.15 : 2.6;
      targetRoll = Math.sin(relHeadingRad) * this.disturbanceSpeed * leanGain;
      targetPitch = -Math.cos(relHeadingRad) * this.disturbanceSpeed * leanGain;
    } else {
      // Steer toward active waypoint (with lateral obstacle avoidance offset if rerouting)
      const wp = this.waypoints[this.activeWaypointIdx] ?? this.waypoints[0];
      let steerX = wp.x;
      let steerZ = wp.z;

      const distToWp = Math.hypot(wp.x - this.posX, wp.z - this.posZ);
      if (distToWp < 6.5) {
        if (this.rthActive) {
          this.rthActive = false;
        }
        this.activeWaypointIdx = (this.activeWaypointIdx + 1) % this.waypoints.length;
      }

      if (this.obstacle.active && this.obstacle.rerouting) {
        const dxObs = this.obstacle.x - this.posX;
        const dzObs = this.obstacle.z - this.posZ;
        const dObs = Math.hypot(dxObs, dzObs) || 1;
        const perpX = -(dzObs / dObs);
        const perpZ = dxObs / dObs;
        const avoidWeight = clamp(1 - (dObs - 6) / 18, 0, 1);
        steerX = this.obstacle.x + perpX * 15 * avoidWeight + (wp.x - this.obstacle.x) * 0.35;
        steerZ = this.obstacle.z + perpZ * 15 * avoidWeight + (wp.z - this.obstacle.z) * 0.35;
      }

      const desiredBearingRad = Math.atan2(steerX - this.posX, steerZ - this.posZ);
      const desiredBearingDeg = wrap360((desiredBearingRad * 180) / Math.PI);
      let headingErr = desiredBearingDeg - this.yaw;
      if (headingErr > 180) headingErr -= 360;
      if (headingErr < -180) headingErr += 360;

      const cruiseMul = mitCap ? 0.6 : 1.0;
      targetSpeed = (isUAV ? 8.6 : 2.1) * cruiseMul;
      targetYawRate = clamp(headingErr * 0.9, isUAV ? -26 : -14, isUAV ? 26 : 14);
      const turnBank = isUAV ? targetYawRate * 0.72 : targetYawRate * 0.42;
      const distBuffetRoll =
        (Math.sin(t * 2.7) * 0.6 + Math.cos(t * 4.3) * 0.4) *
        (this.highDisturbance ? (isUAV ? 7.5 : 4.2) : isUAV ? 1.4 : 0.6);
      const distBuffetPitch =
        (Math.cos(t * 2.1) * 0.7 + Math.sin(t * 3.8) * 0.3) *
        (this.highDisturbance ? (isUAV ? 5.2 : 3.4) : isUAV ? 1.1 : 0.5);

      targetRoll = turnBank + distBuffetRoll;
      targetPitch = (isUAV ? -5.8 : -2.6) * cruiseMul + distBuffetPitch;
    }

    if (fImu > 0) {
      const driftBiasRoll = Math.sin(t * 0.55) * 18 * fImu + 12 * fImu;
      const driftBiasPitch = Math.cos(t * 0.42) * 14 * fImu - 9 * fImu;
      const highFreqJitter = Math.sin(t * 11.5) * 3.2 * fImu;
      targetRoll += driftBiasRoll + highFreqJitter;
      targetPitch += driftBiasPitch + highFreqJitter * 0.7;
    }

    if (this.m2MotorLoss) {
      this.m2LossElapsed += dt;
      const transientDamp = Math.exp(-this.m2LossElapsed * 0.45);
      targetRoll += 16 * transientDamp * Math.sin(t * 4.2) + 4.5;
      targetPitch += 11 * transientDamp * Math.cos(t * 3.6);
      targetYawRate += 38 * transientDamp + 6 * Math.sin(t * 2.5);
    }

    targetRoll = clamp(targetRoll, -42, 42);
    targetPitch = clamp(targetPitch, -34, 34);

    const attAlpha = dt * (isUAV ? 6.5 : 3.8);
    const prevRoll = this.roll;
    const prevPitch = this.pitch;

    this.roll = lerp(this.roll, targetRoll, attAlpha);
    this.pitch = lerp(this.pitch, targetPitch, attAlpha);
    this.yawRate = lerp(this.yawRate, targetYawRate, dt * 4.0);
    this.yaw = wrap360(this.yaw + this.yawRate * dt);

    this.rollRate = (this.roll - prevRoll) / dt;
    this.pitchRate = (this.pitch - prevPitch) / dt;

    this.groundSpeed = lerp(
      this.groundSpeed,
      Math.max(0, targetSpeed + gustOsc * (this.highDisturbance ? 1.4 : 0.25)),
      dt * 3.0
    );

    // Integrate local spatial coordinates inside geofence
    const yawRad = (this.yaw * Math.PI) / 180;
    const moveScale = isUAV ? 0.65 : 1.15;
    this.posX += Math.sin(yawRad) * this.groundSpeed * moveScale * dt;
    this.posZ += Math.cos(yawRad) * this.groundSpeed * moveScale * dt;
    const rFromOrigin = Math.hypot(this.posX, this.posZ);
    if (rFromOrigin > this.geofenceRadiusM - 4) {
      const pull = (this.geofenceRadiusM - 4) / rFromOrigin;
      this.posX *= pull;
      this.posZ *= pull;
    }

    // Update V-Formation Wingmen when SWARM_X3 active
    if (this.swarmMode === 'SWARM_X3') {
      const fx = Math.sin(yawRad);
      const fz = Math.cos(yawRad);
      const rx = fz;
      const rz = -fx;
      const offsets = [
        { side: -11, aft: -10, yOff: 0.16 },
        { side: 11, aft: -10, yOff: -0.1 },
      ];
      this.wingmen = this.wingmen.map((wm, idx) => {
        const off = offsets[idx];
        const tgtX = this.posX + fx * off.aft + rx * off.side;
        const tgtZ = this.posZ + fz * off.aft + rz * off.side;
        const nx = lerp(wm.x, tgtX, dt * 3.6);
        const nz = lerp(wm.z, tgtZ, dt * 3.6);
        return {
          ...wm,
          x: nx,
          z: nz,
          yOffset: off.yOff + Math.sin(t * 2.2 + idx * 1.7) * 0.04,
          roll: lerp(wm.roll, this.roll, dt * 5),
          pitch: lerp(wm.pitch, this.pitch, dt * 5),
          yaw: this.yaw,
          spacingM: Math.hypot(nx - this.posX, nz - this.posZ),
        };
      });
    }

    // 3. Thrust Limit Cap from Battery Voltage Sag (mitigated by CAP_CRUISE)
    const sagRelief = mitCap ? 0.58 : 1.0;
    const targetThrustCap = clamp(100 - fBat * 42 * sagRelief, 56, 100);
    this.thrustCapPct = lerp(this.thrustCapPct, targetThrustCap, dt * 6);

    // 4. Vertical position (Altitude AGL or Depth BSL)
    const vertErr = this.targetVerticalPos - this.verticalPos;
    const maxVertRate = isFailsafe ? (isUAV ? 1.8 : 1.4) : isUAV ? 2.5 : 1.2;
    let desiredVertVel = clamp(vertErr * 0.9, -maxVertRate, maxVertRate);

    // Severe thrust cap causes slight altitude sag (UAV loses lift) or depth drift
    if (this.thrustCapPct < 74 && !isFailsafe) {
      desiredVertVel += isUAV ? -((74 - this.thrustCapPct) * 0.08) : (74 - this.thrustCapPct) * 0.05;
    }

    const vertNoise =
      (Math.sin(t * 1.7) * 0.5 + Math.cos(t * 2.9) * 0.35) *
        (this.highDisturbance ? (isUAV ? 1.35 : 0.65) : 0.18) +
      fNav * Math.sin(t * 0.85) * (isUAV ? 2.1 : 1.1);

    desiredVertVel += vertNoise * 0.45;
    this.verticalVel = lerp(this.verticalVel, desiredVertVel, dt * 4.0);
    this.verticalPos = clamp(
      this.verticalPos + this.verticalVel * dt,
      0,
      isUAV ? 150 : 300
    );

    // 5. Thruster / Motor Outputs (clamped by thrustCapPct!)
    const baseHoverThrottle = isUAV ? 52 : 34;
    const speedLoad = isUAV ? this.groundSpeed * 0.8 : this.groundSpeed * 11.0;
    const distLoad = gustFactor * (isUAV ? 22 : 34);
    const climbLoad = isUAV
      ? this.verticalVel * 4.5
      : Math.abs(this.verticalVel) * 14.0;
    const sagCompensation = fBat * 18.0;

    const rollMix = clamp(this.roll / 25, -1, 1);
    const pitchMix = clamp(this.pitch / 25, -1, 1);
    const yawMix = clamp(this.yawRate / 20, -1, 1);

    let desiredActuators: number[];
    if (isUAV) {
      const common = baseHoverThrottle + speedLoad * 0.5 + distLoad + climbLoad + sagCompensation;
      desiredActuators = [
        common + rollMix * 16 - pitchMix * 14 + yawMix * 8,
        common - rollMix * 16 - pitchMix * 14 - yawMix * 8,
        common + rollMix * 16 + pitchMix * 14 - yawMix * 8,
        common - rollMix * 16 + pitchMix * 14 + yawMix * 8,
      ];
      if (isFailsafe && this.verticalPos <= 0.65) {
        desiredActuators = desiredActuators.map(() => 18);
      }
      if (this.m2MotorLoss) {
        desiredActuators[1] = 0; // M2 Motor Lost
        desiredActuators[0] = Math.min(100, desiredActuators[0] + 24);
        desiredActuators[2] = Math.min(100, desiredActuators[2] + 18);
        desiredActuators[3] = Math.min(100, desiredActuators[3] + 28);
      }
    } else {
      const fwd = (isFailsafe ? 8 : this.groundSpeed * 22) + distLoad * 0.55;
      const lat = Math.abs(rollMix) * 28 + distLoad * 0.85;
      const vrt =
        baseHoverThrottle +
        climbLoad +
        sagCompensation * 0.8 +
        Math.abs(pitchMix) * 18;
      desiredActuators = [
        fwd + yawMix * 18 + Math.sin(t * 2.4) * 3,
        fwd - yawMix * 18 + Math.cos(t * 2.1) * 3,
        lat + rollMix * 12,
        lat - rollMix * 12,
        vrt - pitchMix * 14,
        vrt + pitchMix * 14,
      ];
      if (this.m2MotorLoss) {
        desiredActuators[1] = 0;
        desiredActuators[0] = Math.min(100, desiredActuators[0] + 26);
      }
    }

    desiredActuators.forEach((targetVal, i) => {
      const clampedVal = clamp(targetVal, 0, this.thrustCapPct);
      this.actuatorOutputs[i] = lerp(this.actuatorOutputs[i], clampedVal, dt * 10);
      const ambient = isUAV ? 24 : 9.5;
      const targetTemp = ambient + (this.actuatorOutputs[i] / 100) * (isUAV ? 42 : 24);
      this.actuatorTemps[i] = lerp(this.actuatorTemps[i], targetTemp, dt * 0.6);
    });

    // 6. Power & Battery Voltage / Sag
    const activeCount = isUAV ? 4 : 6;
    const avgThrottle =
      this.actuatorOutputs.slice(0, activeCount).reduce((a, b) => a + b, 0) /
      activeCount;

    const targetCurrent =
      (isUAV ? 4.5 : 3.2) +
      (avgThrottle / 100) * (isUAV ? 44 : 38) +
      fBat * 14;
    this.current = lerp(this.current, targetCurrent, dt * 5);

    this.soc = clamp(this.soc - (this.current * dt) / 480, 5, 100);
    const restingVoltage = 22.2 + (this.soc / 100) * 2.95;
    const ohmicSag = this.current * 0.022;
    const injectedSag =
      fBat *
      (mitCap ? 2.1 : 4.8) *
      (1 + Math.sin(t * 3.8) * 0.07 + Math.cos(t * 7.2) * 0.03);
    const targetSag = ohmicSag + injectedSag;
    this.sagVolts = lerp(this.sagVolts, targetSag, dt * 6);
    const targetVoltage = clamp(restingVoltage - this.sagVolts, 16.8, 25.4);
    this.voltage = lerp(this.voltage, targetVoltage, dt * 7);

    // 7. Nav Confidence, Position Uncertainty, IMU Innovation & Link
    const flowScale = mitFlow ? 0.36 : 1.0;
    const rthLinkRelief = mitRth ? 0.55 : 1.0;
    this.imuInnovation = lerp(
      this.imuInnovation,
      (0.35 + gustFactor * 1.4 + fImu * 14.5 + Math.abs(Math.sin(t * 5.2)) * fImu * 2.5) *
        flowScale,
      dt * 5
    );

    const targetUncertainty =
      ((isUAV ? 0.35 : 0.45) +
        gustFactor * 0.65 +
        Math.pow(fNav, 1.3) * 24.5 +
        fImu * 6.5) *
      flowScale;
    this.posUncertaintyM = lerp(this.posUncertaintyM, targetUncertainty, dt * 4.5);

    const targetConfidence = clamp(
      99.2 -
        fNav * 78 * flowScale -
        fImu * 34 * flowScale -
        fPkt * 24 * rthLinkRelief -
        gustFactor * 4.5 +
        Math.sin(t * 1.8) * (fNav > 0.1 ? 3.5 : 0.4),
      4,
      99.9
    );
    this.navConfidence = lerp(this.navConfidence, targetConfidence, dt * 6);

    const targetLoss = clamp(
      0.1 + (fPkt * 86 + (Math.sin(t * 4.5) + 1) * fPkt * 5) * rthLinkRelief,
      0,
      99
    );
    this.packetLossPct = lerp(this.packetLossPct, targetLoss, dt * 6);

    const baseLatency = isUAV ? 16 : 28;
    const jitter =
      (Math.sin(t * 6.2) * 0.5 + Math.cos(t * 9.7) * 0.5 + 1) *
      (4 + fPkt * 165 * rthLinkRelief + fNav * 28);
    const targetLatency = baseLatency + fPkt * 420 * rthLinkRelief + fNav * 65 * flowScale + jitter;
    this.latencyMs = lerp(this.latencyMs, targetLatency, dt * 5.5);

    this.tetherTensionN = lerp(
      this.tetherTensionN,
      28 + this.disturbanceSpeed * 22 + this.verticalPos * 0.28 + Math.sin(t * 1.9) * 4,
      dt * 3.5
    );

    // 8. Derived Nav Lock State & Warnings
    let lockState: TelemetrySnapshot['nav']['lockState'];
    let primaryCount: number;
    let hdopOrDop: number;

    if (isUAV) {
      if (fNav >= 0.78) {
        lockState = 'LOST';
        primaryCount = Math.max(0, Math.round(3 - fNav * 3));
        hdopOrDop = 9.9;
      } else if (fNav >= 0.38) {
        lockState = 'DEAD_RECKON';
        primaryCount = Math.round(9 - fNav * 7);
        hdopOrDop = Number((2.4 + fNav * 4.2).toFixed(2));
      } else if (fNav >= 0.16) {
        lockState = '3D_FIX';
        primaryCount = Math.round(14 - fNav * 10);
        hdopOrDop = Number((1.1 + fNav * 2.0).toFixed(2));
      } else {
        lockState = 'RTK_FIX';
        primaryCount = Math.round(18 - gustFactor * 2);
        hdopOrDop = Number((0.58 + gustFactor * 0.25).toFixed(2));
      }
    } else {
      if (fNav >= 0.78) {
        lockState = 'LOST';
        primaryCount = 0;
        hdopOrDop = 9.9;
      } else if (fNav >= 0.35) {
        lockState = 'DEAD_RECKON';
        primaryCount = fNav >= 0.58 ? 1 : 2;
        hdopOrDop = Number((2.2 + fNav * 4.5).toFixed(2));
      } else {
        lockState = 'DVL_LOCK';
        primaryCount = 4;
        hdopOrDop = Number((0.48 + gustFactor * 0.32 + fNav * 1.5).toFixed(2));
      }
    }

    const warnings: TelemetryWarning[] = [];
    if (this.voltage < this.limits.critVoltRth || fBat >= 0.72) {
      warnings.push({
        id: 'BAT_CRIT',
        level: 'CRIT',
        code: 'PWR_SAG_CRIT',
        message: `Voltage critical ${this.voltage.toFixed(1)}V // Thrust capped at ${Math.round(this.thrustCapPct)}%`,
      });
    } else if (this.voltage < 22.2 || fBat >= 0.35) {
      warnings.push({
        id: 'BAT_WARN',
        level: 'WARN',
        code: 'PWR_SAG_CAP',
        message: `Battery sag ${this.voltage.toFixed(1)}V // Max thrust limited to ${Math.round(this.thrustCapPct)}%`,
      });
    }

    if (lockState === 'LOST') {
      warnings.push({
        id: 'NAV_LOST',
        level: 'CRIT',
        code: isUAV ? 'GNSS_LOSS' : 'DVL_UNLOCK',
        message: `${isUAV ? 'GNSS' : 'DVL'} lock lost // Drift ±${this.posUncertaintyM.toFixed(1)}m`,
      });
    } else if (lockState === 'DEAD_RECKON') {
      warnings.push({
        id: 'NAV_DEG',
        level: 'WARN',
        code: isUAV ? 'GNSS_DR' : 'DVL_DR',
        message: `Dead-reckoning drift ±${this.posUncertaintyM.toFixed(1)}m (${this.navConfidence.toFixed(0)}% conf)`,
      });
    }

    if (fImu >= 0.78 || this.imuInnovation > this.limits.ekfGateDeg) {
      warnings.push({
        id: 'IMU_CRIT',
        level: 'CRIT',
        code: 'EKF_ATT_DIV',
        message: `EKF attitude divergence (${this.imuInnovation.toFixed(1)}° residual)`,
      });
    } else if (fImu >= 0.28 || this.imuInnovation > 4.5) {
      warnings.push({
        id: 'IMU_WARN',
        level: 'WARN',
        code: 'IMU_DRIFT',
        message: `IMU gyro bias drift (${this.imuInnovation.toFixed(1)}° residual)`,
      });
    }

    if (fPkt >= 0.74 || this.latencyMs > 360) {
      warnings.push({
        id: 'LINK_CRIT',
        level: 'CRIT',
        code: 'LINK_TIMEOUT',
        message: `${isUAV ? 'RF' : 'Tether/USBL'} link loss ${this.packetLossPct.toFixed(0)}% (${Math.round(this.latencyMs)}ms)`,
      });
    } else if (fPkt >= 0.25 || this.latencyMs > 120) {
      warnings.push({
        id: 'LINK_WARN',
        level: 'WARN',
        code: 'LINK_LATENCY',
        message: `Link latency ${Math.round(this.latencyMs)}ms (${this.packetLossPct.toFixed(0)}% drop)`,
      });
    }

    if (this.highDisturbance && !isFailsafe) {
      warnings.push({
        id: 'DIST_HIGH',
        level: 'WARN',
        code: isUAV ? 'WIND_SHEAR' : 'HIGH_CURRENT',
        message: isUAV
          ? `High wind gust (${this.disturbanceSpeed.toFixed(1)} m/s)`
          : `Strong subsea current (${this.disturbanceSpeed.toFixed(2)} m/s)`,
      });
    }

    const nextWarningIds = new Set(warnings.map((w) => w.id));
    for (const w of warnings) {
      if (!this.activeWarningIds.has(w.id)) {
        this.pushLog(w.level, w.code, w.message);
      }
    }
    this.activeWarningIds = nextWarningIds;

    const shouldSample10Hz = this.missionElapsedSec - this.lastChartSampleSec >= 0.1;
    // 9. Sample rolling chart history at 10Hz
    if (shouldSample10Hz) {
      this.lastChartSampleSec = this.missionElapsedSec;
      this.chartHistory.push({
        t: this.missionElapsedSec,
        voltage: Number(this.voltage.toFixed(3)),
        sagVolts: Number(this.sagVolts.toFixed(3)),
        verticalPos: Number(this.verticalPos.toFixed(3)),
        verticalTarget: Number(this.targetVerticalPos.toFixed(3)),
        confidence: Number(this.navConfidence.toFixed(2)),
        latencyMs: Number(this.latencyMs.toFixed(1)),
      });
      if (this.chartHistory.length > this.maxHistoryPoints) {
        this.chartHistory.shift();
      }
      const minT = this.chartHistory[0]?.t ?? 0;
      if (this.chartMarkers.length > 0 && this.chartMarkers[0].t < minT) {
        this.chartMarkers = this.chartMarkers.filter((m) => m.t >= minT);
      }
    }

    const uavMeta = [
      { id: 'M1', label: 'M1 FL', sublabel: 'CCW FRONT-L' },
      { id: 'M2', label: 'M2 FR', sublabel: 'CW FRONT-R' },
      { id: 'M3', label: 'M3 RL', sublabel: 'CW REAR-L' },
      { id: 'M4', label: 'M4 RR', sublabel: 'CCW REAR-R' },
    ];
    const rovMeta = [
      { id: 'T1', label: 'T1 FWD-L', sublabel: 'VECTOR PORT' },
      { id: 'T2', label: 'T2 FWD-R', sublabel: 'VECTOR STBD' },
      { id: 'T3', label: 'T3 LAT-F', sublabel: 'SWAY BOW' },
      { id: 'T4', label: 'T4 LAT-R', sublabel: 'SWAY STERN' },
      { id: 'T5', label: 'T5 VRT-F', sublabel: 'HEAVE BOW' },
      { id: 'T6', label: 'T6 VRT-R', sublabel: 'HEAVE STERN' },
    ];
    const metaList = isUAV ? uavMeta : rovMeta;
    const actuators: ActuatorState[] = metaList.map((m, idx) => {
      const pct = this.actuatorOutputs[idx];
      const status: ActuatorState['status'] =
        pct >= 88 || (this.thrustCapPct < 75 && pct >= this.thrustCapPct - 3)
          ? 'CRITICAL'
          : pct >= 72 || this.thrustCapPct < 88
            ? 'HIGH'
            : 'NOMINAL';
      const maxRpm = isUAV ? 11500 : 3800;
      return {
        id: m.id,
        label: m.label,
        sublabel: m.sublabel,
        outputPct: pct,
        clampedPct: this.thrustCapPct,
        rpm: Math.round((pct / 100) * maxRpm),
        tempC: this.actuatorTemps[idx],
        status,
      };
    });

    const pressureBar = isUAV
      ? 1.01325 * Math.pow(1 - 0.0000225577 * this.verticalPos, 5.25588)
      : 1.01325 + this.verticalPos * 0.1008;
    const pressureKpa = pressureBar * 100;
    const pressureLabel = isUAV
      ? `${pressureKpa.toFixed(1)} kPa // BARO`
      : `${pressureBar.toFixed(2)} bar (${pressureKpa.toFixed(0)} kPa)`;

    const rssiDbm = Math.round(-54 - fPkt * 44 - (isUAV ? 0 : 6));
    const activeFaultCount = Object.values(this.faults).filter(
      (f) => f.enabled && f.severity > 0
    ).length;

    const causalChain = this.buildCausalChain(fBat, fNav, fImu, fPkt, isUAV, isFailsafe, isHold);

    const avgSpacing =
      this.swarmMode === 'SWARM_X3'
        ? this.wingmen.reduce((acc, w) => acc + w.spacingM, 0) / this.wingmen.length
        : 0;

    const snapshot: TelemetrySnapshot = {
      timestampMs: Date.now(),
      missionElapsedSec: this.missionElapsedSec,
      vehicleMode: this.vehicleMode,
      flightMode: this.flightMode,
      prevFlightMode: this.prevFlightMode,
      swarmMode: this.swarmMode,
      wingmen: this.wingmen.map((w) => ({ ...w })),
      formationSpacingM: avgSpacing,
      rthActive: this.rthActive,
      stealthMode: this.stealthMode,
      m2MotorLoss: this.m2MotorLoss,
      diagnosticsActive: this.diagnosticsActive,
      autoDemo: {
        active: this.autoDemoActive,
        elapsedSec: this.autoDemoElapsed,
        cameraHint: this.autoDemoCamHint,
        stageText: this.autoDemoStageText,
      },
      activeMitigations: Array.from(this.activeMitigations),
      scenario: this.scenario,
      cascadeActive: this.cascadeActive,
      cascadeStageLabel: this.cascadeStageLabel,
      activeFaultCount,
      causalChain,
      position: {
        x: this.posX,
        z: this.posZ,
      },
      waypoints: this.waypoints,
      activeWaypointIdx: this.activeWaypointIdx,
      geofenceRadiusM: this.geofenceRadiusM,
      obstacle: {
        ...this.obstacle,
        avoidanceArc: [...this.obstacle.avoidanceArc],
      },
      limits: { ...this.limits },
      attitude: {
        roll: this.roll,
        pitch: this.pitch,
        yaw: this.yaw,
        rollRate: this.rollRate,
        pitchRate: this.pitchRate,
        yawRate: this.yawRate,
      },
      verticalPos: this.verticalPos,
      verticalVel: this.verticalVel,
      targetVerticalPos: this.targetVerticalPos,
      groundSpeed: this.groundSpeed,
      disturbance: {
        speed: this.disturbanceSpeed,
        headingDeg: this.disturbanceHeading,
        gustFactor,
      },
      power: {
        voltage: this.voltage,
        nominalVoltage: 24.6,
        sagVolts: this.sagVolts,
        current: this.current,
        powerWatts: this.voltage * this.current,
        soc: this.soc,
        minCellV: this.voltage / 6,
        thrustCapPct: this.thrustCapPct,
      },
      nav: {
        lockState,
        primaryCount,
        primaryLabel: isUAV ? 'SATS' : 'BEAMS',
        hdopOrDop,
        confidence: this.navConfidence,
        posUncertaintyM: this.posUncertaintyM,
      },
      link: {
        latencyMs: this.latencyMs,
        packetLossPct: this.packetLossPct,
        rssiDbm,
        qualityPct: clamp(100 - this.packetLossPct * 1.15, 0, 100),
        transportLabel: isUAV ? 'RF 5.8G / LTE' : 'TETHER + USBL',
        tetherTensionN: this.tetherTensionN,
      },
      actuators,
      warnings,
      imuInnovationDeg: this.imuInnovation,
      ambientTempC: isUAV ? 21.4 : 7.8,
      pressureBar,
      pressureKpa,
      pressureLabel,
    };

    if (shouldSample10Hz) {
      this.blackboxFrames.push({
        t: this.missionElapsedSec,
        snapshot,
      });
      if (this.blackboxFrames.length > this.maxBlackboxFrames) {
        this.blackboxFrames.shift();
      }
    }

    return snapshot;
  }

  private buildCausalChain(
    fBat: number,
    fNav: number,
    fImu: number,
    fPkt: number,
    isUAV: boolean,
    isFailsafe: boolean,
    isHold: boolean
  ): TelemetrySnapshot['causalChain'] {
    const causes: string[] = [];
    const limits: string[] = [];

    if (fBat >= 0.25) {
      causes.push(`BAT SAG -${this.sagVolts.toFixed(1)}V`);
      limits.push(`THRUST CAP ${Math.round(this.thrustCapPct)}%`);
    }
    if (fNav >= 0.25) {
      causes.push(isUAV ? 'GNSS DROPOUT' : 'DVL LOSS');
      limits.push(`CEP ±${this.posUncertaintyM.toFixed(1)}m`);
    }
    if (fImu >= 0.25) {
      causes.push('IMU DRIFT');
      limits.push(`EKF ${this.imuInnovation.toFixed(1)}°`);
    }
    if (fPkt >= 0.25) {
      causes.push('LINK LOSS');
      limits.push(`LAT ${Math.round(this.latencyMs)}ms`);
    }

    if (causes.length === 0) {
      if (this.highDisturbance) {
        return {
          cause: isUAV
            ? `GUST ${this.disturbanceSpeed.toFixed(1)} m/s`
            : `CURRENT ${this.disturbanceSpeed.toFixed(1)} m/s`,
          limit: isUAV ? 'HIGH ESC LOAD' : 'HIGH THRUSTER COMP',
          action: isFailsafe ? 'SAFE_FAILSAFE' : isHold ? 'POS HOLD' : 'AUTO TRIM',
          severity: 'warn',
        };
      }
      return {
        cause: 'NOMINAL SENSORS',
        limit: '100% ENVELOPE',
        action: isFailsafe ? 'SAFE_FAILSAFE' : isHold ? 'HOLD STATION' : 'AUTO PATROL',
        severity: isFailsafe ? 'crit' : 'ok',
      };
    }

    const action = isFailsafe
      ? isUAV
        ? 'SAFE_FAILSAFE // AUTO-LAND'
        : 'SAFE_FAILSAFE // SURFACE'
      : isHold
        ? 'HOLD // DEGRADED'
        : 'AUTO // COMPENSATING';

    return {
      cause: causes.slice(0, 2).join(' + '),
      limit: limits.slice(0, 2).join(' + '),
      action,
      severity: isFailsafe ? 'crit' : 'warn',
    };
  }
}
