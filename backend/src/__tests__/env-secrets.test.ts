import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const backendDir = process.cwd();
const tsxBin = path.resolve(backendDir, '../node_modules/.bin/tsx');
const envModule = path.resolve(backendDir, 'src/config/env.ts');

function runConfig(cwd: string, overrides: Record<string, string | undefined>, script: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, ...overrides };
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete env[key];
  }
  return execFileSync(tsxBin, ['-e', script], {
    cwd,
    env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

describe('persistent local JWT secrets', () => {
  it('generates missing secrets once, persists them to the ignored env file (0600) and reuses them on restart', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meetease-env-'));
    const envPath = path.join(dir, '.env');
    fs.writeFileSync(envPath, 'LLM_PROVIDER=heuristic\n', { mode: 0o644 });
    const script = `import { env } from ${JSON.stringify(envModule)}; console.log(JSON.stringify({ a: env.ACCESS_TOKEN_SECRET, r: env.REFRESH_TOKEN_SECRET, generated: env.generatedSecrets }));`;
    const base = {
      NODE_ENV: 'development',
      CI: undefined,
      ACCESS_TOKEN_SECRET: undefined,
      REFRESH_TOKEN_SECRET: undefined,
    };
    try {
      const first = JSON.parse(runConfig(dir, base, script));
      expect(first.a).toMatch(/^[a-f0-9]{64}$/);
      expect(first.r).toMatch(/^[a-f0-9]{64}$/);
      expect(first.a).not.toBe(first.r);
      expect(first.generated).toBe(false);

      const content = fs.readFileSync(envPath, 'utf8');
      expect(content).toContain(`ACCESS_TOKEN_SECRET=${first.a}`);
      expect(content).toContain(`REFRESH_TOKEN_SECRET=${first.r}`);
      expect(content).toContain('LLM_PROVIDER=heuristic');
      expect(content).not.toMatch(/console\.(log|error|warn)/);
      expect(fs.statSync(envPath).mode & 0o777).toBe(0o600);

      // A restart reads the same persisted secrets instead of rotating them.
      const second = JSON.parse(runConfig(dir, base, script));
      expect(second.a).toBe(first.a);
      expect(second.r).toBe(first.r);
      expect(second.generated).toBe(false);

      // Existing secrets in the environment are never overwritten.
      const third = JSON.parse(
        runConfig(dir, { ...base, ACCESS_TOKEN_SECRET: 'a'.repeat(64), REFRESH_TOKEN_SECRET: 'b'.repeat(64) }, script),
      );
      expect(third.a).toBe('a'.repeat(64));
      expect(third.r).toBe('b'.repeat(64));

      // Test runs never write secrets to the env file.
      const testEnvDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meetease-env-test-'));
      const testEnvFile = path.join(testEnvDir, '.env');
      fs.writeFileSync(testEnvFile, 'LLM_PROVIDER=heuristic\n');
      try {
        const testRun = JSON.parse(runConfig(testEnvDir, { ...base, NODE_ENV: 'test' }, script));
        expect(testRun.a).toMatch(/^[a-f0-9]{64}$/);
        expect(fs.readFileSync(testEnvFile, 'utf8')).toBe('LLM_PROVIDER=heuristic\n');
      } finally {
        fs.rmSync(testEnvDir, { recursive: true, force: true });
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
