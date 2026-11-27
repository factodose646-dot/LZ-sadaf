import * as THREE from 'three';
import { SCOPES } from '../data/weapons.js';
import { DEG_TO_RAD, clamp, damp, dampAngle } from '../utils/math.js';
import { MAP_CONFIG } from '../world/mapData.js';
import { getTerrainHeight } from '../world/terrain.js';

const MIN_BLOCKED_CAMERA_DISTANCE = 1.25;
const MIN_TERRAIN_CLEARANCE = 1.4;
const AUTO_RECENTER_DELAY = 3.0;
const BASE_YAW_RAD_PER_PX = 0.0052;
const BASE_PITCH_DEG_PER_PX = 0.24;
const MAX_DRAG_STEP_PX = 240;

const CAMERA_SPECS = {
  in_plane: {
    fov: 58,
    defaultPitchDeg: 28,
    minPitchDeg: -14,
    maxPitchDeg: 72,
    distance: 21.5,
    minDist: 14.0,
    lookHeight: 0.6,
    shoulderOffset: 0,
    forwardLead: 0,
  },
  freefall: {
    fov: 58,
    defaultPitchDeg: 26,
    minPitchDeg: -18,
    maxPitchDeg: 72,
    distance: 10.2,
    minDist: 4.5,
    lookHeight: 1.5,
    shoulderOffset: 0,
    forwardLead: 0,
  },
  parachute: {
    fov: 58,
    defaultPitchDeg: 22,
    minPitchDeg: -18,
    maxPitchDeg: 72,
    distance: 9.6,
    minDist: 4.5,
    lookHeight: 2.4,
    shoulderOffset: 0,
    forwardLead: 0,
  },
  grounded: {
    fov: 58,
    defaultPitchDeg: 16,
    minPitchDeg: -20,
    maxPitchDeg: 50,
    distance: 6.8, // Over-the-shoulder view framing backpack, slung weapon, and held gun
    minDist: 3.0,
    lookHeight: 1.72,
    shoulderOffset: 0.82,
    forwardLead: 2.2,
  },
};

function safeDamp(current, target, lambda, dt, fallback) {
  if (!Number.isFinite(current) || !Number.isFinite(target) || !Number.isFinite(dt)) {
    return fallback;
  }
  const next = damp(current, target, lambda, dt);
  return Number.isFinite(next) ? next : fallback;
}

function safeDampAngle(current, target, lambda, dt, fallback) {
  if (!Number.isFinite(current) || !Number.isFinite(target) || !Number.isFinite(dt)) {
    return fallback;
  }
  const next = dampAngle(current, target, lambda, dt);
  return Number.isFinite(next) ? next : fallback;
}

