import { CIRCLES_CONFIG } from './circlesConfig.js';
import { CirclesAudioEngine } from './audioEngine.js';

const gridEl = document.getElementById('circles-grid');
const statusDotEl = document.getElementById('status-dot');
const statusTextEl = document.getElementById('status-text');
const stopAllBtn = document.getElementById('stop-all-btn');

// Per-circle runtime visual & playback state
const circleStates = [];

const MIN_CIRCLE_SCALE = 0.125;
const MAX_CIRCLE_SCALE = 1.0;

function clampScale(scale) {
  return Math.min(MAX_CIRCLE_SCALE, Math.max(MIN_CIRCLE_SCALE, scale));
}

function getPointerGeometry(event, state) {
  const slotRect = state.slotEl.getBoundingClientRect();
  const btnRect = state.buttonEl.getBoundingClientRect();
  const cx = slotRect.left + slotRect.width / 2;
  const cy = slotRect.top + slotRect.height / 2;
  const dx = event.clientX - cx;
  const dy = event.clientY - cy;
  return {
    dx,
    dy,
    dist: Math.hypot(dx, dy),
    currentRadius: btnRect.width / 2,
    fullRadius: slotRect.width / 2,
  };
}

function isOnCircleEdge(dist, currentRadius) {
  if (currentRadius <= 0) return false;
  const edgeThickness = Math.min(Math.max(currentRadius * 0.22, 8), currentRadius * 0.55);
  return dist >= currentRadius - edgeThickness;
}

function getResizeCursor(dx, dy) {
  const angleDeg = ((Math.atan2(dy, dx) * 180) / Math.PI + 180) % 180;
  if (angleDeg < 22.5 || angleDeg >= 157.5) return 'ew-resize';
  if (angleDeg < 67.5) return 'nwse-resize';
  if (angleDeg < 112.5) return 'ns-resize';
  return 'nesw-resize';
}

function updateHud({ status, mode, activeCount, errorMessage }) {
  if (statusDotEl) {
    statusDotEl.dataset.state = status;
  }

  if (statusTextEl) {
    if (status === 'error') {
      statusTextEl.textContent = `Audio error: ${errorMessage || 'Unable to start SuperSonic'}`;
    } else if (status === 'booting') {
      statusTextEl.textContent = 'Starting SuperSonic engine…';
    } else if (status === 'ready') {
      const modeTag = mode === 'sab' ? 'SAB' : mode === 'postMessage' ? 'PM' : '';
      const engineLabel = modeTag ? `SuperSonic (${modeTag})` : 'SuperSonic';
      statusTextEl.textContent =
        activeCount > 0
          ? `${engineLabel} · ${activeCount} / 9 playing`
          : `${engineLabel} ready · Click any circle`;
    } else {
      statusTextEl.textContent = 'Click any circle to spin & play';
    }
  }

  if (stopAllBtn) {
    stopAllBtn.hidden = activeCount === 0;
  }
}

const audioEngine = new CirclesAudioEngine(CIRCLES_CONFIG, updateHud);

// Start fetching the 9 MP3 files into memory immediately on page load
audioEngine.prefetchAllAudio();

/**
 * Preloads an image URL into a cached HTMLImageElement so sequential frame swaps
 * never flash or wait on network/decoding while a circle is spinning.
 */
function preloadFrame(circleState, frameIdx) {
  if (circleState.imageCache[frameIdx]) {
    return circleState.imageCache[frameIdx];
  }
  const url = circleState.config.frames[frameIdx];
  if (!url) return null;

  const img = new Image();
  img.decoding = 'async';
  img.src = url;
  if (typeof img.decode === 'function') {
    img.decode().catch(() => {});
  }
  circleState.imageCache[frameIdx] = img;
  return img;
}

/**
 * Preloads all frames for a specific circle (called immediately on click and progressively at idle).
 */
