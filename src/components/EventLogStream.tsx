import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import { LogEvent } from '../types/telemetry';

interface EventLogStreamProps {
  logs: LogEvent[];
  onClear: () => void;
}

function formatClock(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const msPart = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${msPart}`;
}

export const EventLogStream: React.FC<EventLogStreamProps> = ({
  logs,
  onClear,
}) => {
  const [filterWarnOnly, setFilterWarnOnly] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const visibleLogs = filterWarnOnly
    ? logs.filter((l) => l.severity !== 'INFO')
    : logs;

  return (
    <div className={`panel glass-panel log-panel ${collapsed ? 'log-collapsed' : ''}`}>
      <div className="panel-header">
        <div className="panel-title-group">
          <span className="status-led" data-state="ok" />
          <span className="panel-title">FSM &amp; EVENT LOG</span>
          <span className="micro-tag mono">LOG.FSM</span>
          <span className="panel-sub mono">{logs.length}</span>
        </div>
        <div className="log-controls">
          <button
            type="button"
            className={`btn-ghost-xs mono ${filterWarnOnly ? 'btn-active-warn' : ''}`}
            onClick={() => setFilterWarnOnly((v) => !v)}
          >
            {filterWarnOnly ? 'WARN+' : 'ALL'}
          </button>
          <button
            type="button"
            className="btn-ghost-xs mono"
            onClick={onClear}
            title="Clear event log"
          >
            <Trash2 size={10} />
          </button>
          <button
            type="button"
            className="btn-ghost-xs mono"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand log' : 'Collapse log'}
          >
            {collapsed ? <ChevronDown size={11} /> : <ChevronUp size={11} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="log-scroll mono">
          {visibleLogs.length === 0 ? (
            <div className="log-empty">No telemetry events matching filter.</div>
          ) : (
            visibleLogs.map((evt) => (
              <div
                key={evt.id}
                className={`log-line log-${evt.severity.toLowerCase()}`}
              >
                <span className="log-time">{formatClock(evt.timestampMs)}</span>
                <span className={`log-sev sev-${evt.severity.toLowerCase()}`}>
                  {evt.severity}
                </span>
                <span className="log-src">[{evt.source}]</span>
                <span className="log-msg">{evt.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
