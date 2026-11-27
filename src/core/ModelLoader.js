import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/** Relative URLs compatible with Vite `base: './'` and Capacitor Android offline WebView. */
export const BASIS_TRANSCODER_PATH = 'basis/';
export const MILITARY_TRANSPORT_GLB_URL = encodeURI('models/military-transport-v1-lod0.glb');

/** @type {THREE.WebGLRenderer | null} */
let registeredRenderer = null;

/** @type {KTX2Loader | null} */
let sharedKtx2Loader = null;

/** @type {THREE.WebGLRenderer | null} */
let ktx2DetectedRenderer = null;

/**
 * Resolves the local Basis transcoder directory URL cleanly for Vite dev,
 * `dist/` production builds (`base: './'`), and offline Capacitor Android WebViews.
 * @returns {string}
 */
export function resolveLocalBasisPath() {
  if (typeof document !== 'undefined' && document.baseURI) {
    return new URL(BASIS_TRANSCODER_PATH, document.baseURI).href;
  }
  return BASIS_TRANSCODER_PATH;
}

/**
 * Registers the active `WebGLRenderer` so KTX2 GPU texture support detection
 * runs automatically when a KTX2-enabled GLTF loader is requested, without
 * allocating Basis workers eagerly during lobby boot.
 *
 * @param {THREE.WebGLRenderer | null} renderer
 */
export function registerModelLoaderRenderer(renderer) {
  registeredRenderer = renderer || null;
  if (sharedKtx2Loader && registeredRenderer && ktx2DetectedRenderer !== registeredRenderer) {
    sharedKtx2Loader.detectSupport(registeredRenderer);
    ktx2DetectedRenderer = registeredRenderer;
  }
}

/**
 * Returns the shared `KTX2Loader` configured with the local `public/basis/`
 * transcoder files and conservative worker limits for 4GB RAM mobile devices.
 *
 * @param {THREE.WebGLRenderer | null} [renderer=null]
 * @returns {KTX2Loader}
 */
export function getSharedKtx2Loader(renderer = null) {
  const targetRenderer = renderer || registeredRenderer;
  if (!targetRenderer) {
    throw new Error(
      '[ModelLoader] A WebGLRenderer is required before initializing KTX2Loader.detectSupport().'
    );
  }

  if (!sharedKtx2Loader) {
    const ktx2 = new KTX2Loader();
    ktx2.setTranscoderPath(resolveLocalBasisPath());

    const isMobile =
      typeof window !== 'undefined' &&
      (window.matchMedia?.('(pointer: coarse)').matches ||
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent));
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    ktx2.setWorkerLimit(isMobile ? Math.min(2, Math.max(1, cores)) : Math.min(4, Math.max(2, cores)));

    sharedKtx2Loader = ktx2;
    ktx2DetectedRenderer = null;
  }

  if (ktx2DetectedRenderer !== targetRenderer) {
    sharedKtx2Loader.detectSupport(targetRenderer);
    ktx2DetectedRenderer = targetRenderer;
  }

  return sharedKtx2Loader;
}

/**
 * Ensures `MeshoptDecoder` WASM/JS runtime is initialized.
 * @returns {Promise<void>}
 */
export async function ensureMeshoptReady() {
  await MeshoptDecoder.ready;
}

/**
 * Creates a configured `GLTFLoader` wired with `MeshoptDecoder` and/or local `KTX2Loader`
 * (using local `public/basis/basis_transcoder.js` and `basis_transcoder.wasm`).
 *
 * @param {{
 *   renderer?: THREE.WebGLRenderer | null,
 *   manager?: THREE.LoadingManager,
 *   enableMeshopt?: boolean,
 *   enableKtx2?: boolean,
 * }} [options]
 * @returns {Promise<{ loader: GLTFLoader, ktx2Loader: KTX2Loader | null }>}
 */
export async function createConfiguredGltfLoader({
  renderer = null,
  manager = undefined,
  enableMeshopt = true,
  enableKtx2 = true,
} = {}) {
  if (enableMeshopt) {
    await ensureMeshoptReady();
  }

  const loader = new GLTFLoader(manager);
  if (enableMeshopt) {
    loader.setMeshoptDecoder(MeshoptDecoder);
  }

  let ktx2Loader = null;
  if (enableKtx2) {
    ktx2Loader = getSharedKtx2Loader(renderer);
    loader.setKTX2Loader(ktx2Loader);
  }

  return { loader, ktx2Loader };
}

/**
 * Disposes the shared `KTX2Loader` worker pool and optionally clears renderer references.
 * @param {{ clearRenderer?: boolean }} [options]
 */
export function disposeSharedKtx2Loader({ clearRenderer = false } = {}) {
  if (sharedKtx2Loader) {
    sharedKtx2Loader.dispose();
    sharedKtx2Loader = null;
  }
  ktx2DetectedRenderer = null;
  if (clearRenderer) {
    registeredRenderer = null;
  }
}
