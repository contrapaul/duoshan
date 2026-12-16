/** End-of-match overlay. Key handling is cleaned up with hideEndScreen. */
import { byScore } from '../sim/game';
import { SCORE } from '../sim/tuning';
import type { GameState, MatchEndReason } from '../sim/types';

/** winner: a team, or in free-for-all a player id (-1: a draw). */
export interface MatchEndInfo { winner: number; reason: MatchEndReason }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const REASON_TEXT = { rounds: 'First to 4 rounds', time: 'Time ran out', sudden_death: 'Sudden death', captures: 'First to 3 captures', last_stand: 'Nobody left standing' } as const;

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
  const ffa = state.mode === 'ffa';
  const won = winner === (ffa ? local : myTeam);
  $('end-title').textContent = won ? 'You win the match' : ffa && winner < 0 ? 'Draw' : ffa ? `${state.players[winner]!.name} wins the match` : 'Match lost';
  const last = reason === 'last_stand' ? state.players.find((p) => p.life !== 'out' || p.reviveT > 0) : undefined;
  $('end-reason').textContent = last ? `Last one standing: ${last.id === local ? 'You' : last.name} (+${SCORE.lastStand})` : REASON_TEXT[reason];
  $('end-score').textContent = ffa ? 'Highest score wins' : `${state.mode === 'ctf' ? 'Captures' : 'Rounds'}: YOUR TEAM ${state.score[myTeam]} - ${state.score[myTeam === 0 ? 1 : 0] ?? 0} OPPONENTS`;
  const teamLabel = (t: 0 | 1) => (t === 0 ? 'Blue' : 'Red');
  const rows = (ffa ? [...state.players].sort(byScore) : state.players).map((p) => {
    const out = p.life === 'out';
    return `<tr class="${p.id === local ? 'me' : ''} ${out ? 'dim' : ''}">
      <td class="name">${p.id === local ? 'You' : p.name}</td>
      ${ffa ? '' : `<td>${teamLabel(p.team)}</td>`}
      <td>${p.kos}</td><td>${p.catches}</td><td>${p.blocks}</td><td><b>${p.score}</b></td>
    </tr>`;
  }).join('');
  $('end-table').innerHTML = `<table><tr><th>Player</th>${ffa ? '' : '<th>Team</th>'}<th>KOs</th><th>Catches</th><th>Blocks</th><th>Score</th></tr>${rows}</table>`;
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
