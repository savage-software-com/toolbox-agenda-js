// Removes the folders given, so a build starts clean: rm -rf for every
// platform, without a package.
import { rmSync } from 'node:fs';

for (const dir of process.argv.slice(2)) {
  rmSync(dir, { recursive: true, force: true });
}
