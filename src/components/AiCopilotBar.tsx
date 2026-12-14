import React, { useState } from 'react';
import { Cpu } from 'lucide-react';
import { avionicsAudio } from '../audio/avionicsAudio';
import { TelemetrySnapshot } from '../types/telemetry';

interface AiCopilotBarProps {
  snapshot: TelemetrySnapshot;
  onExecuteCommand: (cmd: string) => void;
}

export const AiCopilotBar: React.FC<AiCopilotBarProps> = ({
  snapshot,
  onExecuteCommand,
}) => {
  const [input, setInput] = useState('');

  const submitCommand = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim()) return;
    avionicsAudio.playClick();
    onExecuteCommand(input);
    setInput('');
  };

  const quickChips: Array<{ label: string; cmd: string; active: boolean; crit?: boolean }> = [
    {
      label: 'SWARM PERIMETER',
      cmd: 'SWARM PERIMETER',
      active: snapshot.swarmMode === 'SWARM_X3',
    },
    {
      label: 'M2 MOTOR LOSS',
      cmd: 'M2 MOTOR LOSS',
      active: snapshot.m2MotorLoss,
      crit: true,
    },
    {
      label: 'STEALTH 15M',
      cmd: 'STEALTH 15M',
      active: snapshot.stealthMode,
    },
    {
      label: 'FULL DIAGNOSTICS',
      cmd: 'FULL DIAGNOSTICS',
      active: snapshot.diagnosticsActive,
    },
  ];

  return (
    <div className="ai-copilot-bar glass-panel mono">
      <form className="ai-input-wrap" onSubmit={submitCommand}>
        <Cpu size={12} className="ai-icon" />
        <input
          type="text"
          className="ai-input mono"
          placeholder="> Issue tactical command..."
          value={input}
          onChange={(e) => setInput(e.target.value)}
        />
      </form>

      <div className="ai-chips">
        {quickChips.map((c) => (
          <button
            key={c.cmd}
            type="button"
            className={`ai-chip ${c.active ? (c.crit ? 'active-crit' : 'active') : ''}`}
            onClick={() => {
              avionicsAudio.playClick();
              onExecuteCommand(c.cmd);
            }}
          >
            {c.label}
          </button>
        ))}
      </div>
    </div>
  );
};
