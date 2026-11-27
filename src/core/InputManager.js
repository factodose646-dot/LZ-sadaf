/**
 * Unified input layer combining keyboard (WASD / Arrow keys)
 * and the on-screen virtual joystick into a single normalized movement vector.
 */
export class InputManager {
  /**
   * @param {import('./VirtualJoystick.js').VirtualJoystick} joystick
   */
  constructor(joystick) {
    this.joystick = joystick;
    this.keys = new Set();

    // Reusable scratch object to avoid per-frame allocations
    this._joyAxes = { x: 0, y: 0 };

    this._onKeyDown = (event) => {
      this.keys.add(event.code);
    };

    this._onKeyUp = (event) => {
      this.keys.delete(event.code);
    };

    this._onBlur = () => {
      this.keys.clear();
      this.joystick.reset();
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  /**
   * Writes world-plane movement vector (x, z) with magnitude <= 1,
   * transforming screen directions relative to the Behind camera yaw.
   * @param {{ x: number, z: number }} out
   * @param {number} [cameraYaw=Math.PI]
   */
  getMovement(out, cameraYaw = Math.PI) {
    const safeYaw = Number.isFinite(cameraYaw) ? cameraYaw : Math.PI;
    let keyX = 0;
    let keyZ = 0;

    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) keyX -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) keyX += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) keyZ -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) keyZ += 1;

    this.joystick.getAxes(this._joyAxes);

    let sx = keyX + this._joyAxes.x;
    let sy = keyZ + this._joyAxes.y;

    const lenSq = sx * sx + sy * sy;
    if (lenSq > 1) {
      const invLen = 1 / Math.sqrt(lenSq);
      sx *= invLen;
      sy *= invLen;
    }

    if (Math.abs(safeYaw - Math.PI) < 0.001) {
      out.x = sx;
      out.z = sy;
      return out;
    }

    const fwdX = Math.sin(safeYaw);
    const fwdZ = Math.cos(safeYaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const forwardInput = -sy;

    out.x = sx * rightX + forwardInput * fwdX;
    out.z = sx * rightZ + forwardInput * fwdZ;
    return out;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
  }
}
