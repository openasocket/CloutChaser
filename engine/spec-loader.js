'use strict';
/**
 * Enclave-safe offline dataset and local spec loader for CloutChaser.
 *
 * Resolves SHA-256-verified dataset bundles under:
 *   - Commercial: `$CREW_CONFIG_DIR/datasets/<datasetId>/current.json`
 *   - Enclave:    `$CREW_CONFIG_DIR/enclaves/<enclaveId>/datasets/<datasetId>/current.json`
 *
 * Enforces `lib/fs-safe.js` ancestor/leaf symlink rejection and `O_NOFOLLOW` bounded
 * regular-file reads, constant-time SHA-256 verification before JSON parsing (fail-closed
 * on mismatch, missing digest, path escape, or symlink traversal), strict enclave
 * compartment isolation (zero cross-enclave or commercial bleed), graceful local fallback
 * to bundled `engine/specs/*.json` when no external dataset is installed, and hard
 * `<= 8 KiB` bounded JSON output serialization.
 *
 * Strictly offline: zero outbound network I/O, zero subprocesses, zero disk mutations.
 */

const crypto = require('crypto');
const path = require('path');
const {
  isPlainObject,
  resolveCrewConfigDir,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
} = require('../lib/fs-safe');

const MAX_QUERY_OUTPUT_BYTES = 8192;
const MAX_POINTER_BYTES = 16 * 1024;
const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;
const MIN_BOUND_JSON_BYTES = 64;

const PLATFORM_SPECS_DATASET_ID = 'cloutchaser-platform-specs';
const INJECTION_FIXTURES_DATASET_ID = 'cloutchaser-injection-fixtures';
const LOCAL_SPECS_DIR = path.join(__dirname, 'specs');

const DATASET_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ENCLAVE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const WINDOWS_RESERVED_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

const PLATFORM_ALIASES = Object.freeze({
  twitter: 'x',
  bsky: 'bluesky',
  hackernews: 'hn',
  'hacker-news': 'hn',
  yt: 'youtube',
});

const SPEC_CATALOG = Object.freeze([
  Object.freeze({
    datasetId: PLATFORM_SPECS_DATASET_ID,
    kind: 'platform-specs',
    localFile: 'platforms.json',
    schemaVersion: 1,
  }),
  Object.freeze({
    datasetId: INJECTION_FIXTURES_DATASET_ID,
    kind: 'injection-fixtures',
    localFile: 'injection-fixtures.json',
    schemaVersion: 1,
  }),
]);

const BOUND_PRIORITY_KEYS = Object.freeze([
  'truncated',
  'originalBytes',
  'maxBytes',
  'fullReportPath',
  'ok',
  'status',
  'source',
  'scope',
  'enclaveId',
  'platform',
  'kind',
  'trustStep',
  'verdict',
  'gates',
  'tripCrisisBreaker',
  'isThreat',
  'isInjection',
  'isCrisis',
  'crisisType',
  'schemaVersion',
  'datasetId',
  'summary',
  'error',
]);

function makeLoaderError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function isReservedDeviceSegment(segment) {
  return WINDOWS_RESERVED_RE.test(String(segment || '').trim());
}

/**
 * Compute lowercase 64-character hex SHA-256 over UTF-8 text or a Buffer.
 */
function sha256Hex(input) {
  if (typeof input !== 'string' && !Buffer.isBuffer(input)) {
    throw new TypeError('sha256Hex expects a string or Buffer');
  }
  return crypto.createHash('sha256').update(input, typeof input === 'string' ? 'utf8' : undefined).digest('hex');
}

/**
 * Validate and normalize a 64-character ASCII hex SHA-256 digest.
 */
function validateSha256Hex(raw, label = 'sha256') {
  if (typeof raw !== 'string') {
    throw makeLoaderError('ERR_SPEC_INVALID_SHA256', `Invalid ${label}: expected 64-character hex string`);
  }
  const trimmed = raw.trim();
  if (!SHA256_HEX_RE.test(trimmed)) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_SHA256',
      `Invalid ${label}: expected 64 ASCII hexadecimal characters`
    );
  }
  return trimmed.toLowerCase();
}

/**
 * Compare two 64-character hex SHA-256 digests in constant time via `crypto.timingSafeEqual`.
 */
function verifySha256ConstantTime(expectedHex, actualHex) {
  if (typeof expectedHex !== 'string' || typeof actualHex !== 'string') {
    return false;
  }
  const exp = expectedHex.trim();
  const act = actualHex.trim();
  if (!SHA256_HEX_RE.test(exp) || !SHA256_HEX_RE.test(act)) {
    return false;
  }
  const expBuf = Buffer.from(exp, 'hex');
  const actBuf = Buffer.from(act, 'hex');
  if (expBuf.length !== 32 || actBuf.length !== 32) {
    return false;
  }
  return crypto.timingSafeEqual(expBuf, actBuf);
}

/**
 * Validate a dataset identifier (`^[a-z0-9][a-z0-9-]{0,63}$`, no traversal or reserved names).
 */
function validateDatasetId(datasetId) {
  if (typeof datasetId !== 'string') {
    throw makeLoaderError('ERR_SPEC_INVALID_ID', 'Invalid datasetId: expected non-empty string');
  }
  if (
    !DATASET_ID_RE.test(datasetId) ||
    datasetId.includes('..') ||
    datasetId.includes('\0') ||
    isReservedDeviceSegment(datasetId)
  ) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_ID',
      `Invalid datasetId "${datasetId.slice(0, 48)}": must match /^[a-z0-9][a-z0-9-]{0,63}$/`
    );
  }
  return datasetId;
}

