import React, { useEffect, useRef } from 'react';
import {
  ChartEventMarker,
  TelemetryPoint,
  TelemetrySnapshot,
  VEHICLE_LABELS,
} from '../types/telemetry';

interface TelemetryChartsProps {
  historyRef: React.MutableRefObject<TelemetryPoint[]>;
  markersRef: React.MutableRefObject<ChartEventMarker[]>;
  replayTimeRef: React.MutableRefObject<number | null>;
  snapshot: TelemetrySnapshot;
}

interface RollingChartProps {
  title: string;
  microLabel: string;
  badgeText: string;
  badgeState: 'ok' | 'warn' | 'crit';
  primaryValue: string;
  secondaryValue: string;
  draw: (
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    pts: TelemetryPoint[],
    markers: ChartEventMarker[],
    replayTime: number | null
  ) => void;
  historyRef: React.MutableRefObject<TelemetryPoint[]>;
  markersRef: React.MutableRefObject<ChartEventMarker[]>;
  replayTimeRef: React.MutableRefObject<number | null>;
  depsKey: string;
}

const RollingChartCard: React.FC<RollingChartProps> = ({
  title,
  microLabel,
  badgeText,
  badgeState,
  primaryValue,
  secondaryValue,
  draw,
  historyRef,
  markersRef,
  replayTimeRef,
  depsKey,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const drawRef = useRef(draw);
  drawRef.current = draw;

  useEffect(() => {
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
      if (ctx && w > 10 && h > 10) {
        ctx.save();
        ctx.scale(dpr, dpr);
        ctx.clearRect(0, 0, w, h);
        drawRef.current(
          ctx,
          w,
          h,
          historyRef.current,
          markersRef.current,
          replayTimeRef.current
        );
        ctx.restore();
      }
      animId = requestAnimationFrame(frame);
    };
    animId = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(animId);
      obs.disconnect();
    };
  }, [historyRef, markersRef, replayTimeRef, depsKey]);

  return (
    <div className="panel glass-panel chart-card">
      <div className="panel-header chart-header">
        <div className="panel-title-group">
          <span className="status-led" data-state={badgeState} />
          <span className="panel-title">{title}</span>
          <span className="micro-tag mono">{microLabel}</span>
        </div>
        <span className={`mini-pill mono pill-${badgeState}`}>{badgeText}</span>
      </div>
      <div className="chart-readout-row mono">
        <span className="chart-primary">{primaryValue}</span>
        <span className="chart-secondary">{secondaryValue}</span>
      </div>
      <div className="chart-canvas-wrap" ref={wrapRef}>
        <canvas ref={canvasRef} className="chart-canvas" />
      </div>
    </div>
  );
};

function drawGrid(
  ctx: CanvasRenderingContext2D,
  padL: number,
  padR: number,
  padT: number,
  padB: number,
  w: number,
  h: number,
  yTicks: number[]
) {
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
  ctx.lineWidth = 1;

  yTicks.forEach((norm) => {
    const y = padT + (1 - norm) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
  });

  for (let i = 1; i <= 4; i++) {
    const x = padL + (plotW * i) / 5;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();
  }
}

function drawEventMarkers(
  ctx: CanvasRenderingContext2D,
  pts: TelemetryPoint[],
  markers: ChartEventMarker[],
  padL: number,
  padT: number,
  plotW: number,
  plotH: number
) {
  if (pts.length < 2 || markers.length === 0) return;
  const tMin = pts[0].t;
  const tMax = pts[pts.length - 1].t;
  const tSpan = Math.max(0.1, tMax - tMin);

  ctx.save();
  ctx.font = '600 7.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';

  for (const m of markers) {
    if (m.t < tMin || m.t > tMax) continue;
    const x = padL + ((m.t - tMin) / tSpan) * plotW;
    const col =
      m.severity === 'crit'
        ? 'rgba(255, 59, 48, 0.85)'
        : m.severity === 'warn'
          ? 'rgba(245, 158, 11, 0.78)'
          : 'rgba(34, 211, 238, 0.72)';

    ctx.setLineDash([2, 3]);
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.fillStyle = col;
    const tx = Math.min(padL + plotW - 44, x + 2);
    ctx.fillText(m.label, tx, padT + 8);
  }
  ctx.restore();
}