function preloadAllFramesForCircle(circleState) {
  if (circleState.allPreloaded) return;
  circleState.allPreloaded = true;
  for (let i = 0; i < circleState.config.frames.length; i++) {
    preloadFrame(circleState, i);
  }
}

function toggleCircle(index) {
  const state = circleStates[index];
  if (!state) return;

  state.active = !state.active;
  state.buttonEl.classList.toggle('is-active', state.active);
  state.buttonEl.setAttribute('aria-pressed', String(state.active));

  if (state.active) {
    preloadAllFramesForCircle(state);
    state.frameElapsedSec = 0;
    audioEngine.startCircle(index);
  } else {
    audioEngine.stopCircle(index);
  }
}

function stopAllCircles() {
  for (const state of circleStates) {
    if (state.active) {
      state.active = false;
      state.buttonEl.classList.remove('is-active');
      state.buttonEl.setAttribute('aria-pressed', 'false');
    }
  }
  audioEngine.stopAll();
}

// Build the 3x3 DOM grid
for (const config of CIRCLES_CONFIG) {
  const slotEl = document.createElement('div');
  slotEl.className = 'circle-slot';

  const buttonEl = document.createElement('button');
  buttonEl.type = 'button';
  buttonEl.className = 'circle-btn';
  buttonEl.dataset.index = String(config.index);
  buttonEl.setAttribute('aria-pressed', 'false');
  buttonEl.setAttribute(
    'aria-label',
    `Circle ${config.index + 1} (${config.soundLabel}, ${config.frameCount} frames)`
  );

  const viewportEl = document.createElement('div');
  viewportEl.className = 'circle-viewport';

  const rotorEl = document.createElement('div');
  rotorEl.className = 'circle-rotor';

  const imgEl = document.createElement('img');
  imgEl.className = 'circle-img';
  imgEl.src = config.frames[0] || '';
  imgEl.alt = `Circle ${config.index + 1}`;
  imgEl.draggable = false;

  rotorEl.appendChild(imgEl);
  viewportEl.appendChild(rotorEl);
  buttonEl.appendChild(viewportEl);
  slotEl.appendChild(buttonEl);
  gridEl.appendChild(slotEl);

  const state = {
    config,
    active: false,
    scale: MAX_CIRCLE_SCALE,
    resizing: null,
    suppressNextClick: false,
    angleDeg: 0,
    frameIndex: 0,
    frameElapsedSec: 0,
    imageCache: new Array(config.frames.length),
    allPreloaded: false,
    slotEl,
    buttonEl,
    rotorEl,
    imgEl,
  };

  // Cache initial frame and next couple of frames right away
  preloadFrame(state, 0);
  if (config.frames.length > 1) preloadFrame(state, 1);
  if (config.frames.length > 2) preloadFrame(state, 2);

  buttonEl.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const { dx, dy, dist, currentRadius, fullRadius } = getPointerGeometry(event, state);
    if (!isOnCircleEdge(dist, currentRadius) || fullRadius <= 0) return;

    event.preventDefault();
    state.resizing = {
      pointerId: event.pointerId,
      startDist: dist,
      startScale: state.scale,
      fullRadius,
    };
    state.suppressNextClick = true;
    buttonEl.classList.add('is-resizing');
    buttonEl.style.cursor = getResizeCursor(dx, dy);
    buttonEl.setPointerCapture(event.pointerId);
  });

  buttonEl.addEventListener('pointermove', (event) => {
    const { dx, dy, dist, currentRadius } = getPointerGeometry(event, state);

    if (state.resizing && event.pointerId === state.resizing.pointerId) {
      const deltaScale = (dist - state.resizing.startDist) / state.resizing.fullRadius;
      const nextScale = clampScale(state.resizing.startScale + deltaScale);
      state.scale = nextScale;
      buttonEl.style.setProperty('--circle-scale', String(nextScale));
      audioEngine.setCircleScale(config.index, nextScale);
      return;
    }

    const onEdge = isOnCircleEdge(dist, currentRadius);
    buttonEl.classList.toggle('is-edge-hover', onEdge);
    buttonEl.style.cursor = onEdge ? getResizeCursor(dx, dy) : '';
  });

  buttonEl.addEventListener('pointerleave', () => {
    if (state.resizing) return;
    buttonEl.classList.remove('is-edge-hover');
    buttonEl.style.cursor = '';
  });

  const endResize = (event) => {
    if (!state.resizing || event.pointerId !== state.resizing.pointerId) return;
    state.resizing = null;
    buttonEl.classList.remove('is-resizing');
    if (buttonEl.hasPointerCapture(event.pointerId)) {
      buttonEl.releasePointerCapture(event.pointerId);
    }
    setTimeout(() => {
      state.suppressNextClick = false;
    }, 0);
    const { dx, dy, dist, currentRadius } = getPointerGeometry(event, state);
    const onEdge = isOnCircleEdge(dist, currentRadius);
    buttonEl.classList.toggle('is-edge-hover', onEdge);
    buttonEl.style.cursor = onEdge ? getResizeCursor(dx, dy) : '';
  };

  buttonEl.addEventListener('pointerup', endResize);
  buttonEl.addEventListener('pointercancel', endResize);

  buttonEl.addEventListener('click', () => {
    if (state.suppressNextClick) {
      state.suppressNextClick = false;
      return;
    }
    toggleCircle(config.index);
  });
  circleStates.push(state);
}

