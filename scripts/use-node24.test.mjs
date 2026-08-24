import assert from 'node:assert/strict'
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const scriptPath = fileURLToPath(new URL('./use-node24', import.meta.url))

test('uses the explicitly selected Node 24 and npm 11 toolchain', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-node24-'))
  const binDirectory = join(directory, 'bin')

  try {
    writeFileSync(
      join(directory, 'setup.sh'),
      `#!/bin/sh
set -eu
mkdir -p "$1"
cat > "$1/node" <<'EOF'
#!/bin/sh
printf 'v24.16.0\\n'
EOF
cat > "$1/npm" <<'EOF'
#!/bin/sh
printf '11.13.0\\n'
EOF
chmod 700 "$1/node" "$1/npm"
`,
      { mode: 0o700 },
    )
    chmodSync(join(directory, 'setup.sh'), 0o700)
    assert.equal(spawnSync(join(directory, 'setup.sh'), [binDirectory]).status, 0)

    const result = spawnSync(scriptPath, ['node', '--version'], {
      encoding: 'utf8',
      env: { ...process.env, AIVOYA_NODE24_BIN: binDirectory },
    })

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, 'v24.16.0\n')
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('rejects an explicitly selected toolchain that is not Node 24', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-node26-'))
  const binDirectory = join(directory, 'bin')

  try {
    writeFileSync(
      join(directory, 'setup.sh'),
      `#!/bin/sh
set -eu
mkdir -p "$1"
cat > "$1/node" <<'EOF'
#!/bin/sh
printf 'v26.7.0\\n'
EOF
cat > "$1/npm" <<'EOF'
#!/bin/sh
printf '11.19.0\\n'
EOF
chmod 700 "$1/node" "$1/npm"
`,
      { mode: 0o700 },
    )
    chmodSync(join(directory, 'setup.sh'), 0o700)
    assert.equal(spawnSync(join(directory, 'setup.sh'), [binDirectory]).status, 0)

    const result = spawnSync(scriptPath, ['node', '--version'], {
      encoding: 'utf8',
      env: { ...process.env, AIVOYA_NODE24_BIN: binDirectory },
    })

    assert.equal(result.status, 2)
    assert.match(result.stderr, /requires Node 24/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})

test('rejects an explicitly selected toolchain that is not npm 11', () => {
  const directory = mkdtempSync(join(tmpdir(), 'aivoya-npm10-'))
  const binDirectory = join(directory, 'bin')

  try {
    writeFileSync(
      join(directory, 'setup.sh'),
      `#!/bin/sh
set -eu
mkdir -p "$1"
cat > "$1/node" <<'EOF'
#!/bin/sh
printf 'v24.16.0\\n'
EOF
cat > "$1/npm" <<'EOF'
#!/bin/sh
printf '10.9.0\\n'
EOF
chmod 700 "$1/node" "$1/npm"
`,
      { mode: 0o700 },
    )
    chmodSync(join(directory, 'setup.sh'), 0o700)
    assert.equal(spawnSync(join(directory, 'setup.sh'), [binDirectory]).status, 0)

    const result = spawnSync(scriptPath, ['npm', '--version'], {
      encoding: 'utf8',
      env: { ...process.env, AIVOYA_NODE24_BIN: binDirectory },
    })

    assert.equal(result.status, 2)
    assert.match(result.stderr, /requires npm 11/)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
