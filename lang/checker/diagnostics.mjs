import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { explain } from './explain.mjs'

export const revisionOf = text => createHash('sha256').update(text).digest('hex')

export function diagnostic(message,file,command,status,error) {
  return explain(message,file,command,status,error,path=>readFileSync(path,'utf8'),revisionOf)
}