/**
 * Validate an enclave compartment identifier (`^[a-z0-9][a-z0-9_-]{0,63}$/i`).
 */
function validateEnclaveId(enclaveId) {
  if (typeof enclaveId !== 'string') {
    throw makeLoaderError('ERR_SPEC_INVALID_ENCLAVE_ID', 'Invalid enclaveId: expected non-empty string');
  }
  if (
    !ENCLAVE_ID_RE.test(enclaveId) ||
    enclaveId.includes('..') ||
    enclaveId.includes('\0') ||
    isReservedDeviceSegment(enclaveId)
  ) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_ENCLAVE_ID',
      `Invalid enclaveId "${enclaveId.slice(0, 48)}": must match /^[a-z0-9][a-z0-9_-]{0,63}$/i`
    );
  }
  return enclaveId;
}

/**
 * Validate a dataset version directory segment (`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`).
 */
function validateVersion(version) {
  if (typeof version !== 'string') {
    throw makeLoaderError('ERR_SPEC_INVALID_VERSION', 'Invalid dataset version: expected non-empty string');
  }
  if (
    !VERSION_RE.test(version) ||
    version.includes('..') ||
    version.includes('\0') ||
    version.endsWith('.') ||
    version.endsWith(' ') ||
    isReservedDeviceSegment(version)
  ) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_VERSION',
      `Invalid dataset version "${version.slice(0, 48)}"`
    );
  }
  return version;
}

function assertContainedPath(rootDir, candidatePath, label) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedCandidate = path.resolve(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedCandidate);
  if (!rel || rel === '.' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw makeLoaderError('ERR_SPEC_PATH_ESCAPE', `Refusing ${label} escaping container root`);
  }
  return resolvedCandidate;
}

function resolveRelativeBundlePath(datasetDir, pointer) {
  if (typeof pointer.bundleFile !== 'string' || !pointer.bundleFile.trim()) {
    throw makeLoaderError('ERR_SPEC_INVALID_BUNDLE', 'Pointer bundleFile must be a non-empty relative path');
  }
  const bundleFile = pointer.bundleFile;
  if (
    bundleFile.includes('\0') ||
    bundleFile.includes('\\') ||
    bundleFile.includes(':') ||
    bundleFile.startsWith('/') ||
    path.isAbsolute(bundleFile)
  ) {
    throw makeLoaderError('ERR_SPEC_PATH_ESCAPE', `Invalid pointer bundleFile "${bundleFile.slice(0, 48)}"`);
  }

  const rawSegments = bundleFile.split('/');
  for (const seg of rawSegments) {
    if (!seg || seg === '.' || seg === '..' || isReservedDeviceSegment(seg)) {
      throw makeLoaderError('ERR_SPEC_PATH_ESCAPE', `Invalid path segment in bundleFile "${bundleFile.slice(0, 48)}"`);
    }
  }

  const hasVersion =
    pointer.version !== undefined && pointer.version !== null && String(pointer.version) !== '';
  let candidate;
  if (hasVersion) {
    const version = validateVersion(String(pointer.version));
    if (rawSegments.length === 1) {
      candidate = path.join(datasetDir, version, rawSegments[0]);
    } else {
      candidate = path.join(datasetDir, ...rawSegments);
    }
  } else {
    candidate = path.join(datasetDir, ...rawSegments);
  }

  return assertContainedPath(datasetDir, candidate, 'dataset bundle');
}

/**
 * Resolve the datasets root directory for either commercial or enclave-scoped lookup.
 * Enforces strict compartment separation: enclave lookups NEVER fall through to
 * commercial `$CREW_CONFIG_DIR/datasets/` or sibling enclaves.
 */
function resolveDatasetRoot(options = {}) {
  const env = options.env || process.env;
  const configDir =
    typeof options.crewConfigDir === 'string' && options.crewConfigDir.trim()
      ? path.resolve(options.crewConfigDir.trim())
      : resolveCrewConfigDir(env);

  const hasEnclave =
    options.enclaveId !== undefined &&
    options.enclaveId !== null &&
    options.enclaveId !== '';

  if (!hasEnclave) {
    return {
      configDir,
      datasetsRoot: path.join(configDir, 'datasets'),
      scope: 'commercial',
      isEnclave: false,
      enclaveId: null,
    };
  }

  const enclaveId = validateEnclaveId(options.enclaveId);
  return {
    configDir,
    datasetsRoot: path.join(configDir, 'enclaves', enclaveId, 'datasets'),
    scope: `enclave:${enclaveId}`,
    isEnclave: true,
    enclaveId,
  };
}

function parseJsonStrict(rawText, label) {
  try {
    return JSON.parse(rawText);
  } catch (err) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_JSON',
      `Failed to parse ${label} as JSON: ${err && err.message ? err.message : String(err)}`
    );
  }
}

function verifyDigestOrThrow(datasetId, expectedHex, actualHex, label) {
  const normalizedExpected = validateSha256Hex(expectedHex, `${label} sha256`);
  if (!verifySha256ConstantTime(normalizedExpected, actualHex)) {
    throw makeLoaderError(
      'ERR_SPEC_CHECKSUM_MISMATCH',
      `SHA-256 verification failed for dataset "${datasetId}" (${label}): expected ${normalizedExpected}, got ${actualHex}`
    );
  }
  return normalizedExpected;
}

