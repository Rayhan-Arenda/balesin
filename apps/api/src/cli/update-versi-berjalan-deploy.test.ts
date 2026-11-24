import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

/**
 * Penjaga insiden 24 Nov 2026 (`balesin update` 1.0.0 → 1.1.0 di server produksi):
 * unduhan berkas rilis timeout → CLI jatuh ke berkas compose LAMA yang mengunci image 1.0.0
 * (tag@digest), menjalankan ulang 1.0.0, lalu mencatat BALESIN_VERSION=1.1.0 → sukses palsu.
 * Sekaligus: installer rilis v1.0.0 menulis BALESIN_REQUIRE_SIGNATURE=0 sebagai bawaan, jadi
 * "tanda tangan wajib" tidak pernah berlaku di instalasi itu.
 *
 * Perilaku dijalankan sungguhan dengan bash + stub `docker`/`curl`/`df`/`sleep`/`cosign` (tanpa
 * Docker, tanpa jaringan). Di Windows memakai Git Bash bila ada (BALESIN_TEST_BASH untuk path lain).
 * Tanpa database: dijalankan `pnpm --filter @balesin/api test:deploy` (vitest.deploy.config.ts).
 */

const root = join(import.meta.dirname, '..', '..', '..', '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const cliPath = join(root, 'deploy', 'balesin');
const cli = read('deploy/balesin');
const installer = read('deploy/install.sh');
const composeSource = read('deploy/docker-compose.yml');

const OFFICIAL_BASE = 'https://github.com/PutuTobing/balesin/releases/download/v{VERSI}';
const DIGEST = 'a'.repeat(64);

/** Compose rilis: image Balesin dikunci tag@digest seperti langkah "Siapkan berkas rilis" rilis.yml. */
const pinnedCompose = (version: string) =>
  composeSource.replace(
    /\$\{BALESIN_IMAGE_PREFIX[^}]*\}-(api|worker|web):\$\{BALESIN_VERSION[^}]*\}/g,
    (_match, target: string) => `ghcr.io/pututobing/balesin-${target}:${version}@sha256:${DIGEST}`,
  );

const fn = (text: string, name: string) => {
  const start = text.indexOf(`\n${name}() {`);
  if (start < 0) throw new Error(`fungsi ${name} tidak ada`);
  return text.slice(start, text.indexOf('\n}\n', start) + 3);
};

function findBash(): string | null {
  if (process.platform !== 'win32') return 'bash';
  const candidates = [process.env['BALESIN_TEST_BASH'], 'C:\\Program Files\\Git\\bin\\bash.exe'];
  return candidates.find((path): path is string => !!path && existsSync(path)) ?? null;
}
const bash = findBash();
/** Path untuk bash: di Windows `C:\a\b` → `/c/a/b` (bentuk `C:` merusak PATH berpemisah titik dua). */
const shellPath = (path: string) => {
  const slashed = path.replaceAll('\\', '/');
  return process.platform === 'win32'
    ? slashed.replace(/^([A-Za-z]):/, (_match, drive: string) => `/${drive.toLowerCase()}`)
    : slashed;
};

const DOCKER_STUB = `#!/usr/bin/env bash
printf '%s\\n' "$*" >>"$STUB_LOG"
last="\${*: -1}"
case "$*" in
  "compose version"*) echo "Docker Compose version v2.30.0"; exit 0 ;;
  inspect*Config.Image*)
    svc="\${last#c-}"; var="STUB_RUNNING_$svc"
    echo "ghcr.io/pututobing/balesin-$svc:\${!var:-$STUB_RUNNING}@sha256:${DIGEST}"; exit 0 ;;
  inspect*image.version*)
    svc="\${last#c-}"; var="STUB_LABEL_$svc"
    echo "\${!var-\${STUB_LABEL-$STUB_RUNNING}}"; exit 0 ;;
  compose*" ps "*-q*)
    [[ " \${STUB_DOWN:-} " == *" $last "* ]] || echo "c-$last"; exit 0 ;;
  compose*" config "*) exit 0 ;;
esac
echo "stub docker: perintah tidak diizinkan di tes: $*" >&2
exit 97
`;

interface Scenario {
  env: Record<string, string>;
  compose: string;
  vars?: Record<string, string>;
}

const work = mkdtempSync(join(tmpdir(), 'balesin-update-'));
afterAll(() => rmSync(work, { recursive: true, force: true }));
let counter = 0;

