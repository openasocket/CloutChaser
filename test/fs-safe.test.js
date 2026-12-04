'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  DARWIN_SYSTEM_SYMLINKS,
  isPlainObject,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  writeAtomicNoFollow,
  appendFileNoFollow,
  copyTreeSafe,
  getHomeDir,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');

function makeTempDir(prefix = 'cloutchaser-fs-safe-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function listMatching(dir, predicate) {
  return fs.readdirSync(dir).filter(predicate);
}

test('DARWIN_SYSTEM_SYMLINKS contains /var, /tmp, /etc', () => {
  assert.ok(DARWIN_SYSTEM_SYMLINKS instanceof Set);
  assert.equal(DARWIN_SYSTEM_SYMLINKS.has('/var'), true);
  assert.equal(DARWIN_SYSTEM_SYMLINKS.has('/tmp'), true);
  assert.equal(DARWIN_SYSTEM_SYMLINKS.has('/etc'), true);
});

test('isPlainObject distinguishes plain objects from null, arrays, and primitives', () => {
  assert.equal(isPlainObject({}), true);
  assert.equal(isPlainObject({ a: 1 }), true);
  assert.equal(isPlainObject(Object.create(null)), true);

  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject(undefined), false);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject([1, 2]), false);
  assert.equal(isPlainObject('string'), false);
  assert.equal(isPlainObject(42), false);
  assert.equal(isPlainObject(true), false);
  assert.equal(isPlainObject(false), false);
  assert.equal(isPlainObject(() => {}), false);
});

