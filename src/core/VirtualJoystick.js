/**
 * Multi-touch-safe virtual thumbstick for mobile landscape and desktop testing.
 * Uses Pointer Events with pointer capture so dragging outside the base stays responsive.
 */
export class VirtualJoystick {
  /**
   * @param {HTMLElement} container - HUD layer element
   * @param {object} [options]
   * @param {number} [options.maxRadius=38] - Maximum knob travel in pixels
   * @param {number} [options.deadzone=0.08] - Normalized deadzone threshold
   */
  constructor(container, { maxRadius = 38, deadzone = 0.08 } = {}) {
    this.maxRadius = maxRadius;
    this.deadzone = deadzone;

    this.activePointerId = null;
    this.centerX = 0;
    this.centerY = 0;
    this.valueX = 0;
    this.valueY = 0;

    // Build DOM structure
    this.zoneEl = document.createElement('div');
    this.zoneEl.className = 'joystick-zone';
    this.zoneEl.setAttribute('aria-label', 'Movement Joystick');

    this.baseEl = document.createElement('div');
    this.baseEl.className = 'joystick-base';

    this.knobEl = document.createElement('div');
    this.knobEl.className = 'joystick-knob';

    this.baseEl.appendChild(this.knobEl);
    this.zoneEl.appendChild(this.baseEl);
    container.appendChild(this.zoneEl);

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);

    this.zoneEl.addEventListener('pointerdown', this._onPointerDown);
    this.zoneEl.addEventListener('pointermove', this._onPointerMove);
    this.zoneEl.addEventListener('pointerup', this._onPointerUp);
    this.zoneEl.addEventListener('pointercancel', this._onPointerUp);
  }

  /** @param {PointerEvent} event */
  _handlePointerDown(event) {
    if (this.activePointerId !== null) return;
    event.preventDefault();

    this.activePointerId = event.pointerId;
    this.zoneEl.setPointerCapture(event.pointerId);
    this.zoneEl.classList.add('is-active');

    const rect = this.baseEl.getBoundingClientRect();
    this.centerX = rect.left + rect.width * 0.5;
    this.centerY = rect.top + rect.height * 0.5;
    if (rect.width > 0) {
      this.maxRadius = rect.width * 0.36;
    }

    this._updateFromPointer(event.clientX, event.clientY);
  }

  /** @param {PointerEvent} event */
  _handlePointerMove(event) {
    if (event.pointerId !== this.activePointerId) return;
    event.preventDefault();
    this._updateFromPointer(event.clientX, event.clientY);
  }

  /** @param {PointerEvent} event */
  _handlePointerUp(event) {
    if (event.pointerId !== this.activePointerId) return;
    if (this.zoneEl.hasPointerCapture(event.pointerId)) {
      this.zoneEl.releasePointerCapture(event.pointerId);
    }
    this.reset();
  }

  /**
   * @param {number} clientX
   * @param {number} clientY
   */
  _updateFromPointer(clientX, clientY) {
    const dx = clientX - this.centerX;
    const dy = clientY - this.centerY;
    const dist = Math.hypot(dx, dy);

    const clampedDist = Math.min(dist, this.maxRadius);
    const angle = dist > 0 ? Math.atan2(dy, dx) : 0;

    const offsetX = Math.cos(angle) * clampedDist;
    const offsetY = Math.sin(angle) * clampedDist;

    // Compositor-only transform for smooth mobile performance
    this.knobEl.style.transform = `translate3d(${offsetX.toFixed(1)}px, ${offsetY.toFixed(1)}px, 0)`;

    const normMag = clampedDist / this.maxRadius;
    if (normMag < this.deadzone) {
      this.valueX = 0;
      this.valueY = 0;
      return;
    }

    const rescaled = (normMag - this.deadzone) / (1 - this.deadzone);
    this.valueX = (offsetX / (clampedDist || 1)) * rescaled;
    this.valueY = (offsetY / (clampedDist || 1)) * rescaled;
  }

  /** Reset joystick to center. */
  reset() {
    this.activePointerId = null;
    this.valueX = 0;
    this.valueY = 0;
    this.zoneEl.classList.remove('is-active');
    this.knobEl.style.transform = 'translate3d(0, 0, 0)';
  }

  /**
   * Populate an output object with current joystick axes in [-1, 1].
   * @param {{ x: number, y: number }} out
   */
  getAxes(out) {
    out.x = this.valueX;
    out.y = this.valueY;
    return out;
  }

  dispose() {
    this.zoneEl.removeEventListener('pointerdown', this._onPointerDown);
    this.zoneEl.removeEventListener('pointermove', this._onPointerMove);
    this.zoneEl.removeEventListener('pointerup', this._onPointerUp);
    this.zoneEl.removeEventListener('pointercancel', this._onPointerUp);
    this.zoneEl.remove();
  }
}