stopAllBtn?.addEventListener('click', stopAllCircles);

// Optional keyboard shortcuts: keys 1-9 toggle circles 1-9, Escape stops all
window.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key >= '1' && event.key <= '9') {
    const idx = Number(event.key) - 1;
    toggleCircle(idx);
  } else if (event.key === 'Escape') {
    stopAllCircles();
  }
});

// Progressively warm up remaining frames during idle time so first clicks never stutter
let backgroundPreloadCircleIdx = 0;
function warmNextCircleFrames() {
  if (backgroundPreloadCircleIdx >= circleStates.length) return;
  preloadAllFramesForCircle(circleStates[backgroundPreloadCircleIdx]);
  backgroundPreloadCircleIdx += 1;
  setTimeout(warmNextCircleFrames, 180);
}
setTimeout(warmNextCircleFrames, 400);

// Shared 60fps animation loop for smooth rotation and sequential frame cycling
let lastTimestamp = performance.now();

function animate(now) {
  // Clamp delta time so returning from a background tab doesn't jump multiple revolutions
  const dt = Math.min((now - lastTimestamp) / 1000, 0.1);
  lastTimestamp = now;

  for (const state of circleStates) {
    if (!state.active) continue;

    // 1. Continuous rotation
    state.angleDeg = (state.angleDeg + state.config.spinDegPerSec * dt) % 360;
    state.rotorEl.style.transform = `rotate(${state.angleDeg.toFixed(2)}deg)`;

    // 2. Sequential image cycling through the circle's folder
    const totalFrames = state.config.frames.length;
    if (totalFrames > 1) {
      const frameInterval = 1 / state.config.framesPerSec;
      state.frameElapsedSec += dt;

      if (state.frameElapsedSec >= frameInterval) {
        const steps = Math.floor(state.frameElapsedSec / frameInterval);
        state.frameElapsedSec -= steps * frameInterval;

        const nextIdx = (state.frameIndex + 1) % totalFrames;
        const cached = preloadFrame(state, nextIdx);
        // Only swap once decoded/complete so there is never a blank frame flash
        if (!cached || cached.complete) {
          state.frameIndex = nextIdx;
          state.imgEl.src = state.config.frames[nextIdx];
        }
        // Keep lookahead frame warm
        preloadFrame(state, (nextIdx + 1) % totalFrames);
      }
    }
  }

  requestAnimationFrame(animate);
}

requestAnimationFrame(animate);

// Expose runtime state for DevTools inspection
window.__m3to = { audioEngine, circleStates, CIRCLES_CONFIG };