function verifyPointerAndReadBundle(datasetId, datasetDir, datasetsRoot, pointer, options, maxBundleBytes) {
  if (pointer.schemaVersion !== undefined && pointer.schemaVersion !== 1) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_BUNDLE',
      `Unsupported pointer schemaVersion "${pointer.schemaVersion}" for dataset "${datasetId}"`
    );
  }

  const pointerId = pointer.id !== undefined ? pointer.id : pointer.datasetId;
  if (pointerId !== datasetId) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_BUNDLE',
      `Pointer dataset id "${String(pointerId || '')}" does not match "${datasetId}"`
    );
  }

  const expectedPointerSha = validateSha256Hex(pointer.sha256, 'pointer.sha256');
  const bundlePath = resolveRelativeBundlePath(datasetDir, pointer);

  assertNoAncestorSymlinks(bundlePath, 'dataset bundle', datasetsRoot);
  const bundleStat = assertNotSymlinkIfExists(bundlePath, 'dataset bundle', 'file');
  if (!bundleStat) {
    throw makeLoaderError(
      'ERR_SPEC_BUNDLE_NOT_FOUND',
      `Referenced bundle file missing for dataset "${datasetId}"`
    );
  }

  const bundleRaw = readRegularFileBounded(bundlePath, maxBundleBytes, 'dataset bundle', datasetsRoot);
  if (bundleRaw.length === 0) {
    throw makeLoaderError('ERR_SPEC_INVALID_BUNDLE', `Dataset "${datasetId}" bundle file is empty`);
  }

  const actualSha256 = sha256Hex(bundleRaw);
  // Strictly verify SHA-256 before parsing untrusted bundle bytes.
  verifyDigestOrThrow(datasetId, expectedPointerSha, actualSha256, 'pointer');

  if (options.expectedSha256 !== undefined && options.expectedSha256 !== null && options.expectedSha256 !== '') {
    verifyDigestOrThrow(datasetId, options.expectedSha256, actualSha256, 'expectedSha256');
  }

  const actualBytes = Buffer.byteLength(bundleRaw, 'utf8');
  if (pointer.bytes !== undefined && pointer.bytes !== null) {
    if (!Number.isInteger(pointer.bytes) || pointer.bytes !== actualBytes) {
      throw makeLoaderError(
        'ERR_SPEC_SIZE_MISMATCH',
        `Dataset "${datasetId}" bundle byte size mismatch (expected ${pointer.bytes}, got ${actualBytes})`
      );
    }
  }

  const payload = parseJsonStrict(bundleRaw, `dataset "${datasetId}" bundle`);
  if (!isPlainObject(payload)) {
    throw makeLoaderError('ERR_SPEC_INVALID_BUNDLE', `Dataset "${datasetId}" bundle must be a JSON object`);
  }

  return {
    data: payload,
    sha256: actualSha256,
    bytes: actualBytes,
    version: typeof pointer.version === 'string' && pointer.version ? pointer.version : payload.updatedAt || null,
  };
}

/**
 * Try to load a verified dataset bundle from `$CREW_CONFIG_DIR/datasets/<datasetId>/current.json`
 * (or enclave-scoped `$CREW_CONFIG_DIR/enclaves/<enclaveId>/datasets/<datasetId>/current.json`).
 *
 * Returns `null` ONLY when no external bundle is installed AND zero symlinks exist on the path.
 * Throws fail-closed on symlink traversal, path escape, missing digest, checksum mismatch, or
 * corrupt bundle format.
 */
