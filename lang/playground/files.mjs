// The worker sees just one editable buffer, the prelude and bundled modules.
// All paths are virtual POSIX paths. No browser filesystem permission is used.
import files from 'crk-library'
export const fileURLToPath = url=>url.pathname
export const basename = file=>file.split('/').at(-1)
export const dirname = file=>file.slice(0,file.lastIndexOf('/'))
export const resolve = (...parts)=>parts.join('/').replace(/\/+/g,'/')
export const existsSync = path=>Object.hasOwn(files,path)
export const realpathSync = path=>path
export function readFileSync(path) {
  const file = path instanceof URL ? fileURLToPath(path) : path
  if (!existsSync(file)) throw new Error('The playground has no source for '+file)
  return files[file]
}

const encoder = new TextEncoder()
export const Buffer = {byteLength:text=>encoder.encode(text).length}

// The formatter compares only plain syntax trees and arrays of comments.
export function isDeepStrictEqual(a,b) {
  if (Object.is(a,b)) return true
  if (!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b)) return false
  const keys = Object.keys(a)
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && isDeepStrictEqual(a[k],b[k]))
}
