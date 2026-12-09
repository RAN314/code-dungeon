import type { GameState, LogEntry } from './types';

export function pushLog(state: GameState, kind: LogEntry['kind'], text: string): void {
  const clean = text.replace(/\s+/g, ' ').replace(/ · · /g, ' · ').trim();
  if (!clean) return;
  state.logSeq += 1;
  state.log.push({ id: state.logSeq, ts: Date.now(), kind, text: clean });
  if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
}
