import * as THREE from 'three';
import { getGraphicsConfig } from '../data/graphicsConfig.js';
import { configureTextureFactory, setTextureAnisotropy } from '../utils/TextureFactory.js';
import { disposeSharedKtx2Loader, registerModelLoaderRenderer } from './ModelLoader.js';

/**
 * Probes WebGL2 renderer info to detect software rasterizers
 * (e.g., SwiftShader, llvmpipe) without altering scene content.
 * @returns {boolean}
 */
export function detectSoftwareWebGL() {
  const probeCanvas = document.createElement('canvas');
  const gl = probeCanvas.getContext('webgl2');
  if (!gl) return true;

  const debugExt = gl.getExtension('WEBGL_debug_renderer_info');
  const rendererParam = debugExt ? debugExt.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const rendererName = String(gl.getParameter(rendererParam) || '');

  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererName);
}

/**
 * Creates and manages a single direct WebGLRenderer with ACES Filmic tone mapping,
 * preset-driven mobile-aware pixel ratio, throttled PCFSoftShadowMap shadows (disabled on Low),
 * window resize, and mobile rotation handling.
 *
 * @param {HTMLElement} container
 * @param {(width: number, height: number, aspect: number) => void} onResize
 * @param {{ antialias?: boolean }} [options]
 */
