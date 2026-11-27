/**
 * Fixed-timestep game loop with clean update(dt) / render() separation,
 * FPS measurement, and software-WebGL frame pacing support.
 */
export class GameLoop {
  /**
   * @param {object} options
   * @param {(dt: number) => void} options.onUpdate - Fixed-step simulation callback
   * @param {(frameDt: number) => void} [options.onPostUpdate] - Once-per-frame UI/HUD sync callback
   * @param {(alpha: number) => void} options.onRender - Render callback
   * @param {(fps: number) => void} [options.onFps] - Smoothed FPS callback
   * @param {THREE.WebGLRenderer} options.renderer
   * @param {boolean} [options.isSoftwareGl=false]
   * @param {number} [options.fixedStep=1/60]
   */
  constructor({
    onUpdate,
    onPostUpdate,
    onRender,
    onFps,
    renderer,
    isSoftwareGl = false,
    fixedStep = 1 / 60,
  }) {
    this.onUpdate = onUpdate;
    this.onPostUpdate = onPostUpdate;
    this.onRender = onRender;
    this.onFps = onFps;
    this.renderer = renderer;
    this.isSoftwareGl = isSoftwareGl;
    this.fixedStep = fixedStep;

    this.maxFrameDelta = 0.1; // Prevents spiral of death after tab switches
    this.accumulator = 0;
    this.lastTime = 0;
    this.running = false;
    this.frameId = 0;

    // FPS tracking window
    this.fpsFrames = 0;
    this.fpsElapsed = 0;
    this.smoothedFps = 0;

    this._tick = this._tick.bind(this);
    this._onVisibilityChange = this._handleVisibilityChange.bind(this);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    this.accumulator = 0;
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    this.frameId = requestAnimationFrame(this._tick);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    document.removeEventListener('visibilitychange', this._onVisibilityChange);
  }

  resetFps() {
    this.fpsFrames = 0;
    this.fpsElapsed = 0;
    this.smoothedFps = 0;
  }

  _handleVisibilityChange() {
    if (!document.hidden) {
      this.lastTime = performance.now();
      this.accumulator = 0;
    }
  }

  /**
   * Software-WebGL pacing: waits for GPU fence sync completion before scheduling
   * the next frame so CPU-bound rasterizers do not starve page rendering.
   * @param {() => void} callback
   */
  _afterDraw(callback) {
    const gl = /** @type {WebGL2RenderingContext} */ (this.renderer.getContext());
    const sync = gl?.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    if (sync) {
      gl.flush();
      const poll = () => {
        if (!this.running) {
          gl.deleteSync(sync);
          return;
        }
        const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (status === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          this.frameId = window.setTimeout(() => this.frameId = requestAnimationFrame(callback), 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.frameId = window.setTimeout(() => requestAnimationFrame(callback), 80);
    }
  }

  /** @param {number} now */
  _tick(now) {
    if (!this.running) return;

    const rawDelta = Math.min((now - this.lastTime) / 1000, this.maxFrameDelta);
    this.lastTime = now;

    // Update smoothed average FPS every 0.75s so the readout stays steady
    this.fpsFrames += 1;
    this.fpsElapsed += rawDelta;
    if (this.fpsElapsed >= 0.75 && this.onFps) {
      const instantFps = this.fpsFrames / this.fpsElapsed;
      this.smoothedFps =
        this.smoothedFps === 0 ? instantFps : this.smoothedFps * 0.6 + instantFps * 0.4;
      this.onFps(Math.round(this.smoothedFps));
      this.fpsFrames = 0;
      this.fpsElapsed = 0;
    }

    // Fixed-timestep simulation step(s) capped to 3 substeps to avoid spiral-of-death
    this.accumulator += rawDelta;
    let subSteps = 0;
    while (this.accumulator >= this.fixedStep && subSteps < 3) {
      this.onUpdate(this.fixedStep);
      this.accumulator -= this.fixedStep;
      subSteps += 1;
    }
    if (this.accumulator >= this.fixedStep) {
      this.accumulator %= this.fixedStep;
    }

    this.onPostUpdate?.(rawDelta);

    const alpha = this.accumulator / this.fixedStep;
    this.onRender(alpha);

    if (this.isSoftwareGl) {
      this._afterDraw(this._tick);
    } else {
      this.frameId = requestAnimationFrame(this._tick);
    }
  }
}
