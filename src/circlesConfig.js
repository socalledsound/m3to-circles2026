// Discover all PNG frames in /img/0 through /img/8 and all MP3s in /snds via Vite glob imports
const imageModules = import.meta.glob('/img/{0,1,2,3,4,5,6,7,8}/*.png', {
  eager: true,
  query: '?url',
  import: 'default',
});

const soundModules = import.meta.glob('/snds/*.mp3', {
  eager: true,
  query: '?url',
  import: 'default',
});

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// Group image URLs by folder index ('0' .. '8') and sort frames numerically (0.png, 1.png, ..., 10.png)
const framesByFolder = new Map();
for (const [filePath, url] of Object.entries(imageModules)) {
  const match = filePath.match(/^\/img\/(\d+)\/([^/]+\.png)$/i);
  if (!match) continue;
  const folderId = match[1];
  const fileName = match[2];
  if (!framesByFolder.has(folderId)) {
    framesByFolder.set(folderId, []);
  }
  framesByFolder.get(folderId).push({ fileName, url });
}

for (const frames of framesByFolder.values()) {
  frames.sort((a, b) => collator.compare(a.fileName, b.fileName));
}

// Sort the 9 MP3 files in /snds alphabetically
const sortedSounds = Object.entries(soundModules)
  .map(([filePath, url]) => {
    const fileName = filePath.split('/').pop() || filePath;
    const label = fileName.replace(/\.mp3$/i, '');
    return { filePath, fileName, label, url };
  })
  .sort((a, b) => collator.compare(a.fileName, b.fileName));

// Subtle stereo panning matching the 3x3 grid column (Left: -0.45, Center: 0.0, Right: +0.45)
const COLUMN_PANS = [-0.45, 0.0, 0.45];

/**
 * Configuration for the 9 circles in the 3x3 grid.
 * Folders img/0 through img/8 are paired in order with the 9 sounds in /snds.
 */
export const CIRCLES_CONFIG = Array.from({ length: 9 }, (_, index) => {
  const folderId = String(index);
  const frameEntries = framesByFolder.get(folderId) || [];
  const sound = sortedSounds[index] || null;
  const col = index % 3;

  return {
    index,
    folderId,
    frames: frameEntries.map((entry) => entry.url),
    frameCount: frameEntries.length,
    soundUrl: sound ? sound.url : null,
    soundLabel: sound ? sound.label : `Track ${index + 1}`,
    soundFileName: sound ? sound.fileName : '',
    pan: COLUMN_PANS[col],
    // Rotation speed in degrees/second and sequential frame rate while spinning
    spinDegPerSec: 38,
    framesPerSec: 7,
  };
});
