/**
 * Phase 6 Match State Machine:
 * PLANE -> DROP -> PLAYING -> ENDED
 */

export const MATCH_STATES = {
  PLANE: 'PLANE',
  DROP: 'DROP',
  PLAYING: 'PLAYING',
  ENDED: 'ENDED',
};

export class MatchStateMachine {
  constructor() {
    /** @type {'PLANE' | 'DROP' | 'PLAYING' | 'ENDED'} */
    this.state = MATCH_STATES.PLANE;
    this.matchTime = 0;
  }

  reset() {
    this.state = MATCH_STATES.PLANE;
    this.matchTime = 0;
  }

  /**
   * @param {number} dt
   * @param {string} playerDropState
   * @param {boolean} isMatchEnded
   */
  update(dt, playerDropState, isMatchEnded) {
    if (this.state === MATCH_STATES.ENDED) return this.state;

    this.matchTime += dt;

    if (isMatchEnded) {
      this.state = MATCH_STATES.ENDED;
      return this.state;
    }

    if (playerDropState === 'in_plane') {
      this.state = MATCH_STATES.PLANE;
    } else if (playerDropState === 'freefall' || playerDropState === 'parachute') {
      this.state = MATCH_STATES.DROP;
    } else if (playerDropState === 'grounded') {
      this.state = MATCH_STATES.PLAYING;
    }

    return this.state;
  }

  endMatch() {
    this.state = MATCH_STATES.ENDED;
  }
}