/** Instalasi tiruan: <dir>/home (.env, compose, salinan CLI) + <dir>/bin (stub). */
function install({ env, compose, vars = {} }: Scenario) {
  const dir = join(work, String(counter++));
  const home = join(dir, 'home');
  const bin = join(dir, 'bin');
  mkdirSync(home, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const envFile = join(home, '.env');
  writeFileSync(
    envFile,
    Object.entries({
      COMPOSE_PROJECT_NAME: 'balesin',
      BALESIN_IMAGE_PREFIX: 'ghcr.io/pututobing/balesin',
      BALESIN_RELEASE_BASE: OFFICIAL_BASE,
      BACKUP_PASSPHRASE: 'uji',
      ...env,
    })
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
  );
  writeFileSync(join(home, 'docker-compose.yml'), compose);
  copyFileSync(cliPath, join(home, 'balesin'));
  const stub = (name: string, body: string) =>
    writeFileSync(join(bin, name), body, { mode: 0o755 });
  stub('docker', DOCKER_STUB);
  stub(
    'curl',
    '#!/usr/bin/env bash\nprintf \'curl %s\\n\' "$*" >>"$STUB_LOG"\necho "curl: (28) Operation timed out after 60001 milliseconds with 0 bytes received" >&2\nexit 28\n',
  );
  stub('sleep', '#!/usr/bin/env bash\nexit 0\n');
  stub('cosign', '#!/usr/bin/env bash\nexit 0\n');
  stub(
    'df',
    '#!/usr/bin/env bash\necho "Filesystem 1024-blocks Used Available Capacity Mounted"\necho "stub 900000000 1 800000000 1% /"\n',
  );
  const log = join(dir, 'stub.log');
  writeFileSync(log, '');
  const cliCopy = shellPath(join(home, 'balesin'));
  // PATH stub dipasang DI DALAM bash: bash.exe Git for Windows menaruh /mingw64/bin (curl asli) di
  // depan PATH yang diwariskan.
  const spawn = (script: string, args: string[], extra: Record<string, string>) =>
    spawnSync(bash ?? 'bash', ['-c', `PATH="$STUB_BIN:$PATH"; ${script}`, 'uji', ...args], {
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        ...process.env,
        STUB_BIN: shellPath(bin),
        BALESIN_ALLOW_NONROOT: '1',
        BALESIN_REQUIRE_SIGNATURE: '',
        BALESIN_NO_PULL: '',
        BALESIN_FORCE: '',
        BALESIN_RELEASE_BASE_OVERRIDE: '',
        STUB_LOG: shellPath(log),
        STUB_RUNNING: '1.0.0',
        ...vars,
        ...extra,
      },
    });
  const run = (args: string[], extra: Record<string, string> = {}) =>
    spawn('exec bash "$@"', [cliCopy, ...args], extra);
  /** Memanggil satu fungsi CLI langsung (skrip di-source tanpa baris `main "$@"`). */
  const call = (snippet: string, extra: Record<string, string> = {}) =>
    spawn(`source <(sed '$d' "$1"); ${snippet}`, [cliCopy], {
      BALESIN_HOME: shellPath(home),
      ...extra,
    });
  const envValue = (key: string) =>
    readFileSync(envFile, 'utf8')
      .split('\n')
      .filter((line) => line.startsWith(`${key}=`))
      .at(-1)
      ?.slice(key.length + 1);
  const dockerCalls = () => readFileSync(log, 'utf8');
  const backups = () =>
    existsSync(join(home, 'backups'))
      ? readdirSync(join(home, 'backups')).filter((name) => name.endsWith('.tar.enc'))
      : [];
  return { run, call, envValue, dockerCalls, backups, home };
}

const MUTATING = /compose .*\b(pull|up|run|exec)\b/;