function drawReplayCursor(
  ctx: CanvasRenderingContext2D,
  pts: TelemetryPoint[],
  replayTime: number | null,
  padL: number,
  padT: number,
  plotW: number,
  plotH: number
) {
  if (replayTime === null || pts.length < 2) return;
  const tMin = pts[0].t;
  const tMax = pts[pts.length - 1].t;
  if (replayTime < tMin || replayTime > tMax) return;
  const x = padL + ((replayTime - tMin) / Math.max(0.1, tMax - tMin)) * plotW;

  ctx.save();
  ctx.strokeStyle = '#F59E0B';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(x, padT);
  ctx.lineTo(x, padT + plotH);
  ctx.stroke();
  ctx.fillStyle = '#F59E0B';
  ctx.beginPath();
  ctx.arc(x, padT + 3, 2.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawLiveDot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  color: string
) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.34;
  ctx.beginPath();
  ctx.arc(x, y, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.globalAlpha = 1;
  ctx.shadowColor = color;
  ctx.shadowBlur = 10;
  ctx.beginPath();
  ctx.arc(x, y, 2.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export const TelemetryCharts: React.FC<TelemetryChartsProps> = ({
  historyRef,
  markersRef,
  replayTimeRef,
  snapshot,
}) => {
  const labels = VEHICLE_LABELS[snapshot.vehicleMode];
  const isUAV = snapshot.vehicleMode === 'UAV';

  const batState: 'ok' | 'warn' | 'crit' =
    snapshot.power.voltage < snapshot.limits.critVoltRth
      ? 'crit'
      : snapshot.power.voltage < 22.2
        ? 'warn'
        : 'ok';

  const navState: 'ok' | 'warn' | 'crit' =
    snapshot.nav.confidence < 38 || snapshot.link.latencyMs > 320
      ? 'crit'
      : snapshot.nav.confidence < 75 || snapshot.link.latencyMs > 110
        ? 'warn'
        : 'ok';

  const vertDiff = Math.abs(snapshot.verticalPos - snapshot.targetVerticalPos);
  const vertState: 'ok' | 'warn' | 'crit' =
    snapshot.flightMode === 'SAFE_FAILSAFE'
      ? 'crit'
      : vertDiff > 3.0
        ? 'warn'
        : 'ok';

  return (
    <div className="charts-stack">
      {/* 1. Battery Bus: Electric Emerald / Cyan */}
      <RollingChartCard
        title="BATTERY BUS / SAG"
        microLabel="CH-01"
        badgeText={`Δ -${snapshot.power.sagVolts.toFixed(2)}V`}
        badgeState={batState}
        primaryValue={`${snapshot.power.voltage.toFixed(2)} V`}
        secondaryValue={`${snapshot.power.current.toFixed(1)}A • ${snapshot.power.soc.toFixed(0)}% • CAP ${Math.round(snapshot.power.thrustCapPct)}%`}
        historyRef={historyRef}
        markersRef={markersRef}
        replayTimeRef={replayTimeRef}
        depsKey={`bat-${snapshot.limits.critVoltRth}`}
        draw={(ctx, w, h, pts, markers, replayTime) => {
          const padL = 32;
          const padR = 8;
          const padT = 6;
          const padB = 8;
          const plotW = w - padL - padR;
          const plotH = h - padT - padB;
          const vMin = 17.5;
          const vMax = 26.0;
          const toY = (v: number) =>
            padT + (1 - Math.max(0, Math.min(1, (v - vMin) / (vMax - vMin)))) * plotH;

          const yCrit = toY(snapshot.limits.critVoltRth);
          ctx.fillStyle = 'rgba(255, 59, 48, 0.08)';
          ctx.fillRect(padL, yCrit, plotW, padT + plotH - yCrit);

          drawGrid(ctx, padL, padR, padT, padB, w, h, [0, 0.33, 0.66, 1]);
          drawEventMarkers(ctx, pts, markers, padL, padT, plotW, plotH);
          drawReplayCursor(ctx, pts, replayTime, padL, padT, plotW, plotH);

          ctx.font = '500 8.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#34D399';
          ctx.textAlign = 'right';
          for (const val of [18, 21, 24, 26]) {
            ctx.fillText(`${val}V`, padL - 4, toY(val) + 3);
          }

          ctx.save();
          ctx.setLineDash([4, 4]);
          const yWarn = toY(22.0);
          ctx.strokeStyle = 'rgba(245, 158, 11, 0.52)';
          ctx.beginPath();
          ctx.moveTo(padL, yWarn);
          ctx.lineTo(padL + plotW, yWarn);
          ctx.stroke();

          ctx.strokeStyle = 'rgba(255, 59, 48, 0.72)';
          ctx.beginPath();
          ctx.moveTo(padL, yCrit);
          ctx.lineTo(padL + plotW, yCrit);
          ctx.stroke();
          ctx.restore();

          if (pts.length < 2) return;

          const lineColor =
            batState === 'crit'
              ? '#FF3B30'
              : batState === 'warn'
                ? '#F59E0B'
                : '#10B981';

          const strokeGrad = ctx.createLinearGradient(padL, 0, padL + plotW, 0);
          if (batState === 'ok') {
            strokeGrad.addColorStop(0, '#06B6D4');
            strokeGrad.addColorStop(1, '#34D399');
          } else {
            strokeGrad.addColorStop(0, lineColor);
            strokeGrad.addColorStop(1, lineColor);
          }

          const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
          grad.addColorStop(
            0,
            batState === 'crit'
              ? 'rgba(255, 59, 48, 0.34)'
              : batState === 'warn'
                ? 'rgba(245, 158, 11, 0.28)'
                : 'rgba(16, 185, 129, 0.32)'
          );
          grad.addColorStop(1, 'rgba(6, 182, 212, 0.01)');

          ctx.save();
          ctx.shadowColor = lineColor;
          ctx.shadowBlur = 7;
          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toY(pt.voltage);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = strokeGrad;
          ctx.lineWidth = 2.1;
          ctx.stroke();
          ctx.restore();

          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toY(pt.voltage);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.lineTo(padL + plotW, padT + plotH);
          ctx.lineTo(padL, padT + plotH);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();

          const last = pts[pts.length - 1];
          drawLiveDot(ctx, padL + plotW, toY(last.voltage), lineColor);
        }}
      />

      {/* 2. Altitude / Depth: Solar Amber / Gold */}
      <RollingChartCard
        title={isUAV ? labels.verticalLabel : 'DEPTH (BSL) & PRESSURE'}
        microLabel="CH-02"
        badgeText={`TGT ${snapshot.targetVerticalPos.toFixed(1)}m`}
        badgeState={vertState}
        primaryValue={`${snapshot.verticalPos.toFixed(1)} m`}
        secondaryValue={
          isUAV
            ? `${snapshot.verticalVel >= 0 ? '+' : ''}${snapshot.verticalVel.toFixed(2)} m/s • ${snapshot.pressureKpa.toFixed(1)} kPa`
            : `${snapshot.pressureBar.toFixed(2)} bar • ${snapshot.verticalVel >= 0 ? '+' : ''}${snapshot.verticalVel.toFixed(2)} m/s`
        }
        historyRef={historyRef}
        markersRef={markersRef}
        replayTimeRef={replayTimeRef}
        depsKey={snapshot.vehicleMode}
        draw={(ctx, w, h, pts, markers, replayTime) => {
          const padL = 32;
          const padR = 8;
          const padT = 6;
          const padB = 8;
          const plotW = w - padL - padR;
          const plotH = h - padT - padB;

          const minY = 0;
          const maxY = isUAV ? 65 : 120;
          const toY = (val: number) => {
            const norm = Math.max(0, Math.min(1, (val - minY) / (maxY - minY)));
            return isUAV ? padT + (1 - norm) * plotH : padT + norm * plotH;
          };

          drawGrid(ctx, padL, padR, padT, padB, w, h, [0, 0.33, 0.66, 1]);
          drawEventMarkers(ctx, pts, markers, padL, padT, plotW, plotH);
          drawReplayCursor(ctx, pts, replayTime, padL, padT, plotW, plotH);

          ctx.font = '500 8.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#FBBF24';
          ctx.textAlign = 'right';
          const tickVals = isUAV ? [0, 20, 40, 60] : [0, 40, 80, 120];
          for (const val of tickVals) {
            ctx.fillText(`${val}m`, padL - 4, toY(val) + 3);
          }

          if (pts.length < 2) return;

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.45)';
          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toY(pt.verticalTarget);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.stroke();
          ctx.restore();

          const lineColor =
            snapshot.flightMode === 'SAFE_FAILSAFE'
              ? '#FF3B30'
              : isUAV
                ? '#FBBF24'
                : '#2DD4BF';

          ctx.save();
          ctx.shadowColor = lineColor;
          ctx.shadowBlur = 7;
          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toY(pt.verticalPos);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = 2.1;
          ctx.stroke();
          ctx.restore();

          const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
          grad.addColorStop(
            0,
            isUAV ? 'rgba(245, 158, 11, 0.3)' : 'rgba(45, 212, 191, 0.05)'
          );
          grad.addColorStop(
            1,
            isUAV ? 'rgba(245, 158, 11, 0.02)' : 'rgba(45, 212, 191, 0.28)'
          );
          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toY(pt.verticalPos);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.lineTo(padL + plotW, isUAV ? padT + plotH : padT);
          ctx.lineTo(padL, isUAV ? padT + plotH : padT);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();

          const last = pts[pts.length - 1];
          drawLiveDot(ctx, padL + plotW, toY(last.verticalPos), lineColor);
        }}
      />

      {/* 3. Confidence & Link Latency: Vivid Violet / Magenta */}
      <RollingChartCard
        title="CONFIDENCE / LINK LATENCY"
        microLabel="CH-03"
        badgeText={`${Math.round(snapshot.link.latencyMs)} ms`}
        badgeState={navState}
        primaryValue={`${snapshot.nav.confidence.toFixed(1)}% CONF`}
        secondaryValue={`LOSS ${snapshot.link.packetLossPct.toFixed(0)}% • ${snapshot.nav.primaryCount} ${snapshot.nav.primaryLabel} • ±${snapshot.nav.posUncertaintyM.toFixed(1)}m`}
        historyRef={historyRef}
        markersRef={markersRef}
        replayTimeRef={replayTimeRef}
        depsKey="conf"
        draw={(ctx, w, h, pts, markers, replayTime) => {
          const padL = 32;
          const padR = 30;
          const padT = 6;
          const padB = 8;
          const plotW = w - padL - padR;
          const plotH = h - padT - padB;

          const toConfY = (c: number) =>
            padT + (1 - Math.max(0, Math.min(1, c / 100))) * plotH;
          const toLatY = (ms: number) =>
            padT + (1 - Math.max(0, Math.min(1, ms / 500))) * plotH;

          const yMinConf = toConfY(40);
          ctx.fillStyle = 'rgba(244, 63, 94, 0.06)';
          ctx.fillRect(padL, yMinConf, plotW, padT + plotH - yMinConf);

          drawGrid(ctx, padL, padR, padT, padB, w, h, [0, 0.5, 1]);
          drawEventMarkers(ctx, pts, markers, padL, padT, plotW, plotH);
          drawReplayCursor(ctx, pts, replayTime, padL, padT, plotW, plotH);

          ctx.font = '500 8.5px "JetBrains Mono", monospace';
          ctx.fillStyle = '#C084FC';
          ctx.textAlign = 'right';
          for (const val of [0, 50, 100]) {
            ctx.fillText(`${val}%`, padL - 4, toConfY(val) + 3);
          }

          ctx.fillStyle = '#F472B6';
          ctx.textAlign = 'left';
          for (const ms of [0, 250, 500]) {
            ctx.fillText(`${ms}`, padL + plotW + 4, toLatY(ms) + 3);
          }

          ctx.save();
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = 'rgba(244, 63, 94, 0.52)';
          ctx.beginPath();
          ctx.moveTo(padL, yMinConf);
          ctx.lineTo(padL + plotW, yMinConf);
          ctx.stroke();
          ctx.restore();

          if (pts.length < 2) return;

          // Latency trace (vivid magenta)
          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toLatY(pt.latencyMs);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = '#EC4899';
          ctx.lineWidth = 1.6;
          ctx.stroke();

          // Confidence trace (vivid violet)
          const confColor = snapshot.nav.confidence < 40 ? '#FF3B30' : '#A855F7';
          ctx.save();
          ctx.shadowColor = confColor;
          ctx.shadowBlur = 7;
          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toConfY(pt.confidence);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.strokeStyle = confColor;
          ctx.lineWidth = 2.1;
          ctx.stroke();
          ctx.restore();

          const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
          grad.addColorStop(
            0,
            snapshot.nav.confidence < 40
              ? 'rgba(255, 59, 48, 0.25)'
              : 'rgba(168, 85, 247, 0.28)'
          );
          grad.addColorStop(1, 'rgba(168, 85, 247, 0.01)');
          ctx.beginPath();
          pts.forEach((pt, idx) => {
            const x = padL + (idx / (pts.length - 1)) * plotW;
            const y = toConfY(pt.confidence);
            if (idx === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          });
          ctx.lineTo(padL + plotW, padT + plotH);
          ctx.lineTo(padL, padT + plotH);
          ctx.closePath();
          ctx.fillStyle = grad;
          ctx.fill();

          const last = pts[pts.length - 1];
          drawLiveDot(ctx, padL + plotW, toConfY(last.confidence), confColor);
          drawLiveDot(ctx, padL + plotW, toLatY(last.latencyMs), '#EC4899');
        }}
      />
    </div>
  );
};
