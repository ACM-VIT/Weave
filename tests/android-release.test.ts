/// <reference types="node" />
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('release URLs override local development values and require a public HTTPS share origin', async () => {
  const builder = await import('../scripts/build-android-artifact.mjs');
  const environment = {
    WEAVE_ARTIFACT_BACKEND_URL: 'https://api.weave.example.com/api',
    WEAVE_ARTIFACT_WEB_URL: 'https://weave.example.com/',
    EXPO_PUBLIC_BACKEND_URL: 'http://localhost:5001/api',
    EXPO_PUBLIC_WEB_URL: 'http://localhost:8081',
  };
  assert.deepEqual(builder.artifactPublicUrls(environment), {
    EXPO_PUBLIC_BACKEND_URL: 'https://api.weave.example.com/api',
    EXPO_PUBLIC_WEB_URL: 'https://weave.example.com',
  });
  for (const invalid of [undefined, 'http://localhost:8081', 'https://127.0.0.1',
    'https://192.168.1.3', 'https://your-web-frontend.example', 'http://weave.example.com',
    'https://weave.example.com:8000', 'https://8.8.8.8', 'https://weave.example.com/api', 'https://weave.example.com/?from=app']) {
    assert.throws(() => builder.artifactPublicUrls({ ...environment, WEAVE_ARTIFACT_WEB_URL: invalid }), /web URL/i);
  }
});

test('native links target the shared repository host and reject a stale Android prebuild', async t => {
  const { getConfig } = await import('expo/config/index.js');
  const { AndroidConfig } = await import('expo/config-plugins.js');
  const { verifyAndroidRepositoryLink } = await import('../scripts/build-android-artifact.mjs');
  const previous = process.env;
  t.after(() => { process.env = previous; });
  process.env = {
    ...previous,
    EAS_BUILD_PROFILE: 'production',
    EXPO_PUBLIC_BACKEND_URL: 'https://api.weave.example.com/api',
    EXPO_PUBLIC_WEB_URL: 'https://mobile.weave.example.com',
  };
  const config = () => getConfig(process.cwd(), { skipPlugins: true }).exp;
  const exp = config();
  assert.deepEqual(exp.ios?.associatedDomains, ['applinks:mobile.weave.example.com']);
  const manifest = AndroidConfig.IntentFilters.setAndroidIntentFilters(exp, {
    manifest: { application: [{ activity: [{ $: { 'android:name': '.MainActivity' }, 'intent-filter': [] }] }] },
  });
  verifyAndroidRepositoryLink(manifest, process.env);
  process.env.EXPO_PUBLIC_WEB_URL = 'https://changed.weave.example.com';
  assert.throws(() => verifyAndroidRepositoryLink(manifest, process.env), /prebuild/);
  delete process.env.EXPO_PUBLIC_WEB_URL;
  assert.throws(config, /EXPO_PUBLIC_WEB_URL/);
  delete process.env.EAS_BUILD_PROFILE;
  assert.equal(config().ios?.associatedDomains, undefined);
});

test('release bundle verification requires both selected public URLs', async () => {
  const builder = await import('../scripts/build-android-artifact.mjs');
  const urls = builder.artifactPublicUrls({
    WEAVE_ARTIFACT_BACKEND_URL: 'https://api.weave.example.com/api',
    WEAVE_ARTIFACT_WEB_URL: 'https://weave.example.com',
  });
  builder.verifyBundlePublicUrls(Buffer.from(Object.values(urls).join('\0')), urls);
  assert.throws(() => builder.verifyBundlePublicUrls(Buffer.from(`${urls.EXPO_PUBLIC_BACKEND_URL}\0http://localhost:8081`), urls), /web URL/i);
  // Expo Router and React Native include this SDK default even in release
  // bundles; configured app origins are validated independently above.
  builder.verifyBundlePublicUrls(Buffer.from(`${Object.values(urls).join('\0')}\0http://localhost:8081/`), urls);
});

test('release signing requires complete external credentials and rejects a debug or checkout key', async t => {
  const builder = await import('../scripts/build-android-artifact.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'weave-release-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = join(dir, 'release.jks');
  writeFileSync(key, 'isolated configuration fixture');
  const env = {
    WEAVE_ANDROID_KEYSTORE: key,
    WEAVE_ANDROID_KEY_ALIAS: 'weave-release',
    WEAVE_ANDROID_STORE_PASSWORD: 'fixture-store-secret',
    WEAVE_ANDROID_KEY_PASSWORD: 'fixture-key-secret',
    WEAVE_ANDROID_CERT_SHA256: 'a'.repeat(64),
  };
  assert.equal(builder.validatedSigningEnvironment(env).keystorePath, key);
  assert.throws(() => builder.validatedSigningEnvironment({ ...env, WEAVE_ANDROID_STORE_PASSWORD: '' }), /WEAVE_ANDROID_STORE_PASSWORD/);
  assert.throws(() => builder.validatedSigningEnvironment({ ...env, WEAVE_ANDROID_KEY_ALIAS: 'androiddebugkey' }), /debug/i);
  const alias = join(dir, 'checkout-key.jks');
  symlinkSync(resolve('package.json'), alias);
  assert.throws(() => builder.validatedSigningEnvironment({ ...env, WEAVE_ANDROID_KEYSTORE: alias }), /outside/i);
});

test('release artifact verification fences debug signing, certificate drift, stale native versions and package IDs', async () => {
  const builder = await import('../scripts/build-android-artifact.mjs');
  const digest = 'a'.repeat(64);
  const signer = `Signer #1 certificate DN: CN=Weave\nSigner #1 certificate SHA-256 digest: ${digest}\n`;
  const manifest = "package: name='com.weave.app' versionCode='7' versionName='2.0.0'\nsdkVersion:'24'\n";
  const expected = { certificateSha256: digest, packageName: 'com.weave.app', versionCode: 7 };
  assert.equal(builder.verifiedReleaseMetadata(signer, manifest, expected).certificateSha256, digest);
  assert.throws(() => builder.verifiedReleaseMetadata(signer.replace('CN=Weave', 'CN=Android Debug'), manifest, expected), /debug/i);
  assert.throws(() => builder.verifiedReleaseMetadata(signer, manifest, { ...expected, certificateSha256: 'b'.repeat(64) }), /certificate/i);
  assert.throws(() => builder.verifiedReleaseMetadata(signer, manifest, { ...expected, versionCode: 8 }), /version/i);
  assert.throws(() => builder.verifiedReleaseMetadata(signer, manifest, { ...expected, packageName: 'com.other.app' }), /package/i);
  assert.throws(() => builder.verifiedReleaseMetadata(signer, manifest + 'application-debuggable\n', expected), /debug/i);
});