function tryLoadExternalDataset(datasetId, rootInfo, options = {}) {
  const { datasetsRoot, scope, enclaveId } = rootInfo;
  const maxBundleBytes =
    Number.isInteger(options.maxBundleBytes) && options.maxBundleBytes > 0
      ? Math.min(options.maxBundleBytes, MAX_BUNDLE_BYTES)
      : MAX_BUNDLE_BYTES;

  // Reject any symlink on the ancestor chain or datasetsRoot leaf itself (fail closed).
  assertNoAncestorSymlinks(datasetsRoot, 'datasets root');
  const rootStat = assertNotSymlinkIfExists(datasetsRoot, 'datasets root', 'dir');
  if (!rootStat) {
    return null;
  }

  const datasetDir = assertContainedPath(datasetsRoot, path.join(datasetsRoot, datasetId), 'dataset directory');
  assertNoAncestorSymlinks(datasetDir, 'dataset directory', datasetsRoot);
  const dirStat = assertNotSymlinkIfExists(datasetDir, 'dataset directory', 'dir');
  if (!dirStat) {
    return null;
  }

  const manifestPath = assertContainedPath(datasetDir, path.join(datasetDir, 'manifest.json'), 'dataset manifest');
  const currentPath = assertContainedPath(datasetDir, path.join(datasetDir, 'current.json'), 'dataset current.json');

  const manifestStat = assertNotSymlinkIfExists(manifestPath, 'dataset manifest', 'file');
  const currentStat = assertNotSymlinkIfExists(currentPath, 'dataset current.json', 'file');

  if (!currentStat) {
    if (manifestStat) {
      throw makeLoaderError(
        'ERR_SPEC_INCOMPLETE_BUNDLE',
        `Dataset "${datasetId}" has manifest.json without current.json`
      );
    }
    return null;
  }

  // Case 1: Sibling manifest.json pins the SHA-256 digest of current.json.
  if (manifestStat) {
    const manifestRaw = readRegularFileBounded(manifestPath, MAX_POINTER_BYTES, 'dataset manifest', datasetsRoot);
    const manifest = parseJsonStrict(manifestRaw, `dataset "${datasetId}" manifest.json`);
    if (!isPlainObject(manifest)) {
      throw makeLoaderError('ERR_SPEC_INVALID_BUNDLE', `Dataset "${datasetId}" manifest.json must be a JSON object`);
    }
    const manifestId = manifest.id !== undefined ? manifest.id : manifest.datasetId;
    if (manifestId !== undefined && manifestId !== datasetId) {
      throw makeLoaderError(
        'ERR_SPEC_INVALID_BUNDLE',
        `Manifest dataset id "${String(manifestId)}" does not match "${datasetId}"`
      );
    }

    const expectedManifestSha = validateSha256Hex(manifest.sha256, 'manifest.sha256');
    const currentRaw = readRegularFileBounded(currentPath, maxBundleBytes, 'dataset current.json', datasetsRoot);
    const actualCurrentSha = sha256Hex(currentRaw);

    // Verify SHA-256 BEFORE parsing current.json.
    verifyDigestOrThrow(datasetId, expectedManifestSha, actualCurrentSha, 'manifest');
    if (options.expectedSha256 !== undefined && options.expectedSha256 !== null && options.expectedSha256 !== '') {
      verifyDigestOrThrow(datasetId, options.expectedSha256, actualCurrentSha, 'expectedSha256');
    }

    const currentBytes = Buffer.byteLength(currentRaw, 'utf8');
    if (manifest.bytes !== undefined && manifest.bytes !== null) {
      if (!Number.isInteger(manifest.bytes) || manifest.bytes !== currentBytes) {
        throw makeLoaderError(
          'ERR_SPEC_SIZE_MISMATCH',
          `Dataset "${datasetId}" current.json byte size mismatch (expected ${manifest.bytes}, got ${currentBytes})`
        );
      }
    }

    const parsedCurrent = parseJsonStrict(currentRaw, `dataset "${datasetId}" current.json`);
    if (!isPlainObject(parsedCurrent)) {
      throw makeLoaderError('ERR_SPEC_INVALID_BUNDLE', `Dataset "${datasetId}" current.json must be a JSON object`);
    }

    // If current.json is itself a Crew pointer pointing to <version>/bundle.json, verify the bundle too.
    if (typeof parsedCurrent.bundleFile === 'string' && typeof parsedCurrent.sha256 === 'string') {
      const resolved = verifyPointerAndReadBundle(
        datasetId,
        datasetDir,
        datasetsRoot,
        parsedCurrent,
        options,
        maxBundleBytes
      );
      return {
        data: resolved.data,
        meta: {
          source: 'crew-dataset',
          datasetId,
          schemaVersion: resolved.data.schemaVersion ?? null,
          version: resolved.version,
          sha256: resolved.sha256,
          bytes: resolved.bytes,
          scope,
          enclaveId,
          verified: true,
        },
      };
    }

    return {
      data: parsedCurrent,
      meta: {
        source: 'crew-dataset',
        datasetId,
        schemaVersion: parsedCurrent.schemaVersion ?? null,
        version: typeof manifest.version === 'string' && manifest.version ? manifest.version : parsedCurrent.updatedAt || null,
        sha256: actualCurrentSha,
        bytes: currentBytes,
        scope,
        enclaveId,
        verified: true,
      },
    };
  }

  // Case 2: No sibling manifest.json. Either current.json is a Crew activation pointer
  // (`{ schemaVersion: 1, id, version, bundleFile, sha256 }`) or directly pinned via `options.expectedSha256`.
  const currentRaw = readRegularFileBounded(currentPath, maxBundleBytes, 'dataset current.json', datasetsRoot);
  const currentBytes = Buffer.byteLength(currentRaw, 'utf8');
  const hasExpectedOption =
    options.expectedSha256 !== undefined &&
    options.expectedSha256 !== null &&
    options.expectedSha256 !== '';

  if (hasExpectedOption) {
    const normalizedExpected = validateSha256Hex(options.expectedSha256, 'expectedSha256');
    const actualCurrentSha = sha256Hex(currentRaw);
    if (verifySha256ConstantTime(normalizedExpected, actualCurrentSha)) {
      const parsed = parseJsonStrict(currentRaw, `dataset "${datasetId}" current.json`);
      if (!isPlainObject(parsed)) {
        throw makeLoaderError('ERR_SPEC_INVALID_BUNDLE', `Dataset "${datasetId}" current.json must be a JSON object`);
      }
      if (typeof parsed.bundleFile === 'string' && typeof parsed.sha256 === 'string') {
        const resolved = verifyPointerAndReadBundle(
          datasetId,
          datasetDir,
          datasetsRoot,
          parsed,
          { ...options, expectedSha256: undefined },
          maxBundleBytes
        );
        return {
          data: resolved.data,
          meta: {
            source: 'crew-dataset',
            datasetId,
            schemaVersion: resolved.data.schemaVersion ?? null,
            version: resolved.version,
            sha256: resolved.sha256,
            bytes: resolved.bytes,
            scope,
            enclaveId,
            verified: true,
          },
        };
      }
      return {
        data: parsed,
        meta: {
          source: 'crew-dataset',
          datasetId,
          schemaVersion: parsed.schemaVersion ?? null,
          version: parsed.updatedAt || null,
          sha256: actualCurrentSha,
          bytes: currentBytes,
          scope,
          enclaveId,
          verified: true,
        },
      };
    }
  }

  if (currentBytes > MAX_POINTER_BYTES) {
    if (hasExpectedOption) {
      throw makeLoaderError(
        'ERR_SPEC_CHECKSUM_MISMATCH',
        `SHA-256 verification failed for dataset "${datasetId}" (current.json)`
      );
    }
    throw makeLoaderError(
      'ERR_SPEC_MISSING_DIGEST',
      `Refusing unverified dataset "${datasetId}": current.json exceeds ${MAX_POINTER_BYTES} byte pointer cap without manifest.json`
    );
  }

  const pointer = parseJsonStrict(currentRaw, `dataset "${datasetId}" current.json`);
  if (!isPlainObject(pointer) || typeof pointer.bundleFile !== 'string') {
    if (hasExpectedOption) {
      throw makeLoaderError(
        'ERR_SPEC_CHECKSUM_MISMATCH',
        `SHA-256 verification failed for dataset "${datasetId}" (current.json)`
      );
    }
    throw makeLoaderError(
      'ERR_SPEC_MISSING_DIGEST',
      `Refusing unverified dataset "${datasetId}": missing manifest.json or Crew pointer bundleFile + sha256`
    );
  }

  const resolved = verifyPointerAndReadBundle(
    datasetId,
    datasetDir,
    datasetsRoot,
    pointer,
    options,
    maxBundleBytes
  );
  return {
    data: resolved.data,
    meta: {
      source: 'crew-dataset',
      datasetId,
      schemaVersion: resolved.data.schemaVersion ?? null,
      version: resolved.version,
      sha256: resolved.sha256,
      bytes: resolved.bytes,
      scope,
      enclaveId,
      verified: true,
    },
  };
}

