import React, { useRef, useState } from 'react';
import { ManualControlInput } from '../types/telemetry';

interface ManualJoystickProps {
  vehicleMode: 'UAV' | 'ROV';
  onChangeInput: (patch: Partial<ManualControlInput>) => void;
}

export const ManualJoystick: React.FC<ManualJoystickProps> = ({
  vehicleMode,
  onChangeInput,
}) => {
  const padRef = useRef<HTMLDivElement | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const updateStick = (clientX: number, clientY: number) => {
    const el = padRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const r = rect.width * 0.5;
    const dx = clientX - (rect.left + r);
    const dy = clientY - (rect.top + r);
    const maxR = r - 12;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(maxR, dist);
    const ang = Math.atan2(dy, dx);
    const nx = dist > 0 ? (Math.cos(ang) * clampedDist) / maxR : 0;
    const ny = dist > 0 ? (Math.sin(ang) * clampedDist) / maxR : 0;
    setKnob({ x: nx, y: ny });
    onChangeInput({ roll: nx, pitch: -ny });
  };

  const releaseStick = () => {
    setDragging(false);
    setKnob({ x: 0, y: 0 });
    onChangeInput({ roll: 0, pitch: 0 });
  };

  return (
    <div className="manual-joy-overlay glass-panel mono">
      <div className="joy-header">
        <span>MANUAL OVERRIDE</span>
        <span className="joy-hint">WASD • Q/E • SPACE/SHIFT</span>
      </div>

      <div className="joy-body">
        <div
          ref={padRef}
          className="joy-pad"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            setDragging(true);
            updateStick(e.clientX, e.clientY);
          }}
          onPointerMove={(e) => {
            if (dragging) updateStick(e.clientX, e.clientY);
          }}
          onPointerUp={releaseStick}
          onPointerCancel={releaseStick}
        >
          <div className="joy-crosshair-h" />
          <div className="joy-crosshair-v" />
          <div
            className="joy-knob"
            style={{
              transform: `translate(${knob.x * 26}px, ${knob.y * 26}px)`,
            }}
          />
        </div>

        <div className="joy-yaw-row">
          <button
            type="button"
            className="joy-btn"
            onPointerDown={() => onChangeInput({ yaw: -1 })}
            onPointerUp={() => onChangeInput({ yaw: 0 })}
            onPointerLeave={() => onChangeInput({ yaw: 0 })}
          >
            YAW L (Q)
          </button>
          <button
            type="button"
            className="joy-btn"
            onPointerDown={() => onChangeInput({ yaw: 1 })}
            onPointerUp={() => onChangeInput({ yaw: 0 })}
            onPointerLeave={() => onChangeInput({ yaw: 0 })}
          >
            YAW R (E)
          </button>
          <button
            type="button"
            className="joy-btn"
            onPointerDown={() => onChangeInput({ throttle: 1 })}
            onPointerUp={() => onChangeInput({ throttle: 0 })}
            onPointerLeave={() => onChangeInput({ throttle: 0 })}
          >
            {vehicleMode === 'UAV' ? 'CLIMB' : 'ASCEND'}
          </button>
          <button
            type="button"
            className="joy-btn"
            onPointerDown={() => onChangeInput({ throttle: -1 })}
            onPointerUp={() => onChangeInput({ throttle: 0 })}
            onPointerLeave={() => onChangeInput({ throttle: 0 })}
          >
            {vehicleMode === 'UAV' ? 'DESC' : 'DIVE'}
          </button>
        </div>
      </div>
    </div>
  );
};
