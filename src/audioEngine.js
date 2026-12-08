import { SuperSonic } from 'supersonic-scsynth';
import { buildLoopPlayerSynthDef, LOOP_SYNTHDEF_NAME } from './synthdef.js';

const SYNTH_GROUP_ID = 100;
const BASE_AMP = 0.44;
const MIN_SCALE = 0.125;
const MAX_SCALE = 1.0;

function clampScale(scale) {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
}

export class CirclesAudioEngine {
  constructor(circlesConfig, onStatusChange = () => {}) {
    this.circlesConfig = circlesConfig;
    this.onStatusChange = onStatusChange;

    this.supersonic = null;
    this.bootPromise = null;

    // Raw MP3 ArrayBuffers pre-fetched over HTTP before AudioContext starts
    this.prefetchedAudioPromises = new Map();
    // Tracks scsynth buffer loading promises per circle index (bufnum = index)
    this.loadedBufferPromises = new Map();
    // Active scsynth synth node ID per circle index
    this.activeNodes = new Map();
    // Desired state per circle index (handles rapid clicks while engine/buffer loads)
    this.desiredActive = new Set();
    // Normalized size scale per circle index (0.125 .. 1.0)
    this.circleScales = new Map();

    this.status = 'idle'; // 'idle' | 'booting' | 'ready' | 'error'
    this.errorMessage = '';

    this._bindVisibilityRecovery();
  }

  _ampForScale(scale) {
    return BASE_AMP * clampScale(scale);
  }

  setCircleScale(index, scale) {
    const clamped = clampScale(scale);
    this.circleScales.set(index, clamped);

    const nodeId = this.activeNodes.get(index);
    if (nodeId !== undefined && this.supersonic?.initialized) {
      this.supersonic.send('/n_set', nodeId, 'amp', this._ampForScale(clamped));
    }
  }

  /**
   * Pre-fetches the raw MP3 bytes in the background on page load (no AudioContext needed yet)
   * so that booting & decoding into scsynth buffers on the user's first click is near-instant.
   */
  prefetchAllAudio() {
    for (const circle of this.circlesConfig) {
      if (circle.soundUrl) {
        this._fetchAudioBytes(circle.index, circle.soundUrl);
      }
    }
  }

  _fetchAudioBytes(index, url) {
    if (!this.prefetchedAudioPromises.has(index)) {
      const promise = fetch(url)
        .then((res) => {
          if (!res.ok) {
            throw new Error(`Failed to fetch ${url} (${res.status})`);
          }
          return res.arrayBuffer();
        })
        .catch((err) => {
          this.prefetchedAudioPromises.delete(index);
          throw err;
        });
      this.prefetchedAudioPromises.set(index, promise);
    }
    return this.prefetchedAudioPromises.get(index);
  }

  _emitStatus(status, extra = {}) {
    this.status = status;
    this.onStatusChange({
      status: this.status,
      mode: this.supersonic?.mode || null,
      activeCount: this.desiredActive.size,
      errorMessage: this.errorMessage,
      ...extra,
    });
  }

  _createSuperSonicInstance() {
    const base = import.meta.env.BASE_URL || '/';
    const supersonic = new SuperSonic({
      workerBaseURL: `${base}supersonic/client-workers/`,
      coreBaseURL: `${base}supersonic/core/`,
    });

    // Rebuild synthdef and synth group on initial boot and after any worklet reload
    supersonic.on('setup', async () => {
      const synthDefBytes = buildLoopPlayerSynthDef();
      await supersonic.loadSynthDef(synthDefBytes);
      supersonic.send('/g_new', SYNTH_GROUP_ID, 0, 0);
      await supersonic.sync();
    });

    return supersonic;
  }

  async ensureBooted() {
    if (this.supersonic?.initialized) {
      if (this.supersonic.audioContext?.state === 'suspended') {
        await this.supersonic.recover();
      }
      return this.supersonic;
    }

    if (this.bootPromise) {
      return this.bootPromise;
    }

    this._emitStatus('booting');

    this.bootPromise = (async () => {
      try {
        if (!this.supersonic) {
          this.supersonic = this._createSuperSonicInstance();
        }
        await this.supersonic.init();
        this.errorMessage = '';
        this._emitStatus('ready');

        // Warm up remaining buffers in the background without blocking the first clicked circle
        this._preloadRemainingBuffersInBackground();

        return this.supersonic;
      } catch (err) {
        this.errorMessage = err?.message || 'Failed to initialize SuperSonic';
        this.bootPromise = null;
        this._emitStatus('error');
        throw err;
      }
    })();

    return this.bootPromise;
  }