function wrapAngleRad(angle) {
  let a = (angle + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/**
 * Behind-only 3D over-the-shoulder camera with full 360° touch free-look in plane,
 * freefall, parachute, and ground; smooth touchdown blend (~0.6s);
 * and building/terrain/water anti-clipping.
 */
export class CameraController {
  /**
   * @param {object} [options]
   * @param {number} [options.followSpeed=11.5]
   */
  constructor({ followSpeed = 11.5 } = {}) {
    const initial = CAMERA_SPECS.in_plane;
    this.followSpeed = followSpeed;
    this.camera = new THREE.PerspectiveCamera(initial.fov, 16 / 9, 0.35, 520);
    this.aspect = 16 / 9;

    this.dropState = 'in_plane';
    this._prevAppliedDropState = 'in_plane';
    this.collision = null;
    this.buildings = null;
    this.hasWater = true;
    this.waterLevel = MAP_CONFIG.waterLevel;
    this.defaultGroundY = 1.5;

    // Blended camera parameters
    this.curFov = initial.fov;
    this.curPitchDeg = initial.defaultPitchDeg;
    this.curBaseDistance = initial.distance;
    this.curLookHeight = initial.lookHeight;
    this.curShoulder = initial.shoulderOffset;
    this.curForwardLead = initial.forwardLead;
    this.curYaw = Math.PI; // Math.PI looks toward -Z (north)
    this.targetFollowYaw = Math.PI;
    this.clipFactor = 1.0;

    // Free-look state & settings
    this.behindTargetYaw = Math.PI;
    this.behindTargetPitchDeg = initial.defaultPitchDeg;
    this._landingBlendTimer = 0;
    this.lookSensitivity = 1.0;
    this.invertY = false;
    this.autoReCenter = false;
    this._viewportLookActive = false;
    this._fireLookActive = false;
    this.lookIdleTimer = 0;

    // Magnified Scope state ('2x' | '4x' | null) & smooth FPS blend (0..1)
    this.activeScopeId = null;
    this.scopeSensScale = 1.0;
    this.scopeBlend = 0;

    // Pre-allocated state vectors & raycaster (zero GC in update loop)
    this.currentTarget = new THREE.Vector3(0, 0, 0);
    this.lookAtPoint = new THREE.Vector3(0, initial.lookHeight, 0);
    this._raycaster = new THREE.Raycaster();
    this._rayOrigin = new THREE.Vector3();
    this._rayDir = new THREE.Vector3();
    this._rayHits = [];
    this.shakeTrauma = 0;
    this.shakeTime = 0;
  }

  /** @param {string} dropState */
  setDropState(dropState) {
    this.dropState = dropState || 'grounded';
    if (this.dropState !== 'grounded') {
      this.activeScopeId = null;
      this.scopeSensScale = 1.0;
      this.scopeBlend = 0;
    }
  }

  /**
   * Sets active gun scope magnification ('2x', '4x', or null for normal camera).
   * @param {'2x' | '4x' | null} scopeId
   */
  setScopeZoom(scopeId) {
    const def = scopeId && this.dropState === 'grounded' ? SCOPES[scopeId] || null : null;
    this.activeScopeId = def ? def.id : null;
    this.scopeSensScale = def ? def.sensitivityScale : 1.0;
  }

  /**
   * True while the camera is in first-person scope view or still close enough that
   * third-person player body meshes would clip the lens.
   */
  shouldHidePlayerBody() {
    if (this.dropState !== 'grounded') return false;
    return Boolean(this.activeScopeId) || this.scopeBlend > 0.38 || this.curBaseDistance < 1.35;
  }

  /** @param {object | null} mapConfig */
  setMapConfig(mapConfig) {
    if (!mapConfig) return;
    this.hasWater = mapConfig.hasWater !== false;
    this.waterLevel = typeof mapConfig.waterLevel === 'number' ? mapConfig.waterLevel : MAP_CONFIG.waterLevel;
    this.defaultGroundY = typeof mapConfig.defaultGroundY === 'number' ? mapConfig.defaultGroundY : 1.5;
  }

  /** @param {number} far */
  setFar(far) {
    if (Number.isFinite(far) && far > 40 && Math.abs(this.camera.far - far) > 1) {
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  /** @param {import('../world/collision.js').CollisionSystem | null} collision */
  setCollision(collision) {
    this.collision = collision;
  }

  /** @param {ReturnType<import('../world/buildings.js').createBuildings> | null} buildings */
  setBuildings(buildings) {
    this.buildings = buildings;
  }

  /**
   * Updates free-look tuning settings.
   * @param {{ lookSensitivity?: number, invertY?: boolean, autoReCenter?: boolean }} [settings]
   */
  applyLookSettings(settings) {
    if (!settings) return;
    if (typeof settings.lookSensitivity === 'number' && Number.isFinite(settings.lookSensitivity)) {
      this.lookSensitivity = clamp(settings.lookSensitivity, 0.3, 2.5);
    }
    if (typeof settings.invertY === 'boolean') {
      this.invertY = settings.invertY;
    }
    if (typeof settings.autoReCenter === 'boolean') {
      this.autoReCenter = settings.autoReCenter;
    }
  }

  /**
   * Tracks active drag source ('viewport' or 'fire') so neither cancels the other.
   * @param {'viewport' | 'fire'} source
   * @param {boolean} active
   */
  setLookDragging(source, active) {
    const flag = Boolean(active);
    if (source === 'viewport') {
      this._viewportLookActive = flag;
    } else if (source === 'fire') {
      this._fireLookActive = flag;
    }
    if (flag) {
      this.lookIdleTimer = 0;
      if (this.dropState === 'grounded') {
        this._landingBlendTimer = 0;
      }
    }
  }

  isLookDragging() {
    return this._viewportLookActive || this._fireLookActive;
  }

  /**
   * Applies screen-space drag delta (pixels) to free-look yaw & pitch in all gameplay phases.
   * Ignores NaN/Infinity inputs.
   * @param {number} dxPx
   * @param {number} dyPx
   */
  applyLookDelta(dxPx, dyPx) {
    if (!Number.isFinite(dxPx) || !Number.isFinite(dyPx)) return;

    const clampedDx = clamp(dxPx, -MAX_DRAG_STEP_PX, MAX_DRAG_STEP_PX);
    const clampedDy = clamp(dyPx, -MAX_DRAG_STEP_PX, MAX_DRAG_STEP_PX);
    if (clampedDx === 0 && clampedDy === 0) return;

    const spec = CAMERA_SPECS[this.dropState] || CAMERA_SPECS.grounded;
    const isScoped = this.dropState === 'grounded' && Boolean(this.activeScopeId);
    const minPitch = isScoped ? -32 : spec.minPitchDeg;
    const maxPitch = isScoped ? 46 : spec.maxPitchDeg;
    const sens = this.lookSensitivity * this.scopeSensScale;
    const ySign = this.invertY ? -1 : 1;

    const nextYaw = wrapAngleRad(this.behindTargetYaw - clampedDx * BASE_YAW_RAD_PER_PX * sens);
    const nextPitch = clamp(
      this.behindTargetPitchDeg + clampedDy * BASE_PITCH_DEG_PER_PX * sens * ySign,
      minPitch,
      maxPitch
    );

    if (Number.isFinite(nextYaw)) {
      this.behindTargetYaw = nextYaw;
    }
    if (Number.isFinite(nextPitch)) {
      this.behindTargetPitchDeg = nextPitch;
    }
    this.lookIdleTimer = 0;
    if (this.dropState === 'grounded') {
      this._landingBlendTimer = 0;
    }
  }

  /**
   * Provides character/plane facing yaw for Auto Re-center and touchdown alignment.
   * @param {number} yaw
   * @param {boolean} [allowFollow=true]
   */
  setFollowYaw(yaw, allowFollow = true) {
    if (allowFollow && Number.isFinite(yaw)) {
      this.targetFollowYaw = yaw;
    }
  }

  getCameraYaw() {
    return Number.isFinite(this.curYaw) ? this.curYaw : Math.PI;
  }

  /**
   * Adds camera shake impulse (0..1) from explosions or hits.
   * @param {number} amount
   */
  addShake(amount) {
    if (Number.isFinite(amount)) {
      this.shakeTrauma = Math.min(1, Math.max(0, this.shakeTrauma + amount));
    }
  }

  /**
   * Updates aspect ratio safely (ignores zero/NaN dimensions during layout transitions).
   * @param {number} aspect
   */
  setAspect(aspect) {
    if (!Number.isFinite(aspect) || aspect <= 0.01) return;
    this.aspect = aspect;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Resets all camera state directly to safe Behind framing around targetPosition.
   * @param {THREE.Vector3} [targetPosition]
   */
  resetCamera(targetPosition) {
    const spec = CAMERA_SPECS[this.dropState] || CAMERA_SPECS.grounded;
    const alignYaw = Number.isFinite(this.targetFollowYaw) ? this.targetFollowYaw : Math.PI;

    this.curFov = spec.fov;
    this.curPitchDeg = spec.defaultPitchDeg;
    this.curBaseDistance = spec.distance;
    this.curLookHeight = spec.lookHeight;
    this.curShoulder = spec.shoulderOffset;
    this.curForwardLead = spec.forwardLead;
    this.curYaw = alignYaw;
    this.behindTargetYaw = wrapAngleRad(alignYaw);
    this.behindTargetPitchDeg = spec.defaultPitchDeg;
    this._prevAppliedDropState = this.dropState;
    this._landingBlendTimer = 0;
    this._viewportLookActive = false;
    this._fireLookActive = false;
    this.lookIdleTimer = 0;
    this.activeScopeId = null;
    this.scopeSensScale = 1.0;
    this.scopeBlend = 0;
    this.clipFactor = 1.0;
    this.shakeTrauma = 0;

    if (
      targetPosition &&
      Number.isFinite(targetPosition.x) &&
      Number.isFinite(targetPosition.y) &&
      Number.isFinite(targetPosition.z)
    ) {
      this.currentTarget.copy(targetPosition);
    } else if (
      !Number.isFinite(this.currentTarget.x) ||
      !Number.isFinite(this.currentTarget.y) ||
      !Number.isFinite(this.currentTarget.z)
    ) {
      this.currentTarget.set(0, 2, 0);
    }

    this.camera.fov = this.curFov;
    this.camera.near = 0.35;
    this.camera.updateProjectionMatrix();

    const pitchRad = spec.defaultPitchDeg * DEG_TO_RAD;
    const dist = spec.distance;
    const fwdX = Math.sin(this.curYaw);
    const fwdZ = Math.cos(this.curYaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const horiz = dist * Math.cos(pitchRad);

    const camX = this.currentTarget.x - fwdX * horiz + rightX * spec.shoulderOffset;
    const camY = this.currentTarget.y + spec.lookHeight + dist * Math.sin(pitchRad);
    const camZ = this.currentTarget.z - fwdZ * horiz + rightZ * spec.shoulderOffset;

    this.camera.position.set(camX, camY, camZ);
    this.lookAtPoint.set(
      this.currentTarget.x + fwdX * spec.forwardLead + rightX * (spec.shoulderOffset * 0.42),
      this.currentTarget.y + spec.lookHeight,
      this.currentTarget.z + fwdZ * spec.forwardLead + rightZ * (spec.shoulderOffset * 0.42)
    );
    this.camera.lookAt(this.lookAtPoint);
  }

  /**
   * Immediately snap camera to target without smoothing (used on match startup).
   * @param {THREE.Vector3} targetPosition
   */
  snapToTarget(targetPosition) {
    const spec = CAMERA_SPECS[this.dropState] || CAMERA_SPECS.grounded;
    const startYaw = Number.isFinite(this.targetFollowYaw)
      ? wrapAngleRad(this.targetFollowYaw)
      : Math.PI;

    this.curFov = spec.fov;
    this.curPitchDeg = spec.defaultPitchDeg;
    this.curBaseDistance = spec.distance;
    this.curLookHeight = spec.lookHeight;
    this.curShoulder = spec.shoulderOffset;
    this.curForwardLead = spec.forwardLead;
    this.curYaw = startYaw;
    this.behindTargetYaw = startYaw;
    this.behindTargetPitchDeg = spec.defaultPitchDeg;
    this._prevAppliedDropState = this.dropState;
    this._landingBlendTimer = 0;
    this.lookIdleTimer = 0;
    this.activeScopeId = null;
    this.scopeSensScale = 1.0;
    this.scopeBlend = 0;
    this.clipFactor = 1.0;

    if (Math.abs(this.camera.fov - this.curFov) > 0.01 || Math.abs(this.camera.near - 0.35) > 0.01) {
      this.camera.fov = this.curFov;
      this.camera.near = 0.35;
      this.camera.updateProjectionMatrix();
    }

    if (
      targetPosition &&
      Number.isFinite(targetPosition.x) &&
      Number.isFinite(targetPosition.y) &&
      Number.isFinite(targetPosition.z)
    ) {
      this.currentTarget.copy(targetPosition);
    }
    this._applyCameraTransform(0, 0, 0, 0.016, targetPosition);
  }

  /**
   * Smoothly follows target, handles free-look across plane/freefall/parachute/ground,
   * and blends back behind the player over ~0.6s at touchdown.
   * @param {number} dt
   * @param {THREE.Vector3} targetPosition
   * @param {boolean} [isMoving=false]
   */
  update(dt, targetPosition, isMoving = false) {
    const safeDt = Number.isFinite(dt) && dt >= 0 ? Math.min(dt, 0.25) : 0.016;
    if (
      !targetPosition ||
      !Number.isFinite(targetPosition.x) ||
      !Number.isFinite(targetPosition.y) ||
      !Number.isFinite(targetPosition.z)
    ) {
      this.resetCamera();
      return;
    }

    const spec = CAMERA_SPECS[this.dropState] || CAMERA_SPECS.grounded;
    const transitionRate = 7.0;

    if (this.dropState !== this._prevAppliedDropState) {
      if (this.dropState === 'grounded') {
        const alignYaw = Number.isFinite(this.targetFollowYaw) ? this.targetFollowYaw : this.curYaw;
        this.behindTargetYaw = wrapAngleRad(alignYaw);
        this.behindTargetPitchDeg = spec.defaultPitchDeg;
        this._landingBlendTimer = 0.6;
        this._viewportLookActive = false;
        this._fireLookActive = false;
        this.lookIdleTimer = 0;
      } else {
        this.behindTargetPitchDeg = clamp(
          this.behindTargetPitchDeg,
          spec.minPitchDeg,
          spec.maxPitchDeg
        );
      }
      this._prevAppliedDropState = this.dropState;
    }

    if (this._landingBlendTimer > 0) {
      this._landingBlendTimer = Math.max(0, this._landingBlendTimer - safeDt);
    }

    if (this.isLookDragging()) {
      this.lookIdleTimer = 0;
    } else {
      this.lookIdleTimer += safeDt;
      const shouldAutoAlign =
        this.dropState === 'grounded' &&
        this.autoReCenter &&
        isMoving &&
        this.lookIdleTimer >= AUTO_RECENTER_DELAY;
      if (shouldAutoAlign && Number.isFinite(this.targetFollowYaw)) {
        this.behindTargetYaw = safeDampAngle(
          this.behindTargetYaw,
          this.targetFollowYaw,
          2.2,
          safeDt,
          this.behindTargetYaw
        );
        this.behindTargetPitchDeg = safeDamp(
          this.behindTargetPitchDeg,
          spec.defaultPitchDeg,
          1.6,
          safeDt,
          spec.defaultPitchDeg
        );
      }
    }

    const isAirborne = this.dropState !== 'grounded';
    const scopeDef = !isAirborne && this.activeScopeId ? SCOPES[this.activeScopeId] || null : null;
    const minPitch = scopeDef ? -32 : spec.minPitchDeg;
    const maxPitch = scopeDef ? 46 : spec.maxPitchDeg;
    const targetPitchDeg = clamp(this.behindTargetPitchDeg, minPitch, maxPitch);
    const isLandingBlending = this._landingBlendTimer > 0;
    const lookRate = isLandingBlending ? 6.5 : isAirborne ? 15.0 : scopeDef ? 26.0 : 22.0;
    const targetFov = scopeDef ? scopeDef.fov : spec.fov;
    const targetDistance = scopeDef ? scopeDef.distance : spec.distance;
    const targetLookHeight = scopeDef ? scopeDef.eyeHeight : spec.lookHeight;
    const targetShoulder = scopeDef ? scopeDef.shoulderOffset : spec.shoulderOffset;
    const targetForwardLead = scopeDef ? scopeDef.forwardLead : spec.forwardLead;
    const targetScopeBlend = scopeDef ? 1.0 : 0.0;
    const shapeRate = isLandingBlending
      ? 6.5
      : scopeDef || this.scopeBlend > 0.01 || Math.abs(this.curFov - spec.fov) > 0.5
        ? 12.5
        : transitionRate;

    this.scopeBlend = isAirborne
      ? 0
      : safeDamp(this.scopeBlend, targetScopeBlend, shapeRate, safeDt, targetScopeBlend);
    if (this.scopeBlend < 0.002 && !scopeDef) {
      this.scopeBlend = 0;
    }

    this.curFov = safeDamp(this.curFov, targetFov, shapeRate, safeDt, targetFov);
    this.curPitchDeg = safeDamp(this.curPitchDeg, targetPitchDeg, lookRate, safeDt, targetPitchDeg);
    this.curBaseDistance = safeDamp(
      this.curBaseDistance,
      targetDistance,
      shapeRate,
      safeDt,
      targetDistance
    );
    this.curLookHeight = safeDamp(
      this.curLookHeight,
      targetLookHeight,
      shapeRate,
      safeDt,
      targetLookHeight
    );
    this.curShoulder = safeDamp(
      this.curShoulder,
      targetShoulder,
      shapeRate,
      safeDt,
      targetShoulder
    );
    this.curForwardLead = safeDamp(
      this.curForwardLead,
      targetForwardLead,
      shapeRate,
      safeDt,
      targetForwardLead
    );

    const desiredYaw = Number.isFinite(this.behindTargetYaw) ? this.behindTargetYaw : Math.PI;
    this.curYaw = safeDampAngle(this.curYaw, desiredYaw, lookRate, safeDt, desiredYaw);

    const wantNear = !isAirborne && this.scopeBlend > 0.15 ? 0.1 : 0.35;
    if (Math.abs(this.camera.fov - this.curFov) > 0.04 || Math.abs(this.camera.near - wantNear) > 0.01) {
      this.camera.fov = this.curFov;
      this.camera.near = wantNear;
      this.camera.updateProjectionMatrix();
    }

    const posFollowRate = this.dropState === 'in_plane' ? 16.0 : this.followSpeed;
    this.currentTarget.x = safeDamp(
      this.currentTarget.x,
      targetPosition.x,
      posFollowRate,
      safeDt,
      targetPosition.x
    );
    this.currentTarget.y = safeDamp(
      this.currentTarget.y,
      targetPosition.y,
      posFollowRate,
      safeDt,
      targetPosition.y
    );
    this.currentTarget.z = safeDamp(
      this.currentTarget.z,
      targetPosition.z,
      posFollowRate,
      safeDt,
      targetPosition.z
    );

    let sx = 0;
    let sy = 0;
    let sz = 0;
    if (this.shakeTrauma > 0.001) {
      this.shakeTime += safeDt * 46;
      const mag = this.shakeTrauma * this.shakeTrauma * 0.85;
      sx = Math.sin(this.shakeTime * 1.13) * mag;
      sy = Math.cos(this.shakeTime * 1.71) * mag * 0.65;
      sz = Math.sin(this.shakeTime * 1.37 + 1.1) * mag;
      this.shakeTrauma = Math.max(0, this.shakeTrauma - safeDt * 2.2);
    }

    this._applyCameraTransform(sx, sy, sz, safeDt, targetPosition);
  }

  _applyCameraTransform(sx, sy, sz, dt, fallbackTarget) {
    if (
      !Number.isFinite(this.curFov) ||
      !Number.isFinite(this.curPitchDeg) ||
      !Number.isFinite(this.curBaseDistance) ||
      !Number.isFinite(this.curYaw) ||
      !Number.isFinite(this.currentTarget.x) ||
      !Number.isFinite(this.currentTarget.y) ||
      !Number.isFinite(this.currentTarget.z)
    ) {
      this.resetCamera(fallbackTarget);
      return;
    }

    const spec = CAMERA_SPECS[this.dropState] || CAMERA_SPECS.grounded;
    const scopeFactor = this.dropState === 'grounded' ? clamp(this.scopeBlend, 0, 1) : 0;
    const tpsMinDist = spec.minDist * (1 - scopeFactor);
    const fullDist = Math.max(tpsMinDist, this.curBaseDistance);
    const minPitch = scopeFactor > 0.2 ? -32 : spec.minPitchDeg;
    const maxPitch = scopeFactor > 0.2 ? 46 : spec.maxPitchDeg;
    const pitchRad = clamp(this.curPitchDeg, minPitch, maxPitch) * DEG_TO_RAD;
    const dirY = Math.sin(pitchRad);
    const dirHoriz = Math.cos(pitchRad);

    const fwdX = Math.sin(this.curYaw);
    const fwdZ = Math.cos(this.curYaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const pivotX = this.currentTarget.x;
    const pivotY = this.currentTarget.y + this.curLookHeight;
    const pivotZ = this.currentTarget.z;

    const idealHoriz = fullDist * dirHoriz;
    const idealCamX = pivotX - fwdX * idealHoriz + rightX * this.curShoulder;
    const idealCamY = pivotY + fullDist * dirY;
    const idealCamZ = pivotZ - fwdZ * idealHoriz + rightZ * this.curShoulder;

    // 3D Anti-clipping against buildings, towers, roofs, and large rocks while third-person grounded
    let targetClip = 1.0;
    const blockedMinDist = MIN_BLOCKED_CAMERA_DISTANCE * (1 - scopeFactor);
    const minClip = fullDist > 0.05 ? clamp(blockedMinDist / fullDist, 0.18, 1.0) : 1.0;
    const shouldCheckObstruction = this.dropState === 'grounded' && scopeFactor < 0.65;

    if (shouldCheckObstruction && fullDist > 0.35) {
      let bestHitT = 1.0;

      if (this.collision) {
        const hitT = this.collision.getCameraSegmentHitT(
          pivotX,
          pivotY,
          pivotZ,
          idealCamX,
          idealCamY,
          idealCamZ,
          0.36
        );
        if (Number.isFinite(hitT) && hitT < bestHitT) {
          bestHitT = hitT;
        }
      }

      if (this.buildings) {
        const rayMeshes = this.buildings.getNearbyCameraMeshes(pivotX, pivotZ, fullDist + 6);
        if (rayMeshes.length > 0) {
          const rdx = idealCamX - pivotX;
          const rdy = idealCamY - pivotY;
          const rdz = idealCamZ - pivotZ;
          const rLen = Math.hypot(rdx, rdy, rdz);
          if (rLen > 0.25) {
            this._rayOrigin.set(pivotX, pivotY, pivotZ);
            this._rayDir.set(rdx / rLen, rdy / rLen, rdz / rLen);
            this._raycaster.set(this._rayOrigin, this._rayDir);
            this._raycaster.near = 0.2;
            this._raycaster.far = rLen;
            this._rayHits.length = 0;
            this._raycaster.intersectObjects(rayMeshes, false, this._rayHits);
            for (let i = 0; i < this._rayHits.length; i += 1) {
              const hitT = Math.max(0.02, (this._rayHits[i].distance - 0.34) / rLen);
              if (hitT < bestHitT) {
                bestHitT = hitT;
              }
            }
          }
        }
      }

      if (bestHitT < 0.995) {
        targetClip = clamp(bestHitT * 0.92, minClip, 1.0);
      }
    }

    const clipSpeed = targetClip < this.clipFactor ? 22 : 6;
    this.clipFactor = safeDamp(this.clipFactor, targetClip, clipSpeed, dt || 0.016, 1.0);

    const activeMinDist = targetClip < 0.99 ? blockedMinDist : tpsMinDist;
    const clippedDist = Math.max(activeMinDist, fullDist * this.clipFactor);
    const horizDist = clippedDist * dirHoriz;
    const shoulderScaled = this.curShoulder * this.clipFactor;

    let camX = pivotX - fwdX * horizDist + rightX * shoulderScaled + sx * (1 - scopeFactor * 0.65);
    let camZ = pivotZ - fwdZ * horizDist + rightZ * shoulderScaled + sz * (1 - scopeFactor * 0.65);
    let camY = pivotY + clippedDist * dirY + sy * (1 - scopeFactor * 0.65);
    let pushedUpY = 0;

    // Ground/water clearance in all phases: keep camera safely above terrain or water surface
    const terrainH = getTerrainHeight(camX, camZ, this.currentTarget.y);
    const floorBase = this.hasWater ? this.waterLevel : this.defaultGroundY;
    const surfaceH = Math.max(
      floorBase,
      Number.isFinite(terrainH) ? terrainH : floorBase
    );
    const minCamY = surfaceH + MIN_TERRAIN_CLEARANCE;
    if (camY < minCamY) {
      pushedUpY = minCamY - camY;
      camY = minCamY;
    }

    // Enforce safe minimum 3D distance without clipping into target/plane/walls (skipped at zero-distance FPS)
    if (activeMinDist > 0.02) {
      const dx = camX - pivotX;
      const dy = camY - pivotY;
      const dz = camZ - pivotZ;
      const finalDist = Math.hypot(dx, dy, dz);
      if (finalDist < activeMinDist) {
        if (finalDist > 0.001) {
          const pushScale = activeMinDist / finalDist;
          camX = pivotX + dx * pushScale;
          camY = Math.max(camY, pivotY + dy * pushScale);
          camZ = pivotZ + dz * pushScale;
        } else {
          camX = pivotX - fwdX * activeMinDist;
          camY = pivotY + 1.2 * (1 - scopeFactor);
          camZ = pivotZ - fwdZ * activeMinDist;
        }
      }
    }

    const horizLead = this.curForwardLead * (1 - scopeFactor + dirHoriz * scopeFactor);
    const fpsLookDeltaY = -this.curForwardLead * dirY * scopeFactor;
    const lookX = pivotX + fwdX * horizLead + rightX * (this.curShoulder * 0.42) + sx * 0.45;
    const lookY = pivotY + pushedUpY + fpsLookDeltaY + sy * 0.45;
    const lookZ = pivotZ + fwdZ * horizLead + rightZ * (this.curShoulder * 0.42) + sz * 0.45;

    if (
      !Number.isFinite(camX) ||
      !Number.isFinite(camY) ||
      !Number.isFinite(camZ) ||
      !Number.isFinite(lookX) ||
      !Number.isFinite(lookY) ||
      !Number.isFinite(lookZ)
    ) {
      this.resetCamera(fallbackTarget);
      return;
    }

    this.camera.position.set(camX, camY, camZ);
    this.lookAtPoint.set(lookX, lookY, lookZ);

    // Never allow lookAt to collapse onto the camera's own position
    if (this.camera.position.distanceToSquared(this.lookAtPoint) < 0.25) {
      this.lookAtPoint.set(camX + fwdX * 2.0, camY - 0.6, camZ + fwdZ * 2.0);
    }

    this.camera.lookAt(this.lookAtPoint);

    // Fade or hide any remaining building wall/roof obstructing camera-to-player view in TPS
    if (this.buildings) {
      this.buildings.updateCameraObstruction(
        camX,
        camY,
        camZ,
        pivotX,
        pivotY,
        pivotZ,
        this._raycaster,
        shouldCheckObstruction
      );
    }
  }
}