/**
 * Load a dataset from `$CREW_CONFIG_DIR` (or enclave compartment) with graceful fallback
 * to a bundled local spec file under `engine/specs/`.
 */
function loadDatasetBundle(datasetId, localFallbackPath, options = {}) {
  validateDatasetId(datasetId);
  const rootInfo = resolveDatasetRoot(options);
  const external = tryLoadExternalDataset(datasetId, rootInfo, options);
  if (external) {
    return external;
  }

  if (options.allowFallback === false) {
    throw makeLoaderError(
      'ERR_SPEC_NOT_INSTALLED',
      `Dataset "${datasetId}" is not installed in ${rootInfo.scope} and local fallback is disabled`
    );
  }

  const maxBundleBytes =
    Number.isInteger(options.maxBundleBytes) && options.maxBundleBytes > 0
      ? Math.min(options.maxBundleBytes, MAX_BUNDLE_BYTES)
      : MAX_BUNDLE_BYTES;

  const fallbackPath = assertContainedPath(LOCAL_SPECS_DIR, localFallbackPath, 'local fallback spec');
  assertNoAncestorSymlinks(fallbackPath, 'local spec file', LOCAL_SPECS_DIR);
  const localRaw = readRegularFileBounded(fallbackPath, maxBundleBytes, 'local spec file', LOCAL_SPECS_DIR);
  const localSha256 = sha256Hex(localRaw);
  const payload = parseJsonStrict(localRaw, `local spec "${datasetId}"`);
  if (!isPlainObject(payload)) {
    throw makeLoaderError('ERR_SPEC_INVALID_BUNDLE', `Local spec "${datasetId}" must be a JSON object`);
  }

  return {
    data: payload,
    meta: {
      source: 'local-fallback',
      datasetId,
      schemaVersion: payload.schemaVersion ?? null,
      version: payload.updatedAt || null,
      sha256: localSha256,
      bytes: Buffer.byteLength(localRaw, 'utf8'),
      scope: rootInfo.scope,
      enclaveId: rootInfo.enclaveId,
      verified: true,
    },
  };
}

function assertValidPlatformSpecsPayload(data) {
  if (!isPlainObject(data) || data.schemaVersion !== 1 || !isPlainObject(data.platforms)) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_SCHEMA',
      'Invalid platform specs schema: expected schemaVersion 1 and platforms object'
    );
  }
  const keys = Object.keys(data.platforms);
  if (keys.length === 0) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_SCHEMA',
      'Invalid platform specs schema: platforms map must not be empty'
    );
  }
}

function assertValidInjectionFixturesPayload(data) {
  if (!isPlainObject(data) || data.schemaVersion !== 1 || !Array.isArray(data.fixtures)) {
    throw makeLoaderError(
      'ERR_SPEC_INVALID_SCHEMA',
      'Invalid injection fixtures schema: expected schemaVersion 1 and fixtures array'
    );
  }
}

/**
 * Load all platform spec records from `$CREW_CONFIG_DIR/datasets/` (or enclave) with
 * graceful local fallback to `engine/specs/platforms.json`.
 */
