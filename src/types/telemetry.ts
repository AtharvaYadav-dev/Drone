export type VehicleMode = 'UAV' | 'ROV';

export type FlightMode = 'AUTO' | 'HOLD' | 'MANUAL' | 'SAFE_FAILSAFE';

export type SwarmMode = 'SOLO' | 'SWARM_X3';

export type MitigationId = 'CAP_CRUISE' | 'OPTICAL_FLOW' | 'ENGAGE_RTH';

export interface ManualControlInput {
  pitch: number; // -1..1 (W/S)
  roll: number; // -1..1 (A/D)
  yaw: number; // -1..1 (Q/E)
  throttle: number; // -1..1 (Shift/Space)
}

export interface WingmanState {
  id: string;
  x: number;
  z: number;
  yOffset: number;
  roll: number;
  pitch: number;
  yaw: number;
  spacingM: number;
}

export type ScenarioPreset =
  | 'NOMINAL_PATROL'
  | 'HIGH_DISTURBANCE'
  | 'SENSOR_FAILSAFE'
  | 'CASCADE_DEMO'
  | 'CUSTOM';

export type FaultKey = 'batterySag' | 'navDropout' | 'imuDrift' | 'packetLoss';

export interface FaultSetting {
  enabled: boolean;
  severity: number; // 0 to 100
}

export type FaultConfig = Record<FaultKey, FaultSetting>;

export interface ActuatorState {
  id: string;
  label: string;
  sublabel: string;
  outputPct: number; // 0 to 100
  clampedPct: number; // max allowed under power sag
  rpm: number;
  tempC: number;
  status: 'NOMINAL' | 'HIGH' | 'CRITICAL';
}

export interface TelemetryWarning {
  id: string;
  level: 'WARN' | 'CRIT';
  code: string;
  message: string;
}

export interface TelemetryPoint {
  t: number; // mission elapsed seconds
  voltage: number;
  sagVolts: number;
  verticalPos: number;
  verticalTarget: number;
  confidence: number;
  latencyMs: number;
}

export interface ChartEventMarker {
  t: number; // mission elapsed seconds matching TelemetryPoint.t
  label: string; // concise marker e.g. 'SAG', 'HOLD', 'LOCK LOSS', 'FAILSAFE'
  severity: 'info' | 'warn' | 'crit';
}

export interface WaypointNode {
  id: string;
  label: string;
  x: number; // meters East
  z: number; // meters North
}

export interface ObstacleState {
  active: boolean;
  detected: boolean;
  rerouting: boolean;
  x: number; // meters East
  z: number; // meters North
  radiusM: number;
  distanceM: number;
  avoidanceArc: Array<{ x: number; z: number }>;
}

export interface FailsafeLimits {
  critVoltRth: number; // Volts (default 20.6)
  maxDisturbanceMs: number; // m/s (18.0 UAV / 3.2 ROV)
  ekfGateDeg: number; // deg (default 11.0)
}

export interface BlackboxFrame {
  t: number;
  snapshot: TelemetrySnapshot;
}

export interface CausalChainState {
  cause: string;
  limit: string;
  action: string;
  severity: 'ok' | 'warn' | 'crit';
}

