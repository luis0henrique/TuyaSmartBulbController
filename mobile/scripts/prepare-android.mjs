// Creates (if needed) and syncs the Capacitor Android project, then adds the
// app's own native code from native/android. Run with: npm run android:prepare
//
// The generated android/ folder is not committed; this script recreates it,
// which keeps the repo small and makes Capacitor upgrades painless.

import { execSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const run = (cmd) => execSync(cmd, { cwd: root, stdio: 'inherit' })

const appIdPath = 'io/github/luis0henrique/lampada'
const androidDir = join(root, 'android')

if (!existsSync(androidDir)) {
  run('npx cap add android')
}

// Copy native sources (overwrites the template MainActivity).
const javaSrc = join(root, 'native/android/java')
const javaDest = join(androidDir, 'app/src/main/java', appIdPath)
mkdirSync(javaDest, { recursive: true })
for (const file of readdirSync(javaSrc)) {
  copyFileSync(join(javaSrc, file), join(javaDest, file))
  console.log(`native: ${file} -> ${join('android/app/src/main/java', appIdPath, file)}`)
}

// Permissions needed to reach the bulb on the local network.
const manifestPath = join(androidDir, 'app/src/main/AndroidManifest.xml')
let manifest = readFileSync(manifestPath, 'utf8')
const permissions = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  // Newer Android versions gate access to devices on the local network behind this permission.
  'android.permission.ACCESS_LOCAL_NETWORK',
]
for (const permission of permissions) {
  if (!manifest.includes(`"${permission}"`)) {
    manifest = manifest.replace('</manifest>', `    <uses-permission android:name="${permission}" />\n</manifest>`)
    console.log(`manifest: added ${permission}`)
  }
}
writeFileSync(manifestPath, manifest)

run('npx cap sync android')