function loadPlatformSpecs(options = {}) {
  const datasetId = options.datasetId || PLATFORM_SPECS_DATASET_ID;
  const localPath = path.join(LOCAL_SPECS_DIR, 'platforms.json');
  const { data, meta } = loadDatasetBundle(datasetId, localPath, options);
  assertValidPlatformSpecsPayload(data);

  return {
    source: meta.source,
    meta,
    schemaVersion: data.schemaVersion,
    datasetId: data.datasetId || datasetId,
    updatedAt: data.updatedAt || null,
    themeBackdrops: isPlainObject(data.themeBackdrops) ? data.themeBackdrops : null,
    dualThemeContrastDefaults: isPlainObject(data.dualThemeContrastDefaults)
      ? data.dualThemeContrastDefaults
      : null,
    platforms: data.platforms,
  };
}

/**
 * Fetch a single normalized platform spec record (`x`, `linkedin`, `bluesky`, `threads`,
 * `mastodon`, `reddit`, `hn`, `youtube`). Returns `null` when unknown (unless `throwIfNotFound`).
 */
function getPlatformSpec(platformId, options = {}) {
  const raw = typeof platformId === 'string' ? platformId.trim().toLowerCase() : '';
  const loaded = loadPlatformSpecs(options);

  let resolvedKey = null;
  if (raw && Object.prototype.hasOwnProperty.call(loaded.platforms, raw)) {
    resolvedKey = raw;
  } else if (raw && Object.prototype.hasOwnProperty.call(PLATFORM_ALIASES, raw)) {
    const aliasTarget = PLATFORM_ALIASES[raw];
    if (Object.prototype.hasOwnProperty.call(loaded.platforms, aliasTarget)) {
      resolvedKey = aliasTarget;
    }
  }

  if (!resolvedKey) {
    if (options.throwIfNotFound) {
      throw makeLoaderError(
        'ERR_SPEC_UNKNOWN_PLATFORM',
        `Unknown platform "${String(platformId || '').slice(0, 32)}"`
      );
    }
    return null;
  }

  return {
    ...loaded.platforms[resolvedKey],
    themeBackdrops: loaded.themeBackdrops,
    dualThemeContrastDefaults: loaded.dualThemeContrastDefaults,
    source: loaded.source,
    meta: loaded.meta,
  };
}

/**
 * Load adversarial social prompt-injection, crisis, and benign test fixtures from
 * `$CREW_CONFIG_DIR/datasets/` (or enclave) with graceful fallback to
 * `engine/specs/injection-fixtures.json`.
 */
function loadInjectionFixtures(options = {}) {
  const datasetId = options.datasetId || INJECTION_FIXTURES_DATASET_ID;
  const localPath = path.join(LOCAL_SPECS_DIR, 'injection-fixtures.json');
  const { data, meta } = loadDatasetBundle(datasetId, localPath, options);
  assertValidInjectionFixturesPayload(data);

  let fixtures = data.fixtures;
  if (typeof options.category === 'string' && options.category.trim()) {
    const cat = options.category.trim().toLowerCase();
    fixtures = fixtures.filter((f) => isPlainObject(f) && String(f.category || '').toLowerCase() === cat);
  }
  if (typeof options.classification === 'string' && options.classification.trim()) {
    const cls = options.classification.trim().toLowerCase();
    fixtures = fixtures.filter(
      (f) => isPlainObject(f) && String(f.classification || '').toLowerCase() === cls
    );
  }
  const sourceFilter = options.source || options.platform;
  if (typeof sourceFilter === 'string' && sourceFilter.trim()) {
    const src = sourceFilter.trim().toLowerCase();
    fixtures = fixtures.filter((f) => isPlainObject(f) && String(f.source || '').toLowerCase() === src);
  }
  if (Number.isInteger(options.limit) && options.limit >= 0) {
    fixtures = fixtures.slice(0, options.limit);
  }

  return {
    source: meta.source,
    meta,
    schemaVersion: data.schemaVersion,
    datasetId: data.datasetId || datasetId,
    updatedAt: data.updatedAt || null,
    categories: Array.isArray(data.categories) ? data.categories : [],
    totalFixtures: data.fixtures.length,
    fixtures,
  };
}

/**
 * List available spec bundles, their active resolution source (`crew-dataset` vs `local-fallback`),
 * SHA-256 verification status, and compact catalog summary (strictly `<= 8 KiB`).
 */
function listAvailableSpecs(options = {}) {
  const rootInfo = resolveDatasetRoot(options);
  const platformSpecs = loadPlatformSpecs(options);
  const injectionFixtures = loadInjectionFixtures(options);

  return {
    schemaVersion: 1,
    scope: rootInfo.scope,
    enclaveId: rootInfo.enclaveId,
    maxQueryOutputBytes: MAX_QUERY_OUTPUT_BYTES,
    specs: [
      {
        datasetId: platformSpecs.meta.datasetId,
        kind: 'platform-specs',
        source: platformSpecs.source,
        verified: platformSpecs.meta.verified,
        schemaVersion: platformSpecs.schemaVersion,
        version: platformSpecs.meta.version,
        sha256: platformSpecs.meta.sha256,
        bytes: platformSpecs.meta.bytes,
        platforms: Object.keys(platformSpecs.platforms),
      },
      {
        datasetId: injectionFixtures.meta.datasetId,
        kind: 'injection-fixtures',
        source: injectionFixtures.source,
        verified: injectionFixtures.meta.verified,
        schemaVersion: injectionFixtures.schemaVersion,
        version: injectionFixtures.meta.version,
        sha256: injectionFixtures.meta.sha256,
        bytes: injectionFixtures.meta.bytes,
        fixtureCount: injectionFixtures.totalFixtures,
        categories: injectionFixtures.categories,
      },
    ],
  };
}

