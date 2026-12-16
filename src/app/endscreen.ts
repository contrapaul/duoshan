/** End-of-match overlay. Key handling is cleaned up with hideEndScreen. */
import type { GameState, Team } from '../sim/types';

export interface MatchEndInfo { winner: Team; reason: 'rounds' | 'time' | 'sudden_death' }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const REASON_TEXT = { rounds: 'First to 4 rounds', time: 'Time ran out', sudden_death: 'Sudden death' } as const;

let cleanup: (() => void) | undefined;

export function hideEndScreen(): void {
  cleanup?.();
  cleanup = undefined;
  $('endscreen').classList.add('hidden');
}

export function showEndScreen(opts: {
  state: GameState;
  local: number;
  online: boolean;
  matchEnd?: MatchEndInfo;
  onPlayAgain: () => void;
  onMenu: () => void;
}): void {
  hideEndScreen();
  const { state, local, online } = opts;
  const myTeam = state.players[local]?.team ?? 0;
  const winner = opts.matchEnd?.winner ?? (state.score[myTeam]! > state.score[myTeam === 0 ? 1 : 0]! ? myTeam : (1 - myTeam) as 0 | 1);
  const reason = opts.matchEnd?.reason ?? 'rounds';
  document.exitPointerLock();
  $('pause').classList.add('hidden');
  $('end-title').textContent = winner === myTeam ? 'You win the match' : 'Match lost';
  $('end-reason').textContent = REASON_TEXT[reason];
  $('end-score').textContent = `Rounds: YOUR TEAM ${state.score[myTeam]} - ${state.score[myTeam === 0 ? 1 : 0] ?? 0} OPPONENTS`;
  const teamLabel = (t: 0 | 1) => (t === 0 ? 'Blue' : 'Red');
  const rows = state.players.map((p) => {
    const out = p.life === 'out';
    return `<tr class="${p.id === local ? 'me' : ''} ${out ? 'dim' : ''}">
      <td class="name">${p.id === local ? 'You' : p.name}</td>
      <td>${teamLabel(p.team)}</td>
      <td>${p.kos}</td><td>${p.catches}</td><td>${p.blocks}</td><td><b>${p.score}</b></td>
    </tr>`;
  }).join('');
  $('end-table').innerHTML = `<table><tr><th>Player</th><th>Team</th><th>KOs</th><th>Catches</th><th>Blocks</th><th>Score</th></tr>${rows}</table>`;
  const again = $<HTMLButtonElement>('play-again');
  again.classList.toggle('hidden', online);
  again.onclick = () => { hideEndScreen(); opts.onPlayAgain(); };
  $<HTMLButtonElement>('end-menu').onclick = () => { hideEndScreen(); opts.onMenu(); };
  const keyHandler = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !online) { hideEndScreen(); opts.onPlayAgain(); }
    else if (e.key === 'Escape') { hideEndScreen(); opts.onMenu(); }
  };
  window.addEventListener('keydown', keyHandler);
  cleanup = () => window.removeEventListener('keydown', keyHandler);
  // Put the Menu button in focus so keyboard users can Tab to it.
  (online ? $<HTMLButtonElement>('end-menu') : $<HTMLButtonElement>('play-again')).focus();
  $('endscreen').classList.remove('hidden');
}
