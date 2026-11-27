/**
 * Lightweight zero-allocation pub/sub event bus for decoupled SFX and match events.
 * Reserves future Phase event names for jump and crouch.
 */

export const GAME_EVENTS = Object.freeze({
  // Weapons & Combat
  WEAPON_FIRE: 'weapon:fire',
  WEAPON_EMPTY: 'weapon:empty',
  WEAPON_RELOAD_STAGE: 'weapon:reload_stage',
  WEAPON_SWITCH: 'weapon:switch',
  COMBAT_IMPACT: 'combat:impact',
  COMBAT_WHIZZ: 'combat:whizz',
  COMBAT_HIT_MARKER: 'combat:hit_marker',
  COMBAT_HURT: 'combat:hurt',
  COMBAT_ENEMY_HIT: 'combat:enemy_hit',
  COMBAT_DEATH: 'combat:death',
  GRENADE_PIN: 'grenade:pin',
  GRENADE_THROW: 'grenade:throw',
  GRENADE_BOUNCE: 'grenade:bounce',
  GRENADE_EXPLODE: 'grenade:explode',

  // Movement & Drop
  MOVE_FOOTSTEP: 'move:footstep',
  MOVE_LAND: 'move:land',
  DROP_JUMP: 'drop:jump',
  DROP_PARACHUTE_OPEN: 'drop:parachute_open',

  // Loot, Medkit, UI, Zone, Match
  LOOT_PICKUP: 'loot:pickup',
  MEDKIT_START: 'medkit:start',
  MEDKIT_STOP: 'medkit:stop',
  MEDKIT_FINISH: 'medkit:finish',
  UI_TAP: 'ui:tap',
  UI_TOGGLE: 'ui:toggle',
  UI_MENU_OPEN: 'ui:menu_open',
  UI_MENU_CLOSE: 'ui:menu_close',
  UI_KILL_CONFIRM: 'ui:kill_confirm',
  UI_COUNTDOWN_TICK: 'ui:countdown_tick',
  ZONE_WARNING: 'zone:warning',
  ZONE_DAMAGE: 'zone:damage',
  MATCH_VICTORY: 'match:victory',
  MATCH_ELIMINATED: 'match:eliminated',

  // Reserved event names for future phases (no listeners required yet)
  PLAYER_JUMP: 'player:jump',
  PLAYER_CROUCH: 'player:crouch',
});

export class EventBus {
  constructor() {
    /** @type {Map<string, Array<(payload?: any) => void>>} */
    this.listeners = new Map();
  }

  /**
   * @param {string} eventName
   * @param {(payload?: any) => void} handler
   * @returns {() => void}
   */
  on(eventName, handler) {
    if (typeof handler !== 'function') return () => {};
    let list = this.listeners.get(eventName);
    if (!list) {
      list = [];
      this.listeners.set(eventName, list);
    }
    if (!list.includes(handler)) {
      list.push(handler);
    }
    return () => this.off(eventName, handler);
  }

  /**
   * @param {string} eventName
   * @param {(payload?: any) => void} handler
   */
  off(eventName, handler) {
    const list = this.listeners.get(eventName);
    if (!list) return;
    const idx = list.indexOf(handler);
    if (idx !== -1) {
      list.splice(idx, 1);
    }
  }

  /**
   * Emits synchronously with zero allocations.
   * Callers in hot loops should pass reused static payload objects.
   * @param {string} eventName
   * @param {any} [payload]
   */
  emit(eventName, payload) {
    const list = this.listeners.get(eventName);
    if (!list || list.length === 0) return;
    for (let i = 0; i < list.length; i += 1) {
      list[i](payload);
    }
  }

  clear() {
    this.listeners.clear();
  }
}

export const gameEvents = new EventBus();
