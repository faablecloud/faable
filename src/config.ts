import fs from 'fs-extra'
import path from 'path'
import { fileURLToPath } from 'url'

// The package's own directory: where package.json and the bundled plugin/
// live. Found by walking up from this module, because where the module sits
// depends on the build: src/ in development, dist/ or dist/chunks/ in the
// bundle (scripts/build.mjs). Its version is read at run time, not baked in:
// semantic-release writes it into package.json after the build.
const find_package_root = (from: string): string => {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json')
    if (
      fs.existsSync(file) &&
      fs.readJSONSync(file).name === '@faable/faable'
    ) {
      return dir
    }
    if (path.dirname(dir) === dir) {
      throw new Error(`@faable/faable: no package.json above ${from}`)
    }
  }
}

export const package_root = find_package_root(
  path.dirname(fileURLToPath(import.meta.url))
)
const pkg = fs.readJSONSync(path.join(package_root, 'package.json'))
export const version: string = pkg.version
