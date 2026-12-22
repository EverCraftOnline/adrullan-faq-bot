/**
 * Uploads images to the DigitalOcean Space the website serves them from.
 *
 * Settings (endpoint, bucket, prefix, public base, AWS CLI profile) come from aoa-web's
 * scripts/cdn.config.json, next to this repo; CDN_CONFIG_PATH overrides the path. Credentials are the
 * AWS CLI profile it names (`adrullan`), so nothing secret lives here. Files go up with `aws s3 cp`,
 * as aoa-web's scripts/cdn-upload.mjs does.
 *
 * Patch-note screenshots follow aoa-web's docs/patch-notes.md ("Screenshots"): each one is five files
 * under <prefix>patch-notes/<version>/:
 *   <nn>.png or <nn>.jpg  the original, unchanged (the URL the feed's <img src> holds)
 *   <nn>.webp             1920 wide at most, quality 82 (website)
 *   <nn>-640.webp         640 wide at most, quality 80 (website)
 *   <nn>-1920.jpg         1920 wide at most, quality 82 (game client, enlarged)
 *   <nn>-640.jpg          640 wide at most, quality 80 (game client and launcher)
 * The JPEGs exist because Unity can't decode WebP at runtime and the launcher's WebP support depends on
 * a Windows codec. Readers derive every copy's name from the original's URL, so all five must exist.
 * Smaller originals are never enlarged. Everything is public-read with a one-year cache, so a changed
 * screenshot needs a new number.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');

const run = promisify(execFile);

const DEFAULT_CONFIG_PATH = path.join(__dirname, '..', '..', 'aoa-web', 'scripts', 'cdn.config.json');
const CACHE_CONTROL = 'public, max-age=31536000';
const TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp'
};
/** The resized copies next to each original: WebP for the website, JPEG for the game and launcher. */
const COPIES = [
  { name: '.webp', format: 'webp', width: 1920, quality: 82 },
  { name: '-640.webp', format: 'webp', width: 640, quality: 80 },
  { name: '-1920.jpg', format: 'jpeg', width: 1920, quality: 82 },
  { name: '-640.jpg', format: 'jpeg', width: 640, quality: 80 }
];

/** Write one resized copy of `input` (a Buffer) to `file`. */
async function writeCopy(sharp, input, copy, file) {
  let image = sharp(input).resize({ width: copy.width, withoutEnlargement: true });
  image = copy.format === 'webp'
    ? image.webp({ quality: copy.quality })
    : image.flatten({ background: '#000000' }).jpeg({ quality: copy.quality, mozjpeg: true });
  await image.toFile(file);
}

let cachedStatus = null;

function configPath() {
  return process.env.CDN_CONFIG_PATH || DEFAULT_CONFIG_PATH;
}

function loadConfig() {
  const file = configPath();
  if (!fs.existsSync(file)) return null;
  const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const key of ['profile', 'bucket', 'endpoint', 'prefix', 'publicBase']) {
    if (!cfg[key]) throw new Error(`${file} has no "${key}"`);
  }
  return cfg;
}

/**
 * Whether uploads can run: the config file exists and the AWS CLI has its profile.
 * Checked once per process. Returns { ok, reason, config }.
 */
async function status() {
  if (cachedStatus) return cachedStatus;
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    return (cachedStatus = { ok: false, reason: error.message });
  }
  if (!config) {
    return (cachedStatus = { ok: false, reason: `no CDN config at ${configPath()}` });
  }
  try {
    const { stdout } = await run('aws', ['configure', 'list-profiles'], { windowsHide: true });
    if (!stdout.split(/\r?\n/).includes(config.profile)) {
      return (cachedStatus = { ok: false, reason: `AWS CLI has no "${config.profile}" profile` });
    }
  } catch (error) {
    return (cachedStatus = { ok: false, reason: `AWS CLI not available (${error.code || error.message})` });
  }
  return (cachedStatus = { ok: true, config });
}

async function requireConfig() {
  const s = await status();
  if (!s.ok) throw new Error(`Space upload not configured: ${s.reason}`);
  return s.config;
}

/** Public URL of a key under the configured prefix. */
function publicUrl(config, key) {
  return `${config.publicBase}/${config.prefix}${key}`;
}

/** `aws s3 cp` one local file to <prefix><key>, public-read with a one-year cache. */
async function putFile(config, localFile, key) {
  const type = TYPES[path.extname(key).toLowerCase()];
  await run('aws', [
    's3', 'cp', localFile, `s3://${config.bucket}/${config.prefix}${key}`,
    '--profile', config.profile, '--endpoint-url', config.endpoint,
    '--acl', 'public-read', '--cache-control', CACHE_CONTROL,
    '--only-show-errors',
    ...(type ? ['--content-type', type] : [])
  ], { windowsHide: true });
  return publicUrl(config, key);
}