describe('statis: update tidak bisa melapor sukses tanpa menjalankan versi target', () => {
  const update = fn(cli, 'cmd_update');

  it('versi disimpan hanya setelah running_version membuktikan versi target berjalan', () => {
    const check = update.indexOf('running_version "$stage/docker-compose.yml"');
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(update.indexOf('env_set BALESIN_VERSION "$target"'));
    expect(update).toMatch(/\[\[ "\$running" != "\$target" \]\]/);
    expect(update).toMatch(/rollback_reason="yang berjalan bukan versi \$target/);
  });

  it('compose lama hanya dipakai di jalur pengembang (image lokal, tanpa tanda tangan, tanpa kunci digest)', () => {
    const copies = update.split('cp "$COMPOSE_FILE" "$stage/docker-compose.yml"');
    expect(copies).toHaveLength(2);
    const branch = (copies[0] ?? '').slice((copies[0] ?? '').lastIndexOf('elif '));
    expect(branch).toMatch(/BALESIN_NO_PULL:-0\}" == "1"/);
    expect(branch).toMatch(/BALESIN_REQUIRE_SIGNATURE\)\}" != "1"/);
    expect(branch).toMatch(/compose_targets_version "\$COMPOSE_FILE" "\$target"/);
    // Selain itu: die, dan compose yang dipakai selalu diperiksa merujuk versi target.
    expect(update).toMatch(/die "Berkas rilis \$target tidak bisa diunduh dari \$src/);
    expect(update).toMatch(
      /wrong="\$\(compose_targets_version "\$stage\/docker-compose\.yml" "\$target"\)" \|\|/,
    );
  });

  it('unduhan rilis dicoba ulang singkat dengan batas waktu per percobaan', () => {
    expect(cli).toMatch(/^readonly RELEASE_FETCH_ATTEMPTS=3$/m);
    expect(cli).toMatch(/^readonly RELEASE_FETCH_TIMEOUT=60$/m);
    const download = fn(cli, 'download');
    expect(download).toMatch(/--connect-timeout 20 --max-time "\$RELEASE_FETCH_TIMEOUT"/);
    expect(download).toMatch(/--proto '=https' --tlsv1\.2/);
    expect(fn(cli, 'fetch_release')).toMatch(
      /download "\$src\/\$file" "\$dest\/\$file" \|\| return 1/,
    );
  });

  it('kanal rilis resmi CLI sama dengan installer', () => {
    const official = /^readonly OFFICIAL_RELEASE_BASE="([^"]+)"$/m.exec(cli)?.[1];
    expect(official).toBe(OFFICIAL_BASE);
    expect(installer).toContain(`readonly DEFAULT_RELEASE_BASE="${OFFICIAL_BASE}"`);
  });

  it('install.sh: 0 bawaan installer v1.0.0 dinaikkan sekali, penanda ditulis dan dipertahankan', () => {
    const writeEnv = fn(installer, 'write_env');
    expect(writeEnv).toMatch(/"\$\(env_get BALESIN_SIGNATURE_POLICY_MIGRATED\)" != "1"/);
    expect(writeEnv).toMatch(/"\$release_base" == "\$DEFAULT_RELEASE_BASE"/);
    expect(writeEnv).toMatch(/^BALESIN_REQUIRE_SIGNATURE=\$require_signature$/m);
    expect(writeEnv).toMatch(/^BALESIN_SIGNATURE_POLICY_MIGRATED=1$/m);
    expect(writeEnv).toMatch(/BALESIN_REQUIRE_SIGNATURE BALESIN_SIGNATURE_POLICY_MIGRATED/);
  });
});

