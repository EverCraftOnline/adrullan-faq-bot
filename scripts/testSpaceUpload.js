/**
 * Checks the patch-note screenshot upload end to end: runs the same code `!patchnotes -withimages`
 * does on a throwaway version, 0.0.0-test, then checks the public URLs and deletes the folder.
 *
 *   node scripts/testSpaceUpload.js           upload, check, delete
 *   node scripts/testSpaceUpload.js --dry     convert and number only, upload nothing
 *   node scripts/testSpaceUpload.js --keep    leave the files on the Space to look at
 *
 * Needs ..\aoa-web\scripts\cdn.config.json and the AWS CLI profile it names (see
 * PATCH_NOTES_MODULE_README.md, "Screenshots").
 */
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const spaceUploader = require('../lib/spaceUploader');
const { uploadImagesToSpace } = require('../commands/patchNotesCommand');

const VERSION = '0.0.0-test';
const dry = process.argv.includes('--dry');
const keep = process.argv.includes('--keep');
const localDir = path.join(__dirname, '..', 'data', 'patch-notes-images', VERSION);

let failures = 0;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${what}`);
  if (!ok) failures++;
};

/** A sample screenshot: a gradient with a label, so the WebP copies have something to compress. */
async function sample(file, width, height, label) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2b4c7e"/><stop offset="1" stop-color="#c9a227"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    <text x="50%" y="50%" font-size="${Math.round(height / 8)}" text-anchor="middle" fill="#fff">${label}</text>
  </svg>`;
  const image = sharp(Buffer.from(svg));
  await (file.endsWith('.jpg') ? image.jpeg({ quality: 90 }) : image.png()).toFile(file);
}

function image(attachmentId, ext, noteIndex) {
  return {
    originalUrl: `https://cdn.discordapp.com/attachments/1/${attachmentId}/shot${ext}`,
    localPath: `patch-notes-images/${VERSION}/${attachmentId}${ext}`,
    filename: `${attachmentId}${ext}`,
    attachmentId: String(attachmentId),
    noteIndex
  };
}

/** A draft whose notes show the screenshots in the reverse of their posted order. */
function draft(images) {
  return {
    version: VERSION,
    categories: { Content: ['Second Note', 'First Note'] },
    rawNotes: [{ content: 'first note' }, { content: 'second note' }, { content: 'third note' }],
    rawNoteToFormattedNote: { 'First Note': [0], 'Second Note': [1, 2] },
    downloadedImages: images
  };
}

async function checkPublic(url, type, maxWidth) {
  const res = await fetch(url);
  const body = Buffer.from(await res.arrayBuffer());
  check(res.status === 200, `${url} → ${res.status}`);
  if (res.status !== 200) return;
  check(res.headers.get('content-type') === type, `  Content-Type ${res.headers.get('content-type')}`);
  check(/max-age=31536000/.test(res.headers.get('cache-control') || ''), `  Cache-Control ${res.headers.get('cache-control')}`);
  const { width } = await sharp(body).metadata();
  check(width <= maxWidth, `  ${width} wide (at most ${maxWidth})`);
}

async function main() {
  if (!dry) {
    const status = await spaceUploader.status();
    if (!status.ok) throw new Error(`Space upload not configured: ${status.reason}`);
  }
  fs.mkdirSync(localDir, { recursive: true });
  await sample(path.join(localDir, '9001.png'), 2560, 1440, 'posted first');
  await sample(path.join(localDir, '9002.jpg'), 1200, 675, 'posted second');
  await sample(path.join(localDir, '9003.png'), 500, 300, 'added later');

  // First run: two screenshots. Note order puts 9002 (second note) before 9001 (first note).
  const first = draft([image(9001, '.png', 0), image(9002, '.jpg', 1)]);
  const r1 = await uploadImagesToSpace(first, null, { dry });
  console.log(`first run: ${r1.uploaded} uploaded, ${r1.failed} failed`);
  check(r1.failed === 0, 'first run uploaded everything');
  const [shot1, shot2] = first.downloadedImages;
  check(shot2.cdnNumber === '01' && shot1.cdnNumber === '02', `numbers follow note order (9002=${shot2.cdnNumber}, 9001=${shot1.cdnNumber})`);
  check(/\/patch-notes\/0\.0\.0-test\/01\.jpg$/.test(shot2.cdnUrl || ''), `JPEG keeps .jpg: ${shot2.cdnUrl}`);

  // Re-run with a third screenshot: the first two keep their numbers, the new one takes 03.
  const second = draft([image(9001, '.png', 0), image(9002, '.jpg', 1), image(9003, '.png', 2)]);
  const r2 = await uploadImagesToSpace(second, first, { dry });
  console.log(`re-run: ${r2.uploaded} placed, ${r2.failed} failed`);
  const byId = Object.fromEntries(second.downloadedImages.map((i) => [i.attachmentId, i.cdnNumber]));
  check(byId['9001'] === '02' && byId['9002'] === '01' && byId['9003'] === '03',
    `re-run keeps numbers and adds the next (9001=${byId['9001']}, 9002=${byId['9002']}, 9003=${byId['9003']})`);

  if (dry) {
    for (const i of second.downloadedImages) console.log(`would upload  ${i.cdnUrl}`);
  } else {
    for (const i of second.downloadedImages) {
      const base = i.cdnUrl.replace(/\.(png|jpe?g)$/, '');
      await checkPublic(i.cdnUrl, i.cdnUrl.endsWith('.jpg') ? 'image/jpeg' : 'image/png', Infinity);
      await checkPublic(`${base}.webp`, 'image/webp', 1920);
      await checkPublic(`${base}-640.webp`, 'image/webp', 640);
      await checkPublic(`${base}-1920.jpg`, 'image/jpeg', 1920);
      await checkPublic(`${base}-640.jpg`, 'image/jpeg', 640);
    }
    check((await spaceUploader.highestPatchNumber(VERSION)) === 3, 'highest number on the Space is 03');
  }

  fs.rmSync(localDir, { recursive: true, force: true });
  if (!dry && !keep) {
    console.log(await spaceUploader.deleteFolder(`patch-notes/${VERSION}/`));
    check((await spaceUploader.highestPatchNumber(VERSION)) === 0, `patch-notes/${VERSION}/ deleted`);
  }
  console.log(failures ? `${failures} check(s) failed` : 'All checks passed');
  process.exitCode = failures ? 1 : 0;
}

// The command module loads the bot's monitor, whose timers would keep the process alive.
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => process.exit());