/**
 * Upload one file as-is to <prefix><key>. Returns { success, url, key } or { success: false, error }.
 */
async function uploadFile(localFile, key) {
  try {
    const config = await requireConfig();
    const url = await putFile(config, localFile, key);
    return { success: true, url, key };
  } catch (error) {
    console.error(`Space upload of ${localFile} failed:`, error.message);
    return { success: false, error: error.message };
  }
}

function checkVersion(version) {
  if (!/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(String(version))) {
    throw new Error(`Bad version for a Space folder: "${version}"`);
  }
}

/** Two-digit screenshot number (01, 02 ... 99, then 100 and up). */
function formatNumber(n) {
  return String(n).padStart(2, '0');
}

/**
 * Upload one patch-note screenshot as its five files under patch-notes/<version>/<nn>.
 * A PNG or JPEG goes up unchanged; anything else (GIF, WebP) is converted to PNG first, because
 * readers only derive the copies' names from a .png or .jpg URL.
 * Options: { dry } lists the keys without uploading.
 * Returns { success, url, number, keys, width, height } or { success: false, error }.
 */
async function uploadPatchScreenshot(localFile, version, number, { dry = false } = {}) {
  let tmpDir = null;
  try {
    checkVersion(version);
    const config = dry ? loadConfig() : await requireConfig();
    if (!config) throw new Error(`no CDN config at ${configPath()}`);
    const sharp = require('sharp');

    const nn = formatNumber(number);
    const folder = `patch-notes/${version}/`;
    const ext = path.extname(localFile).toLowerCase();
    const input = fs.readFileSync(localFile);
    const { width, height } = await sharp(input).metadata();

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aoa-patch-shot-'));
    let original = localFile;
    let originalExt = ext === '.jpeg' ? '.jpg' : ext;
    if (originalExt !== '.png' && originalExt !== '.jpg') {
      original = path.join(tmpDir, `${nn}.png`);
      await sharp(input).png().toFile(original);
      originalExt = '.png';
    }

    const files = [{ file: original, key: `${folder}${nn}${originalExt}` }];
    for (const copy of COPIES) {
      const file = path.join(tmpDir, `${nn}${copy.name}`);
      await writeCopy(sharp, input, copy, file);
      files.push({ file, key: `${folder}${nn}${copy.name}` });
    }

    if (!dry) {
      for (const { file, key } of files) await putFile(config, file, key);
    }
    return {
      success: true,
      dry,
      url: publicUrl(config, files[0].key),
      number: nn,
      keys: files.map((f) => f.key),
      width,
      height
    };
  } catch (error) {
    console.error(`Space upload of ${localFile} failed:`, error.message);
    return { success: false, error: error.message };
  } finally {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Highest screenshot number already on the Space for a version (0 if none), so new screenshots
 * never reuse a number whose files a browser or the CDN may have cached.
 */
async function highestPatchNumber(version) {
  checkVersion(version);
  const config = await requireConfig();
  let stdout = '';
  try {
    ({ stdout } = await run('aws', [
      's3', 'ls', `s3://${config.bucket}/${config.prefix}patch-notes/${version}/`,
      '--profile', config.profile, '--endpoint-url', config.endpoint
    ], { windowsHide: true }));
  } catch (error) {
    // `aws s3 ls` exits 1 when nothing matches the prefix.
    if (error.code !== 1 || error.stderr) throw error;
  }
  let max = 0;
  for (const match of stdout.matchAll(/\s(\d+)(?:-640|-1920)?\.(?:png|jpe?g|webp)\s*$/gim)) {
    max = Math.max(max, parseInt(match[1], 10));
  }
  return max;
}

/** Delete everything under <prefix><folder> (for cleaning up a test folder). */
async function deleteFolder(folder) {
  if (!folder || !folder.endsWith('/') || folder.startsWith('/')) {
    throw new Error(`Refusing to delete "${folder}": pass a folder ending in /`);
  }
  const config = await requireConfig();
  const { stdout } = await run('aws', [
    's3', 'rm', `s3://${config.bucket}/${config.prefix}${folder}`, '--recursive',
    '--profile', config.profile, '--endpoint-url', config.endpoint
  ], { windowsHide: true });
  return stdout;
}

module.exports = {
  status,
  loadConfig,
  publicUrl,
  uploadFile,
  uploadPatchScreenshot,
  highestPatchNumber,
  deleteFolder,
  formatNumber,
  COPIES,
  writeCopy
};