export function createRenderer(container, onResize, { antialias = true } = {}) {
  const isSoftwareGl = detectSoftwareWebGL();
  const useAntialias = Boolean(antialias && !isSoftwareGl);

  const renderer = new THREE.WebGLRenderer({
    antialias: useAntialias,
    alpha: true,
    powerPreference: 'high-performance',
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.15;
  renderer.setClearColor(0x000000, 1);

  configureTextureFactory(renderer);
  registerModelLoaderRenderer(renderer);

  const isMobileDevice =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches ||
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));

  let maxPixelRatio = isMobileDevice ? 1.0 : 1.35;
  let shadowUpdateInterval = 1;
  let shadowFrameCounter = 0;
  let appliedPresetId = null;
  let curWidth = 1;
  let curHeight = 1;

  // Adaptive resolution: scales the pixel ratio down when FPS stays low during gameplay
  // and slowly restores it when FPS is healthy again.
  const ADAPT_MIN_SCALE = 0.6;
  let adaptiveScale = 1;
  let lowFpsStreak = 0;
  let highFpsStreak = 0;

  const getEffectivePixelRatio = () =>
    isSoftwareGl
      ? 1
      : Math.min(window.devicePixelRatio || 1, maxPixelRatio) * adaptiveScale;

  const applyPixelRatio = () => {
    const ratio = getEffectivePixelRatio();
    renderer.setPixelRatio(ratio);
    return ratio;
  };
  applyPixelRatio();

  renderer.shadowMap.enabled = false;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = isSoftwareGl ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;

  container.appendChild(renderer.domElement);

  if (typeof screen !== 'undefined' && screen.orientation?.lock) {
    screen.orientation.lock('landscape').catch(() => {
      // Orientation lock requires fullscreen or native wrapper; safe to ignore in browser.
    });
  }

  let resizeTimer = 0;

  const syncSize = () => {
    const width = Math.max(1, container.clientWidth || window.innerWidth);
    const height = Math.max(1, container.clientHeight || window.innerHeight);
    curWidth = width;
    curHeight = height;

    applyPixelRatio();
    renderer.setSize(width, height, false);
    onResize(width, height, width / height);
  };

  const handleOrientationChange = () => {
    syncSize();
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(syncSize, 120);
  };

  window.addEventListener('resize', syncSize);
  window.addEventListener('orientationchange', handleOrientationChange);
  screen.orientation?.addEventListener?.('change', handleOrientationChange);

  const resizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncSize) : null;
  resizeObserver?.observe(container);

  syncSize();

  return {
    renderer,
    isSoftwareGl,
    isMobileDevice,
    antialiasEnabled: useAntialias,

    /**
     * Applies Low / Medium / High pixel ratio cap, texture anisotropy, and shadow map state/cadence immediately.
     * @param {'low'|'medium'|'high'} presetId
     */
    applyGraphicsPreset(presetId) {
      const cfg = getGraphicsConfig(presetId);
      if (cfg.id === appliedPresetId) return;
      appliedPresetId = cfg.id;

      const prevMaxRatio = maxPixelRatio;
      const prevAdaptiveScale = adaptiveScale;
      adaptiveScale = 1;
      lowFpsStreak = 0;
      highFpsStreak = 0;
      maxPixelRatio = isMobileDevice
        ? (cfg.mobileMaxPixelRatio ?? cfg.maxPixelRatio)
        : cfg.maxPixelRatio;

      setTextureAnisotropy(isSoftwareGl ? 1 : (cfg.textureAnisotropy ?? 4));

      const nextShadows = Boolean(cfg.shadows && !isSoftwareGl);
      const nextInterval = cfg.shadowUpdateInterval ?? 2;
      shadowUpdateInterval = nextInterval;
      shadowFrameCounter = 0;

      renderer.shadowMap.enabled = nextShadows;
      if (nextShadows) {
        renderer.shadowMap.autoUpdate = nextInterval <= 1;
        renderer.shadowMap.needsUpdate = true;
      } else {
        renderer.shadowMap.autoUpdate = false;
        renderer.shadowMap.needsUpdate = false;
      }

      if (maxPixelRatio !== prevMaxRatio || prevAdaptiveScale !== adaptiveScale) {
        syncSize();
      }
    },

    /**
     * Call with the smoothed FPS while a match is being rendered. Lowers the render
     * resolution in small steps on sustained low FPS and restores it when FPS recovers.
     * @param {number} fps
     */
    adaptResolution(fps) {
      if (isSoftwareGl || !Number.isFinite(fps) || fps <= 0) return;

      if (fps < 40) {
        lowFpsStreak += 1;
        highFpsStreak = 0;
        if (lowFpsStreak >= 2 && adaptiveScale > ADAPT_MIN_SCALE) {
          lowFpsStreak = 0;
          adaptiveScale = Math.max(ADAPT_MIN_SCALE, +(adaptiveScale - 0.1).toFixed(2));
          syncSize();
        }
      } else if (fps >= 56) {
        highFpsStreak += 1;
        lowFpsStreak = 0;
        if (highFpsStreak >= 8 && adaptiveScale < 1) {
          highFpsStreak = 0;
          adaptiveScale = Math.min(1, +(adaptiveScale + 0.05).toFixed(2));
          syncSize();
        }
      } else {
        lowFpsStreak = 0;
        highFpsStreak = 0;
      }
    },

    /**
     * Direct single-pass render with throttled shadow map updates.
     * @param {THREE.Scene} scene
     * @param {THREE.Camera} camera
     */
    render(scene, camera) {
      if (renderer.shadowMap.enabled && shadowUpdateInterval > 1) {
        shadowFrameCounter += 1;
        if (shadowFrameCounter >= shadowUpdateInterval) {
          shadowFrameCounter = 0;
          renderer.shadowMap.needsUpdate = true;
        }
      }
      renderer.render(scene, camera);
    },

    /**
     * Renders the lobby 3D character onto a small transparent 2D canvas using the
     * existing single WebGLRenderer via scissor sub-rect within the same frame.
     * @param {THREE.Scene} previewScene
     * @param {THREE.Camera} previewCamera
     * @param {HTMLCanvasElement} targetCanvas
     */
    renderMenuPreview(previewScene, previewCamera, targetCanvas) {
      const cssW = Math.max(1, Math.min(curWidth, targetCanvas.clientWidth || 220));
      const cssH = Math.max(1, Math.min(curHeight, targetCanvas.clientHeight || 280));
      const ratio = getEffectivePixelRatio();
      const maxW = Math.max(1, renderer.domElement.width);
      const maxH = Math.max(1, renderer.domElement.height);
      const pxW = Math.max(1, Math.min(maxW, Math.round(cssW * ratio)));
      const pxH = Math.max(1, Math.min(maxH, Math.round(cssH * ratio)));

      if (targetCanvas.width !== pxW || targetCanvas.height !== pxH) {
        targetCanvas.width = pxW;
        targetCanvas.height = pxH;
      }

      if (Math.abs(previewCamera.aspect - cssW / cssH) > 0.01) {
        previewCamera.aspect = cssW / cssH;
        previewCamera.updateProjectionMatrix();
      }

      const prevAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setScissorTest(true);
      renderer.setViewport(0, 0, cssW, cssH);
      renderer.setScissor(0, 0, cssW, cssH);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.render(previewScene, previewCamera);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, curWidth, curHeight);
      renderer.setClearColor(0x000000, 1);
      renderer.autoClear = prevAutoClear;

      const ctx2d = targetCanvas.getContext('2d');
      if (ctx2d) {
        const srcY = Math.max(0, maxH - pxH);
        ctx2d.clearRect(0, 0, pxW, pxH);
        ctx2d.drawImage(renderer.domElement, 0, srcY, pxW, pxH, 0, 0, pxW, pxH);
      }
    },

    /**
     * Register WebGL context loss handlers.
     * @param {() => void} onLost
     * @param {() => void} onRestored
     */
    onContextEvents(onLost, onRestored) {
      const canvas = renderer.domElement;
      canvas.addEventListener('webglcontextlost', (event) => {
        event.preventDefault();
        onLost();
      });
      canvas.addEventListener('webglcontextrestored', () => {
        onRestored();
      });
    },

    dispose() {
      window.clearTimeout(resizeTimer);
      window.removeEventListener('resize', syncSize);
      window.removeEventListener('orientationchange', handleOrientationChange);
      screen.orientation?.removeEventListener?.('change', handleOrientationChange);
      resizeObserver?.disconnect();
      disposeSharedKtx2Loader({ clearRenderer: true });
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