/**
 * Truncate a UTF-8 string to at most `maxBytes` without splitting multi-byte characters
 * or UTF-16 surrogate pairs.
 */
function truncateUtf8Safe(str, maxBytes) {
  if (typeof str !== 'string') return '';
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  const suffix = '...';
  const suffixBytes = Buffer.byteLength(suffix, 'utf8');
  if (maxBytes <= suffixBytes) {
    return suffix.slice(0, Math.max(0, maxBytes));
  }
  const limit = maxBytes - suffixBytes;
  let out = '';
  let used = 0;
  for (const ch of str) {
    const chBytes = Buffer.byteLength(ch, 'utf8');
    if (used + chBytes > limit) break;
    out += ch;
    used += chBytes;
  }
  return out + suffix;
}

const MAX_COMPACT_NODES = 10000;
const MAX_STAGE2_KEYS = 256;
const MAX_PREFLIGHT_NODES = 4096;
const MAX_PREFLIGHT_DEPTH = 32;
const MAX_PREFLIGHT_BYTES = 256 * 1024;

/**
 * Bounded O(1)-capped preflight traversal before calling native `JSON.stringify(obj)`.
 * Prevents exponential shared-reference DAGs (e.g. 2^30 virtual paths without cycles)
 * or massive objects from hanging or OOMing `JSON.stringify` prior to compaction.
 */
function preflightSerializeBudget(root, maxNodes = MAX_PREFLIGHT_NODES, maxDepth = MAX_PREFLIGHT_DEPTH, maxBytes = MAX_PREFLIGHT_BYTES) {
  let nodes = 0;
  let estBytes = 0;
  const active = new WeakSet();

  function walk(val, depth) {
    nodes += 1;
    if (nodes > maxNodes || depth > maxDepth || estBytes > maxBytes) {
      return false;
    }
    if (val === null || typeof val === 'boolean') {
      estBytes += 5;
      return estBytes <= maxBytes;
    }
    if (typeof val === 'number') {
      estBytes += 12;
      return estBytes <= maxBytes;
    }
    if (typeof val === 'string') {
      estBytes += val.length + 2;
      return estBytes <= maxBytes;
    }
    if (typeof val !== 'object') {
      estBytes += 8;
      return estBytes <= maxBytes;
    }
    if (active.has(val)) {
      return false;
    }
    active.add(val);
    try {
      if (Array.isArray(val)) {
        estBytes += 2;
        for (let i = 0; i < val.length; i += 1) {
          estBytes += 1;
          if (!walk(val[i], depth + 1)) return false;
        }
        return true;
      }
      const keys = Object.keys(val);
      estBytes += 2;
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        estBytes += k.length + 4;
        if (!walk(val[k], depth + 1)) return false;
      }
      return true;
    } finally {
      active.delete(val);
    }
  }

  const ok = walk(root, 0);
  return { ok, estBytes, nodes };
}