test('assertNotSymlinkIfExists handles regular file, dir, ENOENT, live/dangling symlinks, and expectedType', () => {
  const tmp = makeTempDir();
  try {
    const filePath = path.join(tmp, 'regular.txt');
    const dirPath = path.join(tmp, 'subdir');
    const missingPath = path.join(tmp, 'does-not-exist.txt');
    const liveLink = path.join(tmp, 'live-link');
    const danglingLink = path.join(tmp, 'dangling-link');

    fs.writeFileSync(filePath, 'hello', 'utf8');
    fs.mkdirSync(dirPath);
    fs.symlinkSync(filePath, liveLink);
    fs.symlinkSync(path.join(tmp, 'nonexistent-target'), danglingLink);

    const fileStat = assertNotSymlinkIfExists(filePath, 'test file');
    assert.ok(fileStat && fileStat.isFile());
    assert.ok(assertNotSymlinkIfExists(filePath, 'test file', 'file').isFile());

    const dirStat = assertNotSymlinkIfExists(dirPath, 'test dir');
    assert.ok(dirStat && dirStat.isDirectory());
    assert.ok(assertNotSymlinkIfExists(dirPath, 'test dir', 'dir').isDirectory());

    assert.equal(assertNotSymlinkIfExists(missingPath, 'missing'), null);
    assert.equal(assertNotSymlinkIfExists(missingPath, 'missing', 'file'), null);

    assert.throws(
      () => assertNotSymlinkIfExists(liveLink, 'live link'),
      /Refusing symlink at live link/
    );
    assert.throws(
      () => assertNotSymlinkIfExists(danglingLink, 'dangling link'),
      /Refusing symlink at dangling link/
    );
    assert.throws(
      () => assertNotSymlinkIfExists(filePath, 'expected dir', 'dir'),
      /expected directory/
    );
    assert.throws(
      () => assertNotSymlinkIfExists(dirPath, 'expected file', 'file'),
      /expected regular file/
    );
    assert.throws(
      () => assertNotSymlinkIfExists(filePath, 'bad type', 'socket'),
      /Invalid expectedType/
    );
    assert.throws(
      () => assertNotSymlinkIfExists('', 'empty'),
      /Invalid empty/
    );
    assert.throws(
      () => assertNotSymlinkIfExists('foo\0bar', 'nullbyte'),
      /Invalid nullbyte/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('assertNoAncestorSymlinks rejects symlinked ancestors and allows macOS /tmp and /var intermediates', () => {
  const tmp = makeTempDir();
  try {
    const realDir = path.join(tmp, 'real');
    const nestedDir = path.join(realDir, 'nested');
    const filePath = path.join(nestedDir, 'data.json');
    fs.mkdirSync(nestedDir, { recursive: true });
    fs.writeFileSync(filePath, '{}', 'utf8');

    // Clean path succeeds (on macOS os.tmpdir() lives under /var -> /private/var)
    assert.doesNotThrow(() => assertNoAncestorSymlinks(filePath, 'clean file'));

    // Explicit /tmp and /var intermediates on macOS
    if (process.platform === 'darwin') {
      const underTmp = path.join('/tmp', `cloutchaser-ancestor-check-${process.pid}-${Date.now()}`);
      assert.doesNotThrow(() => assertNoAncestorSymlinks(underTmp, 'tmp child'));
      const underVar = path.join('/var', `cloutchaser-ancestor-check-${process.pid}-${Date.now()}`);
      assert.doesNotThrow(() => assertNoAncestorSymlinks(underVar, 'var child'));
      // Never skip when /tmp is the leaf itself
      assert.throws(() => assertNoAncestorSymlinks('/tmp', 'tmp leaf'), /Refusing symlink/);
    }

    // Symlinked ancestor directory is rejected
    const linkedParent = path.join(tmp, 'linked-parent');
    fs.symlinkSync(realDir, linkedParent);
    const viaSymlinkAncestor = path.join(linkedParent, 'nested', 'data.json');
    assert.throws(
      () => assertNoAncestorSymlinks(viaSymlinkAncestor, 'via symlink ancestor'),
      /Refusing symlink at via symlink ancestor/
    );

    // Works with stopDir stopping above the real parent
    assert.doesNotThrow(() => assertNoAncestorSymlinks(filePath, 'with stopDir', realDir));
    assert.throws(
      () => assertNoAncestorSymlinks(viaSymlinkAncestor, 'with stopDir symlink', tmp),
      /Refusing symlink/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('assertNoSymlinksInTree rejects nested file symlinks and nested dir symlinks', () => {
  const tmp = makeTempDir();
  try {
    const missing = path.join(tmp, 'missing-tree');
    assert.equal(assertNoSymlinksInTree(missing, 'missing tree'), null);

    // Clean tree passes
    const cleanRoot = path.join(tmp, 'clean');
    fs.mkdirSync(path.join(cleanRoot, 'a', 'b'), { recursive: true });
    fs.writeFileSync(path.join(cleanRoot, 'a', 'b', 'ok.txt'), 'ok', 'utf8');
    const st = assertNoSymlinksInTree(cleanRoot, 'clean tree');
    assert.ok(st && st.isDirectory());

    // Nested file symlink rejected
    const outsideFile = path.join(tmp, 'outside.txt');
    fs.writeFileSync(outsideFile, 'secret', 'utf8');
    const badFileTree = path.join(tmp, 'bad-file-tree');
    fs.mkdirSync(path.join(badFileTree, 'sub'), { recursive: true });
    fs.symlinkSync(outsideFile, path.join(badFileTree, 'sub', 'evil-link.txt'));
    assert.throws(
      () => assertNoSymlinksInTree(badFileTree, 'bad file tree'),
      /Refusing nested symlink in bad file tree/
    );

    // Nested directory symlink rejected
    const outsideDir = path.join(tmp, 'outside-dir');
    fs.mkdirSync(outsideDir);
    const badDirTree = path.join(tmp, 'bad-dir-tree');
    fs.mkdirSync(path.join(badDirTree, 'sub'), { recursive: true });
    fs.symlinkSync(outsideDir, path.join(badDirTree, 'sub', 'evil-dir'));
    assert.throws(
      () => assertNoSymlinksInTree(badDirTree, 'bad dir tree'),
      /Refusing nested symlink in bad dir tree/
    );

    // Root symlink rejected
    const rootLink = path.join(tmp, 'root-link');
    fs.symlinkSync(cleanRoot, rootLink);
    assert.throws(
      () => assertNoSymlinksInTree(rootLink, 'root link'),
      /Refusing symlink at root link/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('readRegularFileBounded reads regular files within limit and rejects symlinks, oversized files, and directories', () => {
  const tmp = makeTempDir();
  try {
    const filePath = path.join(tmp, 'note.txt');
    const content = 'Hello, CloutChaser! ✦';
    fs.writeFileSync(filePath, content, 'utf8');
    const byteLen = Buffer.byteLength(content, 'utf8');

    // Happy path & exact boundary
    assert.equal(readRegularFileBounded(filePath, 1024, 'note'), content);
    assert.equal(readRegularFileBounded(filePath, byteLen, 'note'), content);

    // Empty file with 0 maxBytes
    const emptyFile = path.join(tmp, 'empty.txt');
    fs.writeFileSync(emptyFile, '', 'utf8');
    assert.equal(readRegularFileBounded(emptyFile, 0, 'empty'), '');

    // Exceeds maxBytes rejected
    assert.throws(
      () => readRegularFileBounded(filePath, byteLen - 1, 'note'),
      /exceeds .* byte limit/
    );
    assert.throws(
      () => readRegularFileBounded(filePath, 0, 'note'),
      /exceeds 0 byte limit/
    );

    // Symlink rejected
    const symPath = path.join(tmp, 'note-link.txt');
    fs.symlinkSync(filePath, symPath);
    assert.throws(
      () => readRegularFileBounded(symPath, 1024, 'symlink note'),
      /Refusing symlink/
    );

    // Directory rejected
    const dirPath = path.join(tmp, 'a-dir');
    fs.mkdirSync(dirPath);
    assert.throws(
      () => readRegularFileBounded(dirPath, 1024, 'dir'),
      /must be a regular file/
    );

    // Invalid maxBytes rejected
    assert.throws(
      () => readRegularFileBounded(filePath, -1, 'negative'),
      /Invalid maxBytes/
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('writeAtomicNoFollow writes atomically, preserves mode, rejects leaf symlinks, and cleans up .tmp on error', () => {
  const tmp = makeTempDir();
  try {
    const target = path.join(tmp, 'nested', 'state.json');
    writeAtomicNoFollow(target, '{"ok":true}\n', 'state file', 0o600);
    assert.equal(fs.readFileSync(target, 'utf8'), '{"ok":true}\n');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(target).mode & 0o777, 0o600);
    }

    // Overwrite with Buffer and custom mode
    writeAtomicNoFollow(target, Buffer.from('{"ok":2}\n', 'utf8'), 'state file', 0o640);
    assert.equal(fs.readFileSync(target, 'utf8'), '{"ok":2}\n');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(target).mode & 0o777, 0o640);
    }
    assert.deepEqual(
      listMatching(path.dirname(target), (n) => n.endsWith('.tmp')),
      []
    );

    // Rejects leaf symlink without modifying target
    const realTarget = path.join(tmp, 'real-target.txt');
    fs.writeFileSync(realTarget, 'untouched', 'utf8');
    const symLeaf = path.join(tmp, 'sym-leaf.txt');
    fs.symlinkSync(realTarget, symLeaf);
    assert.throws(
      () => writeAtomicNoFollow(symLeaf, 'overwrite', 'symlink leaf'),
      /Refusing symlink/
    );
    assert.equal(fs.readFileSync(realTarget, 'utf8'), 'untouched');
    assert.deepEqual(
      listMatching(tmp, (n) => n.endsWith('.tmp')),
      []
    );

    // Cleans up .tmp when rename fails (target is an existing directory)
    const dirTarget = path.join(tmp, 'dir-as-target');
    fs.mkdirSync(dirTarget);
    assert.throws(() => writeAtomicNoFollow(dirTarget, 'payload', 'dir target'));
    assert.deepEqual(
      listMatching(tmp, (n) => n.endsWith('.tmp')),
      [],
      'must leave zero .tmp files after rename failure'
    );

    // Does NOT clobber a pre-existing foreign file if openSync hits EEXIST
    const collisionDir = path.join(tmp, 'eexist-check');
    fs.mkdirSync(collisionDir);
    const collisionTarget = path.join(collisionDir, 'out.txt');
    const fixedHex = 'aabbccddeeff';
    const foreignTmp = `${collisionTarget}.${process.pid}.${fixedHex}.tmp`;
    fs.writeFileSync(foreignTmp, 'foreign-owner-data', 'utf8');

    const origRandomBytes = crypto.randomBytes;
    crypto.randomBytes = () => Buffer.from(fixedHex, 'hex');
    try {
      assert.throws(
        () => writeAtomicNoFollow(collisionTarget, 'new-data', 'collision'),
        (err) => err && err.code === 'EEXIST'
      );
    } finally {
      crypto.randomBytes = origRandomBytes;
    }
    assert.equal(
      fs.readFileSync(foreignTmp, 'utf8'),
      'foreign-owner-data',
      'must not unlink or modify foreign file on EEXIST'
    );

    // Rejects non-string/non-Buffer content
    assert.throws(
      () => writeAtomicNoFollow(target, { bad: true }, 'bad content'),
      TypeError
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('appendFileNoFollow appends cleanly and rejects symlinks and directories', () => {
  const tmp = makeTempDir();
  try {
    const logPath = path.join(tmp, 'logs', 'inbox.jsonl');
    appendFileNoFollow(logPath, '{"n":1}\n', 'inbox log', 0o600);
    appendFileNoFollow(logPath, Buffer.from('{"n":2}\n', 'utf8'), 'inbox log', 0o600);
    assert.equal(fs.readFileSync(logPath, 'utf8'), '{"n":1}\n{"n":2}\n');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(logPath).mode & 0o777, 0o600);
    }

    // Rejects leaf symlink without modifying external file
    const outside = path.join(tmp, 'outside.jsonl');
    fs.writeFileSync(outside, 'original\n', 'utf8');
    const symLog = path.join(tmp, 'sym.jsonl');
    fs.symlinkSync(outside, symLog);
    assert.throws(
      () => appendFileNoFollow(symLog, 'injected\n', 'symlink log'),
      /Refusing symlink/
    );
    assert.equal(fs.readFileSync(outside, 'utf8'), 'original\n');

    // Rejects symlinked ancestor
    const realSub = path.join(tmp, 'real-sub');
    fs.mkdirSync(realSub);
    const linkSub = path.join(tmp, 'link-sub');
    fs.symlinkSync(realSub, linkSub);
    assert.throws(
      () => appendFileNoFollow(path.join(linkSub, 'a.log'), 'line\n', 'ancestor link'),
      /Refusing symlink/
    );

    // Rejects existing directory
    assert.throws(() => appendFileNoFollow(realSub, 'line\n', 'dir target'));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('copyTreeSafe copies nested items like .crew/sparks.example.yaml and supports direct copy when items is null', () => {
  const tmp = makeTempDir();
  try {
    const srcRoot = path.join(tmp, 'src');
    fs.mkdirSync(path.join(srcRoot, 'hooks'), { recursive: true });
    fs.mkdirSync(path.join(srcRoot, '.crew'), { recursive: true });
    fs.mkdirSync(path.join(srcRoot, '.github', 'plugin'), { recursive: true });
    fs.writeFileSync(path.join(srcRoot, 'hooks', 'guard.js'), '// guard\n', 'utf8');
    fs.writeFileSync(path.join(srcRoot, '.crew', 'sparks.example.yaml'), 'spark: true\n', 'utf8');
    fs.writeFileSync(path.join(srcRoot, '.github', 'plugin', 'manifest.json'), '{"v":1}\n', 'utf8');
    fs.writeFileSync(path.join(srcRoot, 'ignored.txt'), 'not copied\n', 'utf8');

    const destParent = path.join(tmp, 'dest-root');
    const destDir = path.join(destParent, 'plugin');

    copyTreeSafe(
      srcRoot,
      destDir,
      ['hooks', '.crew/sparks.example.yaml', '.github/plugin', 'nonexistent-optional'],
      'plugin dir'
    );

    assert.equal(fs.readFileSync(path.join(destDir, 'hooks', 'guard.js'), 'utf8'), '// guard\n');
    assert.equal(
      fs.readFileSync(path.join(destDir, '.crew', 'sparks.example.yaml'), 'utf8'),
      'spark: true\n'
    );
    assert.equal(
      fs.readFileSync(path.join(destDir, '.github', 'plugin', 'manifest.json'), 'utf8'),
      '{"v":1}\n'
    );
    assert.equal(fs.existsSync(path.join(destDir, 'ignored.txt')), false);
    assert.deepEqual(
      listMatching(destParent, (n) => n.startsWith('.cloutchaser-')),
      [],
      'no staging or backup dirs left behind'
    );

    // Direct directory copy when items is null
    const directDest = path.join(destParent, 'direct-dir');
    copyTreeSafe(path.join(srcRoot, 'hooks'), directDest, null, 'direct dir');
    assert.equal(fs.readFileSync(path.join(directDest, 'guard.js'), 'utf8'), '// guard\n');

    // Direct single-file copy when items is undefined
    const directFileDest = path.join(destParent, 'direct-file.yaml');
    copyTreeSafe(
      path.join(srcRoot, '.crew', 'sparks.example.yaml'),
      directFileDest,
      undefined,
      'direct file'
    );
    assert.equal(fs.readFileSync(directFileDest, 'utf8'), 'spark: true\n');

    // Replacing an existing clean destination swaps cleanly with zero backup/staging leftovers
    fs.writeFileSync(path.join(srcRoot, 'hooks', 'guard.js'), '// guard v2\n', 'utf8');
    copyTreeSafe(srcRoot, destDir, ['hooks'], 'plugin dir');
    assert.equal(fs.readFileSync(path.join(destDir, 'hooks', 'guard.js'), 'utf8'), '// guard v2\n');
    assert.equal(fs.existsSync(path.join(destDir, '.crew')), false);
    assert.deepEqual(
      listMatching(destParent, (n) => n.startsWith('.cloutchaser-')),
      []
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('copyTreeSafe rejects pre-existing nested symlink in destination without touching external target', () => {
  const tmp = makeTempDir();
  try {
    const srcRoot = path.join(tmp, 'src');
    fs.mkdirSync(path.join(srcRoot, 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(srcRoot, 'hooks', 'a.js'), 'new', 'utf8');

    const outsideDir = path.join(tmp, 'outside');
    fs.mkdirSync(outsideDir);
    const outsideFile = path.join(outsideDir, 'precious.txt');
    fs.writeFileSync(outsideFile, 'do-not-touch', 'utf8');

    const destParent = path.join(tmp, 'dest-parent');
    const destDir = path.join(destParent, 'installed');
    fs.mkdirSync(path.join(destDir, 'hooks'), { recursive: true });
    fs.symlinkSync(outsideFile, path.join(destDir, 'hooks', 'evil-link.txt'));

    assert.throws(
      () => copyTreeSafe(srcRoot, destDir, ['hooks'], 'plugin dir'),
      /Refusing nested symlink in plugin dir/
    );

    assert.equal(fs.readFileSync(outsideFile, 'utf8'), 'do-not-touch');
    assert.equal(fs.lstatSync(path.join(destDir, 'hooks', 'evil-link.txt')).isSymbolicLink(), true);
    assert.deepEqual(
      listMatching(destParent, (n) => n.startsWith('.cloutchaser-')),
      [],
      'no staging directory created or left behind'
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('copyTreeSafe preserves dereference: false (rejects source symlinks) and cleans up staging dir on failure', () => {
  const tmp = makeTempDir();
  try {
    const outsideSecret = path.join(tmp, 'outside-secret.txt');
    fs.writeFileSync(outsideSecret, 'TOP-SECRET', 'utf8');

    const srcRoot = path.join(tmp, 'src-with-symlink');
    fs.mkdirSync(path.join(srcRoot, 'hooks'), { recursive: true });
    fs.writeFileSync(path.join(srcRoot, 'hooks', 'legit.js'), 'ok', 'utf8');
    // Nested symlink inside copied directory: dereference: false copies it as a symlink,
    // which assertNoSymlinksInTree(stageDir) then catches and rejects.
    fs.symlinkSync(outsideSecret, path.join(srcRoot, 'hooks', 'exfil.txt'));

    const destParent = path.join(tmp, 'dest-parent');
    const destDir = path.join(destParent, 'plugin');
    fs.mkdirSync(destDir, { recursive: true });
    fs.writeFileSync(path.join(destDir, 'previous.txt'), 'keep-me', 'utf8');

    assert.throws(
      () => copyTreeSafe(srcRoot, destDir, ['hooks'], 'plugin dir'),
      /Refusing nested symlink in plugin dir/
    );

    // Destination remains completely untouched and staging dir is cleaned up
    assert.equal(fs.readFileSync(path.join(destDir, 'previous.txt'), 'utf8'), 'keep-me');
    assert.equal(fs.existsSync(path.join(destDir, 'hooks', 'exfil.txt')), false);
    assert.deepEqual(
      listMatching(destParent, (n) => n.startsWith('.cloutchaser-')),
      [],
      'staging dir must be cleaned up on failure'
    );

    // Path traversal item is rejected and staging dir is cleaned up
    assert.throws(
      () => copyTreeSafe(srcRoot, destDir, ['../outside-secret.txt'], 'plugin dir'),
      /escapes root/
    );
    assert.deepEqual(
      listMatching(destParent, (n) => n.startsWith('.cloutchaser-')),
      [],
      'staging dir must be cleaned up on traversal error'
    );
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('getHomeDir and resolveCrewConfigDir honor env precedence', () => {
  assert.equal(getHomeDir({ HOME: '/custom/home' }), '/custom/home');
  assert.equal(getHomeDir({ HOME: '   ', USERPROFILE: '/win/home' }), '/win/home');

  assert.equal(
    resolveCrewConfigDir({ CREW_CONFIG_DIR: '/explicit/crew', HOME: '/ignored' }),
    path.resolve('/explicit/crew')
  );
  assert.equal(
    resolveCrewConfigDir({ XDG_CONFIG_HOME: '/xdg/cfg', HOME: '/ignored' }),
    path.join(path.resolve('/xdg/cfg'), 'crew')
  );
  assert.equal(
    resolveCrewConfigDir({ HOME: '/users/tester' }),
    path.join('/users/tester', '.config', 'crew')
  );
});