// Satu skenario = beberapa proses bash; di Windows (Git Bash) jauh lebih lambat dari Linux.
describe.skipIf(!bash)('perilaku (bash + stub)', { timeout: 60_000 }, () => {
  describe('compose_targets_version', () => {
    const { call } = install({ env: { BALESIN_VERSION: '1.0.0' }, compose: '' });
    const check = (compose: string, version: string) => {
      const file = join(work, `compose-${counter++}.yml`);
      writeFileSync(file, compose);
      return call(`compose_targets_version "${shellPath(file)}" ${version}`);
    };

    it('compose rilis 1.0.0 (tag@digest) tidak bisa dipakai untuk 1.1.0', () => {
      const result = check(pinnedCompose('1.0.0'), '1.1.0');
      expect(result.status).toBe(1);
      expect(result.stdout).toBe('1.0.0');
      expect(check(pinnedCompose('1.1.0'), '1.1.0').status).toBe(0);
    });

    it('compose repo (${BALESIN_VERSION}) mengikuti versi apa pun; tanpa image Balesin ditolak', () => {
      expect(check(composeSource, '1.1.0').status).toBe(0);
      const none = check('services:\n  redis:\n    image: redis:7\n', '1.1.0');
      expect(none.status).toBe(1);
      expect(none.stdout).toBe('?');
    });
  });

  describe('running_version', () => {
    const { call } = install({
      env: { BALESIN_VERSION: '1.0.0' },
      compose: pinnedCompose('1.0.0'),
    });

    it('versi dari tag image + label kontainer api/worker/web', () => {
      const result = call('running_version');
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toBe('1.0.0');
      // Build lokal web mewarisi label versi nginx dari base image — tidak dianggap versi Balesin.
      const web = call('running_version', { STUB_LABEL_web: '1.30.6-alpine' });
      expect(web.status, web.stderr).toBe(0);
      expect(web.stdout).toBe('1.0.0');
    });

    it('campuran versi, label berbeda, atau kontainer mati = gagal', () => {
      expect(call('running_version', { STUB_RUNNING_web: '1.1.0' }).status).toBe(1);
      const label = call('running_version', { STUB_LABEL_api: '1.1.0' });
      expect(label.status).toBe(1);
      expect(label.stdout).toMatch(/label image 1\.1\.0/);
      const down = call('running_version', { STUB_DOWN: 'worker' });
      expect(down.status).toBe(1);
      expect(down.stdout).toBe('worker tidak berjalan');
    });
  });

  describe('ensure_signature_policy', () => {
    it('0 dari installer v1.0.0 (tanpa penanda, kanal resmi) → 1 + penanda, dengan pemberitahuan', () => {
      const { call, envValue } = install({
        env: { BALESIN_VERSION: '1.0.0', BALESIN_REQUIRE_SIGNATURE: '0' },
        compose: pinnedCompose('1.0.0'),
      });
      const result = call('ensure_signature_policy');
      expect(result.status, result.stderr).toBe(0);
      expect(result.stderr).toMatch(/bawaan installer v1\.0\.0/);
      expect(envValue('BALESIN_REQUIRE_SIGNATURE')).toBe('1');
      expect(envValue('BALESIN_SIGNATURE_POLICY_MIGRATED')).toBe('1');
    });

    it('0 yang diisi admin setelah penanda ada tetap dihormati', () => {
      const { call, envValue } = install({
        env: {
          BALESIN_VERSION: '1.0.0',
          BALESIN_REQUIRE_SIGNATURE: '0',
          BALESIN_SIGNATURE_POLICY_MIGRATED: '1',
        },
        compose: pinnedCompose('1.0.0'),
      });
      expect(call('ensure_signature_policy').status).toBe(0);
      expect(envValue('BALESIN_REQUIRE_SIGNATURE')).toBe('0');
    });

    it('kanal rilis lain (mirror/lokal) tidak diubah; variabel lingkungan eksplisit tidak menyentuh .env', () => {
      const mirror = install({
        env: {
          BALESIN_VERSION: '1.0.0',
          BALESIN_REQUIRE_SIGNATURE: '0',
          BALESIN_RELEASE_BASE: '/srv/rilis/v{VERSI}',
        },
        compose: pinnedCompose('1.0.0'),
      });
      expect(mirror.call('ensure_signature_policy').status).toBe(0);
      expect(mirror.envValue('BALESIN_REQUIRE_SIGNATURE')).toBe('0');
      expect(mirror.envValue('BALESIN_SIGNATURE_POLICY_MIGRATED')).toBe('1');

      const explicit = install({
        env: { BALESIN_VERSION: '1.0.0', BALESIN_REQUIRE_SIGNATURE: '0' },
        compose: pinnedCompose('1.0.0'),
      });
      expect(
        explicit.call('ensure_signature_policy', { BALESIN_REQUIRE_SIGNATURE: '0' }).status,
      ).toBe(0);
      expect(explicit.envValue('BALESIN_REQUIRE_SIGNATURE')).toBe('0');
      expect(explicit.envValue('BALESIN_SIGNATURE_POLICY_MIGRATED')).toBeUndefined();
    });

    // Review security 2026-11-24-update-cli S1: BALESIN_RELEASE_BASE_OVERRIDE (folder unduhan manual,
    // jalur pemulihan BUTUH-TOBING #23) tidak boleh "menghabiskan" migrasi sekali — kanal yang
    // tercatat di .env tetap resmi, jadi 0 bawaan installer v1.0.0 harus tetap dinaikkan ke 1.
    it('S1: override folder sekali jalan tidak mengunci 0 bawaan v1.0.0 selamanya', () => {
      const { call, envValue } = install({
        env: { BALESIN_VERSION: '1.0.0', BALESIN_REQUIRE_SIGNATURE: '0' },
        compose: pinnedCompose('1.0.0'),
      });
      const result = call('ensure_signature_policy', {
        BALESIN_RELEASE_BASE_OVERRIDE: '/root/rilis-v{VERSI}',
      });
      expect(result.status, result.stderr).toBe(0);
      expect(envValue('BALESIN_REQUIRE_SIGNATURE')).toBe('1');
    });
  });

  describe('balesin update (insiden 24 Nov 2026)', () => {
    it('unduhan rilis timeout → dicoba 3×, update dibatalkan, versi & layanan tidak berubah', () => {
      const inst = install({
        env: { BALESIN_VERSION: '1.0.0', BALESIN_REQUIRE_SIGNATURE: '0' },
        compose: pinnedCompose('1.0.0'),
      });
      const result = inst.run(['update', '1.1.0']);
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(
        /Berkas rilis 1\.1\.0 tidak bisa diunduh dari https:\/\/github\.com\/PutuTobing\/balesin\/releases\/download\/v1\.1\.0/,
      );
      expect(result.stderr).toMatch(/versi 1\.0\.0 tetap berjalan, tidak ada yang diubah/);
      expect(result.stderr).toMatch(/curl -fsSIL https:\/\/github\.com\/.*\/v1\.1\.0\/VERSION/);
      expect(result.stderr).toMatch(/percobaan 2 dari 3/);
      expect(result.stdout + result.stderr).not.toMatch(/sekarang versi 1\.1\.0/);
      const curls = inst.dockerCalls().match(/^curl .*\/v1\.1\.0\/docker-compose\.yml/gm) ?? [];
      expect(curls).toHaveLength(3);
      expect(inst.dockerCalls()).not.toMatch(MUTATING);
      expect(inst.envValue('BALESIN_VERSION')).toBe('1.0.0');
      expect(inst.backups()).toEqual([]);
      // Tanda tangan wajib kini berlaku di instalasi dari installer v1.0.0.
      expect(inst.envValue('BALESIN_REQUIRE_SIGNATURE')).toBe('1');
    });

    it('jalur pengembang (BALESIN_NO_PULL=1) tetap menolak compose yang mengunci digest versi lain', () => {
      const inst = install({
        env: {
          BALESIN_VERSION: '1.0.0',
          BALESIN_REQUIRE_SIGNATURE: '0',
          BALESIN_SIGNATURE_POLICY_MIGRATED: '1',
        },
        compose: pinnedCompose('1.0.0'),
      });
      const result = inst.run(['update', '1.1.0'], { BALESIN_NO_PULL: '1' });
      expect(result.status).toBe(1);
      expect(result.stderr).toMatch(/Berkas rilis 1\.1\.0 tidak bisa diunduh/);
      expect(result.stderr).not.toMatch(/image lokal \(BALESIN_NO_PULL=1\)/);
      expect(inst.dockerCalls()).not.toMatch(MUTATING);
    });

    it('jalur pengembang dengan compose ${BALESIN_VERSION} boleh memakai compose sekarang', () => {
      const inst = install({
        env: {
          BALESIN_VERSION: '1.0.0',
          BALESIN_REQUIRE_SIGNATURE: '0',
          BALESIN_SIGNATURE_POLICY_MIGRATED: '1',
        },
        compose: composeSource,
      });
      const result = inst.run(['update', '1.1.0'], { BALESIN_NO_PULL: '1' });
      expect(result.stderr).toMatch(/compose sekarang dipakai dengan image lokal/);
      expect(result.stderr).not.toMatch(/tidak bisa diunduh|merujuk image versi/);
      // Berhenti di backup (stub docker menolak `compose up`) — bukan bagian yang diuji di sini.
      expect(result.status).not.toBe(0);
    });

    it('.env mencatat 1.1.0 padahal 1.0.0 berjalan → catatan dibetulkan, update tidak berhenti di "Sudah versi"', () => {
      const inst = install({
        env: {
          BALESIN_VERSION: '1.1.0',
          BALESIN_REQUIRE_SIGNATURE: '1',
          BALESIN_SIGNATURE_POLICY_MIGRATED: '1',
        },
        compose: pinnedCompose('1.0.0'),
      });
      const result = inst.run(['update', '1.1.0']);
      expect(result.stderr).toMatch(
        /Tercatat versi 1\.1\.0 di \.env, tetapi yang berjalan versi 1\.0\.0/,
      );
      expect(result.stdout).not.toMatch(/Sudah versi/);
      expect(result.stdout).toMatch(/Update Balesin 1\.0\.0 → 1\.1\.0/);
      expect(inst.envValue('BALESIN_VERSION')).toBe('1.0.0');
      // Unduhan stub gagal → dibatalkan tanpa mengubah layanan.
      expect(result.status).toBe(1);
      expect(inst.dockerCalls()).not.toMatch(MUTATING);
    });

    it('versi tercatat = versi berjalan → "Sudah versi"', () => {
      const inst = install({
        env: {
          BALESIN_VERSION: '1.1.0',
          BALESIN_REQUIRE_SIGNATURE: '1',
          BALESIN_SIGNATURE_POLICY_MIGRATED: '1',
        },
        compose: pinnedCompose('1.1.0'),
        vars: { STUB_RUNNING: '1.1.0' },
      });
      const result = inst.run(['update', '1.1.0']);
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).toMatch(/Sudah versi 1\.1\.0\./);
    });
  });
});