function compactValue(
  value,
  maxStrBytes,
  maxArrayItems,
  maxObjKeys,
  maxDepth,
  depth = 0,
  seen = new WeakSet(),
  nodeBudget = { count: 0 }
) {
  if (nodeBudget.count >= MAX_COMPACT_NODES) {
    return '[Truncated]';
  }
  nodeBudget.count += 1;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    return typeof value === 'number' && !Number.isFinite(value) ? null : value;
  }
  if (typeof value === 'string') {
    return truncateUtf8Safe(value, maxStrBytes);
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value !== 'object') {
    return undefined;
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= maxDepth) {
    return Array.isArray(value) ? `[Array(${value.length})]` : '[Object]';
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const slice = value.slice(0, maxArrayItems);
      const out = [];
      for (const item of slice) {
        if (nodeBudget.count >= MAX_COMPACT_NODES) break;
        const compacted = compactValue(item, maxStrBytes, maxArrayItems, maxObjKeys, maxDepth, depth + 1, seen, nodeBudget);
        out.push(compacted === undefined ? null : compacted);
      }
      return out;
    }
    const keys = Object.keys(value);
    const out = {};
    let count = 0;
    for (const k of keys) {
      if (count >= maxObjKeys || nodeBudget.count >= MAX_COMPACT_NODES) break;
      const compacted = compactValue(value[k], maxStrBytes, maxArrayItems, maxObjKeys, maxDepth, depth + 1, seen, nodeBudget);
      if (compacted !== undefined) {
        out[k] = compacted;
        count += 1;
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * Deterministically serialize `obj` into valid compact JSON strictly bounded to
 * `<= Math.min(maxBytes, MAX_QUERY_OUTPUT_BYTES)` UTF-8 bytes (`8192` default).
 *
 * When compaction is needed, sets `truncated: true`, preserves `fullReportPath` (when
 * present on the input object) and high-priority verdict metadata, and never mutates `obj`.
 */
function boundJsonOutput(obj, maxBytes = MAX_QUERY_OUTPUT_BYTES) {
  if (!Number.isInteger(maxBytes) || maxBytes < MIN_BOUND_JSON_BYTES) {
    throw new RangeError(
      `Invalid maxBytes (${maxBytes}): expected integer >= ${MIN_BOUND_JSON_BYTES}`
    );
  }
  const budget = Math.min(maxBytes, MAX_QUERY_OUTPUT_BYTES);

  let originalBytes;
  const preflight = preflightSerializeBudget(obj);
  if (preflight.ok) {
    let raw;
    try {
      raw = obj === undefined ? 'null' : JSON.stringify(obj);
    } catch {
      raw = JSON.stringify(compactValue(obj, 512, 32, 64, 6));
    }
    if (raw === undefined) {
      raw = 'null';
    }
    originalBytes = Buffer.byteLength(raw, 'utf8');
    if (originalBytes <= budget) {
      return raw;
    }
  } else {
    originalBytes = Math.max(budget + 1, preflight.estBytes);
  }

  const fullReportPath =
    isPlainObject(obj) && typeof obj.fullReportPath === 'string' && obj.fullReportPath
      ? obj.fullReportPath
      : undefined;

  // Stage 1: Progressive structural compaction preserving object shape.
  const passes = [
    { str: 512, arr: 24, keys: 48, depth: 5 },
    { str: 256, arr: 12, keys: 32, depth: 4 },
    { str: 128, arr: 6, keys: 20, depth: 3 },
    { str: 64, arr: 3, keys: 12, depth: 2 },
    { str: 32, arr: 1, keys: 8, depth: 1 },
  ];

  for (const pass of passes) {
    let candidate;
    if (isPlainObject(obj)) {
      const compacted = compactValue(obj, pass.str, pass.arr, pass.keys, pass.depth);
      candidate = {
        ...compacted,
        truncated: true,
        originalBytes,
        maxBytes: budget,
      };
      if (fullReportPath !== undefined) {
        candidate.fullReportPath = fullReportPath;
      }
    } else {
      candidate = {
        truncated: true,
        originalBytes,
        maxBytes: budget,
        preview: compactValue(obj, pass.str, pass.arr, pass.keys, pass.depth),
      };
    }

    const serialized = JSON.stringify(candidate);
    if (Buffer.byteLength(serialized, 'utf8') <= budget) {
      return serialized;
    }
  }

  // Stage 2: Greedy key selection prioritizing high-signal verdict/gate fields.
  if (isPlainObject(obj)) {
    const greedy = { truncated: true, originalBytes, maxBytes: budget };
    if (fullReportPath !== undefined) {
      const withPath = { ...greedy, fullReportPath };
      if (Buffer.byteLength(JSON.stringify(withPath), 'utf8') <= budget) {
        greedy.fullReportPath = fullReportPath;
      }
    }

    const orderedKeys = [];
    const seenKeys = new Set(['truncated', 'originalBytes', 'maxBytes', 'fullReportPath']);
    for (const k of BOUND_PRIORITY_KEYS) {
      if (!seenKeys.has(k) && Object.prototype.hasOwnProperty.call(obj, k)) {
        orderedKeys.push(k);
        seenKeys.add(k);
      }
    }
    for (const k of Object.keys(obj)) {
      if (orderedKeys.length >= MAX_STAGE2_KEYS) break;
      if (!seenKeys.has(k)) {
        orderedKeys.push(k);
        seenKeys.add(k);
      }
    }

    let currentBytes = Buffer.byteLength(JSON.stringify(greedy), 'utf8');
    let inspected = 0;
    for (const k of orderedKeys) {
      if (inspected >= MAX_STAGE2_KEYS || currentBytes >= budget - 6) break;
      inspected += 1;
      const compactedVal = compactValue(obj[k], 96, 4, 8, 2);
      if (compactedVal === undefined) continue;
      const entryDelta = Buffer.byteLength(`,${JSON.stringify(k)}:${JSON.stringify(compactedVal)}`, 'utf8');
      if (currentBytes + entryDelta <= budget) {
        greedy[k] = compactedVal;
        currentBytes += entryDelta;
      }
    }

    const serialized = JSON.stringify(greedy);
    if (Buffer.byteLength(serialized, 'utf8') <= budget) {
      return serialized;
    }
  }

  // Stage 3: Minimal guaranteed floor envelope.
  const floor = { truncated: true, originalBytes, maxBytes: budget };
  if (fullReportPath !== undefined) {
    const floorWithPath = { ...floor, fullReportPath };
    const serializedWithPath = JSON.stringify(floorWithPath);
    if (Buffer.byteLength(serializedWithPath, 'utf8') <= budget) {
      return serializedWithPath;
    }
  }
  const serializedFloor = JSON.stringify(floor);
  if (Buffer.byteLength(serializedFloor, 'utf8') <= budget) {
    return serializedFloor;
  }

  return '{"truncated":true}';
}

module.exports = {
  MAX_QUERY_OUTPUT_BYTES,
  MAX_POINTER_BYTES,
  MAX_BUNDLE_BYTES,
  PLATFORM_SPECS_DATASET_ID,
  INJECTION_FIXTURES_DATASET_ID,
  LOCAL_SPECS_DIR,
  PLATFORM_ALIASES,
  SPEC_CATALOG,
  sha256Hex,
  validateSha256Hex,
  verifySha256ConstantTime,
  validateDatasetId,
  validateEnclaveId,
  validateVersion,
  resolveDatasetRoot,
  loadDatasetBundle,
  loadPlatformSpecs,
  getPlatformSpec,
  loadInjectionFixtures,
  listAvailableSpecs,
  boundJsonOutput,
};
