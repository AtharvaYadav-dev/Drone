import React from 'react';
import { Download, Pause, Play, Radio } from 'lucide-react';
import { avionicsAudio } from '../audio/avionicsAudio';
import { BlackboxFrame } from '../types/telemetry';

interface BlackboxBarProps {
  frames: BlackboxFrame[];
  replayIdx: number | null; // null = LIVE
  isPaused: boolean;
  onScrub: (idx: number) => void;
  onTogglePlay: () => void;
  onReturnToLive: () => void;
  onExportLog: () => void;
}

export const BlackboxBar: React.FC<BlackboxBarProps> = ({
  frames,
  replayIdx,
  isPaused,
  onScrub,
  onTogglePlay,
  onReturnToLive,
  onExportLog,
}) => {
  const total = frames.length;
  const isLive = replayIdx === null && !isPaused;
  const currentIdx = replayIdx !== null ? replayIdx : Math.max(0, total - 1);

  const latestT = total > 0 ? frames[total - 1].t : 0;
  const currentT = total > 0 && frames[currentIdx] ? frames[currentIdx].t : latestT;
  const deltaSec = Math.max(0, latestT - currentT);

  return (
    <div className="blackbox-bar glass-panel mono">
      <div className="bb-left">
        <span className={`bb-live-pill ${isLive ? 'is-live' : 'is-replay'}`}>
          <span className="bb-dot" />
          <span>{isLive ? 'BLACKBOX LIVE' : 'REPLAY'}</span>
        </span>

        <button
          type="button"
          className="bb-icon-btn"
          onClick={() => {
            avionicsAudio.playClick();
            onTogglePlay();
          }}
          title={isPaused || replayIdx !== null ? 'Resume playback' : 'Pause & inspect'}
        >
          {isPaused ? <Play size={11} /> : <Pause size={11} />}
        </button>
      </div>

      <div className="bb-scrubber-wrap">
        <span className="bb-time-tag">
          {total > 1 ? `-${((total - 1) * 0.1).toFixed(0)}s` : '0s'}
        </span>
        <div className="bb-track-container">
          <input
            type="range"
            min={0}
            max={Math.max(0, total - 1)}
            value={currentIdx}
            aria-label="Blackbox flight replay timeline"
            className="bb-slider"
            onChange={(e) => onScrub(Number(e.target.value))}
          />
        </div>
        <span className="bb-offset-tag">
          {isLive ? 'LIVE' : `-${deltaSec.toFixed(1)}s`}
        </span>
      </div>

      <div className="bb-right">
        {(replayIdx !== null || isPaused) && (
          <button
            type="button"
            className="bb-return-btn"
            onClick={() => {
              avionicsAudio.playClick();
              onReturnToLive();
            }}
          >
            <Radio size={10} />
            <span>RETURN TO LIVE</span>
          </button>
        )}
        <button
          type="button"
          className="bb-export-btn"
          onClick={() => {
            avionicsAudio.playClick();
            onExportLog();
          }}
          title="Download 30s Blackbox & Event Log JSON"
        >
          <Download size={10} />
          <span>EXPORT LOG</span>
        </button>
      </div>
    </div>
  );
};