export interface TelemetrySnapshot {
  timestampMs: number;
  missionElapsedSec: number;
  vehicleMode: VehicleMode;
  flightMode: FlightMode;
  prevFlightMode: FlightMode;
  swarmMode: SwarmMode;
  wingmen: WingmanState[];
  formationSpacingM: number;
  rthActive: boolean;
  stealthMode: boolean;
  m2MotorLoss: boolean;
  diagnosticsActive: boolean;
  autoDemo: {
    active: boolean;
    elapsedSec: number;
    cameraHint: 'CHASE' | 'ORBIT' | 'TOP-DOWN' | null;
    stageText: string;
  };
  activeMitigations: MitigationId[];
  scenario: ScenarioPreset;
  cascadeActive: boolean;
  cascadeStageLabel: string;
  activeFaultCount: number;
  causalChain: CausalChainState;
  position: {
    x: number; // meters East from HOME
    z: number; // meters North from HOME
  };
  waypoints: WaypointNode[];
  activeWaypointIdx: number;
  geofenceRadiusM: number;
  obstacle: ObstacleState;
  limits: FailsafeLimits;
  attitude: {
    roll: number; // deg (-180..180)
    pitch: number; // deg (-90..90)
    yaw: number; // deg (0..360)
    rollRate: number; // deg/s
    pitchRate: number; // deg/s
    yawRate: number; // deg/s
  };
  verticalPos: number; // m (Altitude AGL for UAV, Depth BSL for ROV)
  verticalVel: number; // m/s
  targetVerticalPos: number; // m
  groundSpeed: number; // m/s
  disturbance: {
    speed: number; // m/s
    headingDeg: number; // 0..360
    gustFactor: number; // 0..1
  };
  power: {
    voltage: number;
    nominalVoltage: number;
    sagVolts: number;
    current: number;
    powerWatts: number;
    soc: number;
    minCellV: number;
    thrustCapPct: number; // 100% nominal, reduced by severe battery sag
  };
  nav: {
    lockState: 'RTK_FIX' | '3D_FIX' | 'DVL_LOCK' | 'DEAD_RECKON' | 'LOST';
    primaryCount: number;
    primaryLabel: string;
    hdopOrDop: number;
    confidence: number; // 0..100
    posUncertaintyM: number; // horizontal uncertainty radius in meters
  };
  link: {
    latencyMs: number;
    packetLossPct: number;
    rssiDbm: number;
    qualityPct: number;
    transportLabel: string;
    tetherTensionN: number;
  };
  actuators: ActuatorState[];
  warnings: TelemetryWarning[];
  imuInnovationDeg: number;
  ambientTempC: number;
  pressureBar: number;
  pressureKpa: number;
  pressureLabel: string;
}

export interface LogEvent {
  id: string;
  timestampMs: number;
  missionElapsedSec: number;
  severity: 'INFO' | 'WARN' | 'CRIT';
  source: string;
  message: string;
}

export interface VehicleModeLabels {
  modeTitle: string;
  shortTag: string;
  verticalLabel: string;
  verticalShort: string;
  verticalDatum: string;
  verticalPositiveDir: string;
  disturbanceLabel: string;
  disturbanceShort: string;
  navSensorName: string;
  navPrimaryMetric: string;
  actuatorGroupTitle: string;
  speedLabel: string;
  failsafeActionLabel: string;
}

export const VEHICLE_LABELS: Record<VehicleMode, VehicleModeLabels> = {
  UAV: {
    modeTitle: 'UAV DRONE // HEX-X4',
    shortTag: 'AIRBORNE UAV',
    verticalLabel: 'ALTITUDE (AGL)',
    verticalShort: 'ALT AGL',
    verticalDatum: 'AGL',
    verticalPositiveDir: 'CLIMB',
    disturbanceLabel: 'WIND GUST',
    disturbanceShort: 'WIND',
    navSensorName: 'GNSS / RTK-GPS',
    navPrimaryMetric: 'SATS',
    actuatorGroupTitle: 'ROTOR ESC OUTPUT',
    speedLabel: 'AIRSPEED',
    failsafeActionLabel: 'AUTO-LAND DESCENT',
  },
  ROV: {
    modeTitle: 'UNDERWATER ROV // TRITON-6',
    shortTag: 'SUBSEA ROV',
    verticalLabel: 'DEPTH (BSL)',
    verticalShort: 'DEPTH BSL',
    verticalDatum: 'BSL',
    verticalPositiveDir: 'DIVE',
    disturbanceLabel: 'CURRENT VECTOR',
    disturbanceShort: 'CURRENT',
    navSensorName: 'DVL / ACOUSTIC',
    navPrimaryMetric: 'BEAMS',
    actuatorGroupTitle: 'THRUSTER PWM OUTPUT',
    speedLabel: 'SOG (DVL)',
    failsafeActionLabel: 'BUOYANCY SURFACE',
  },
};