  async _ensureBufferLoaded(index) {
    if (this.loadedBufferPromises.has(index)) {
      return this.loadedBufferPromises.get(index);
    }

    const circle = this.circlesConfig[index];
    if (!circle?.soundUrl) {
      throw new Error(`No sound configured for circle ${index}`);
    }

    const loadPromise = (async () => {
      const supersonic = await this.ensureBooted();
      const rawBytes = await this._fetchAudioBytes(index, circle.soundUrl);
      // Clone slice so cached ArrayBuffer remains intact if reload() ever needs it
      const copy = rawBytes.slice(0);
      return supersonic.loadSample(index, copy);
    })().catch((err) => {
      this.loadedBufferPromises.delete(index);
      throw err;
    });

    this.loadedBufferPromises.set(index, loadPromise);
    return loadPromise;
  }

  _preloadRemainingBuffersInBackground() {
    for (const circle of this.circlesConfig) {
      if (circle.soundUrl && !this.loadedBufferPromises.has(circle.index)) {
        this._ensureBufferLoaded(circle.index).catch((err) => {
          console.warn(`[CirclesAudioEngine] Background buffer preload failed for #${circle.index}:`, err);
        });
      }
    }
  }

  async startCircle(index) {
    this.desiredActive.add(index);
    this._emitStatus(this.status);

    // Release any previous node for this index if somehow still tracked
    this._releaseNodeForIndex(index);

    try {
      const supersonic = await this.ensureBooted();
      await this._ensureBufferLoaded(index);

      // If the user clicked the circle off while it was booting/loading, do not trigger sound
      if (!this.desiredActive.has(index)) {
        return;
      }

      // Release again right before spawning in case of overlapping async calls
      this._releaseNodeForIndex(index);

      const circle = this.circlesConfig[index];
      const scale = this.circleScales.get(index) ?? MAX_SCALE;
      const amp = this._ampForScale(scale);
      const nodeId = supersonic.nextNodeId();
      this.activeNodes.set(index, nodeId);

      supersonic.send(
        '/s_new',
        LOOP_SYNTHDEF_NAME,
        nodeId,
        0,
        SYNTH_GROUP_ID,
        'buf',
        index,
        'amp',
        amp,
        'pan',
        circle?.pan ?? 0.0,
        'rate',
        1.0,
        'gate',
        1.0,
        'attack',
        0.28,
        'release',
        0.45
      );

      this._emitStatus('ready');
    } catch (err) {
      console.error(`[CirclesAudioEngine] Failed to play circle ${index}:`, err);
    }
  }

  stopCircle(index) {
    this.desiredActive.delete(index);
    this._releaseNodeForIndex(index);
    this._emitStatus(this.status);
  }

  stopAll() {
    this.desiredActive.clear();
    for (const index of Array.from(this.activeNodes.keys())) {
      this._releaseNodeForIndex(index);
    }
    this._emitStatus(this.status);
  }

  _releaseNodeForIndex(index) {
    const nodeId = this.activeNodes.get(index);
    if (nodeId !== undefined) {
      this.activeNodes.delete(index);
      if (this.supersonic?.initialized) {
        // Setting gate = 0 triggers the smooth 0.45s sine release envelope,
        // and doneAction = 2 automatically frees the node in scsynth when silent.
        this.supersonic.send('/n_set', nodeId, 'gate', 0.0);
      }
    }
  }

  _bindVisibilityRecovery() {
    document.addEventListener('visibilitychange', async () => {
      if (!document.hidden && this.supersonic?.initialized) {
        try {
          await this.supersonic.recover();
        } catch (err) {
          console.warn('[CirclesAudioEngine] Visibility recovery warning:', err);
        }
      }
    });
  }
}
