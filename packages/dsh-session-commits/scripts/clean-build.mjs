/**
 * Remove the intermediate TypeScript emit directory after bundling.
 *
 * `build-tmp/` exists only so `tsc` can lower syntax before the bundler sees
 * the code; it is not shipped.
 */
import { rmSync } from 'node:fs'

rmSync('build-tmp', { recursive: true, force: true })
