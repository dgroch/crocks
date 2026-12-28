import { parentPort,workerData } from 'node:worker_threads'
import { verify } from './runner.mjs'

try {
  const report = await verify(workerData.file,workerData.config,msg => parentPort.postMessage(msg),workerData.out)
  parentPort.postMessage({report})
} catch (e) {
  parentPort.postMessage({error:e.message})
}
