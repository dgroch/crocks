// Each generated generator is a suspended language frame. Only this loop
// enters another frame. JS return addresses never form a language call stack.
export class Failure extends Error {
  constructor(value) {
    super(value.tag)
    this.value = value
  }
}
export class FrameLimit extends Error {
  constructor(limit) {
    super('language frame limit exceeded (--max-frames ' + limit + ')')
    this.name = 'FrameLimit'
  }
}
class Cancelled extends Error {}
export const call = (fn, args, env, tail = false, blocks = []) =>
  ({ op:'call', fn, args, env, tail, blocks })
export const sleep = (ms, hold = false) => ({ op:'sleep', ms, hold })
export const fork = (mode, branches, env, limit = branches.length, timeout) =>
  ({ op:'fork', mode, branches, env, limit, timeout })

export function* attempt(body) {
  try { return tag('Ok',yield* body()) }
  catch (e) {
    if (!(e instanceof Failure) || e.boundary) throw e
    return tag('Err',e.value)
  }
}

export function* retry(count, delay, body) {
  for (;;) {
    try { return yield* body() }
    catch (e) {
      if (!(e instanceof Failure) || --count === 0n) throw e
      if (delay !== undefined) yield sleep(delay)
    }
  }
}

export function* ensure(acquire, body, cleanup) {
  let resource
  if (acquire) {
    yield { op:'mask', delta:1 }
    try { resource = yield* acquire() }
    finally { yield { op:'mask', delta:-1 } }
  }
  let status = 'Completed', recover = false
  try {
    if (acquire) yield { op:'checkpoint' }
    return yield* body(resource)
  } catch (e) {
    recover = e instanceof FrameLimit
    status = e instanceof Failure ? 'Failed' : e instanceof Cancelled ? 'Cancelled' : 'Crashed'
    throw e
  } finally {
    yield { op:'mask', delta:1, recover }
    try { yield* cleanup(resource,tag(status)) }
    finally { yield { op:'mask', delta:-1, recover } }
  }
}

function enter(task, request, limit) {
  const { tail, blocks, args } = request
  const old = task.stack.at(-1)
  const depth = old ? old.depth + (tail ? 0 : 1) : task.base
  if (depth > limit) throw new FrameLimit(limit)
  let { fn, env } = request
  let unwind = tail === true ? old.unwind : null
  // Forwarding preserves a block's original provider environment and owner.
  if (blocks.length) {
    const boundary = {}
    let used = false
    for (const i of blocks) {
      if (args[i].owner) continue
      args[i] = { owner:boundary, fn:args[i], env }
      used = true
    }
    if (used) unwind = { clear:boundary, next:unwind }
  }
  if (fn.owner) {
    unwind = { mark:fn.owner, next:unwind }
    env = fn.env
    fn = fn.fn
  }
  const iterator = fn(env,...args)
  if (tail === true) task.stack.pop()
  task.stack.push({ iterator, depth, unwind })
}

function leaving(err, unwind) {
  if (!(err instanceof Failure)) return
  for (let u = unwind; u; u = u.next) {
    if (u.mark && !err.boundary) err.boundary = u.mark
    if (u.clear && err.boundary === u.clear) delete err.boundary
  }
}

// A queue is private to one root operation. The host drives only idle time.
// Both simulated and real clocks use the same completion and cancellation rules.
function* operation(fn, args, options) {
  const { maxFrames = 1000000, real = false, print = console.log } = options
  if (!Number.isSafeInteger(maxFrames) || maxFrames < 1) throw new RangeError('invalid --max-frames')
  let now = 0n, order = 0, head = 0, result, defect
  const ready = [], timers = new Set()
  const clock = () => real ? performance.now() : now
  let active = 0, foreignWaits = 0
  const env = { applicative:options.applicative,report:options.report, dictionary:options.dictionary, typeArguments:options.typeArguments, pending:() => BigInt(active-1), now:() => BigInt(real ? Date.now() : now), print, providers:options.providers ?? new Map() }
  const enqueue = (task, value, error) => {
    task.wait = null
    task.value = value
    task.error = error
    ready.push(task)
  }
  function create(fn, env, args, base, parent, index) {
    active++
    const task = { stack:[], base, parent, index, mask:0, started:false }
    task.entry = call(fn,args,env)
    enqueue(task)
    return task
  }
  const root = create(fn,env,args,1)
  if (options.control) options.control.cancel = () => cancel(root)
  function timer(ms,deadline,fire) {
    const t = { at:clock()+(real ? Number(ms) : BigInt(ms)), deadline, order:order++, fire }
    timers.add(t)
    return t
  }
  function choose(group,value,error) {
    group.chosen = { value,error }
    timers.delete(group.deadline)
  }
  function cancel(rootTask) {
    // A suspended child can own arbitrarily many further scopes. Preserve
    // depth-first registration order without consuming a native stack frame.
    const pending = [rootTask]
    while (pending.length) {
      const task = pending.pop()
      task.cancelled = true
      if (task.mask || !task.wait) continue
      const group = task.wait.group
      if (group) {
        if (group.chosen) continue
        choose(group,undefined,new Cancelled())
        for (const child of [...group.children].reverse()) pending.push(child)
      } else if (task.wait.controller) {
        task.wait.controller.abort()
      } else if (!task.wait.hold) {
        timers.delete(task.wait.timer)
        enqueue(task,undefined,new Cancelled())
      }
    }
  }
  function decide(group,value,error) {
    choose(group,value,error)
    for (const child of group.children) cancel(child)
  }
  function launch(group) {
    const { request:r, owner } = group
    while (!group.chosen && group.next < r.branches.length && group.children.size < r.limit) {
      const index = group.next++
      const child = create(r.branches[index],r.env,[],owner.stack.at(-1).depth,group,index)
      group.children.add(child)
    }
  }
  // Record the first defect before unwinding. Cleanup can suspend, yield
  // to a sibling, or raise a second defect before its task completes.
  function crash(task,error) {
    if (!error || error instanceof Failure || error instanceof Cancelled) return
    defect ??= error
    for (let child = task; child.parent; child = child.parent.owner) {
      const g = child.parent
      if (g.chosen?.error === defect) break
      choose(g,undefined,defect)
      for (const sibling of g.children) if (sibling !== child) cancel(sibling)
    }
  }
  function complete(task,value,error) {
    active--
    const group = task.parent
    crash(task,error)
    if (!group) { result = {value,error}; return }
    group.children.delete(task)
    const { mode, branches } = group.request
    if (!group.chosen) {
      if (mode === 'race') {
        if (!error) decide(group,value)
        else group.errors[task.index] = error
      } else if (mode === 'timeout') {
        decide(group,value,group.expired && error instanceof Cancelled ? new Failure(tag('Timeout')) : error)
      } else if (error) decide(group,undefined,error)
      else group.values[task.index] = value
      launch(group)
      if (!group.chosen && !group.children.size && group.next === branches.length)
        decide(group,group.values,group.errors[0])
    }
    if (group.chosen && !group.children.size)
      enqueue(group.owner,group.chosen.value,group.chosen.error)
  }
  function drive(task) {
    if (!task.started) {
      if (task.cancelled) return complete(task,undefined,new Cancelled())
      task.started = true
      try { enter(task,task.entry,maxFrames) }
      catch (e) { return complete(task,undefined,e) }
    }
    let {value,error} = task
    while (task.stack.length) {
      const frame = task.stack.at(-1)
      let step
      try {
        step = error ? frame.iterator.throw(error) : frame.iterator.next(value)
        error = undefined
      } catch (e) {
        crash(task,e)
        leaving(e,frame.unwind)
        task.stack.pop()
        error = e
        continue
      }
      value = step.value
      if (step.done) { task.stack.pop(); continue }
      const r = value
      value = undefined
      if (r.op === 'call') {
        try { enter(task,r,maxFrames) } catch (e) { crash(task,e); error = e }
        continue
      }
      if (r.op === 'mask') {
        task.mask += r.delta
        // The failed stack may occupy the entire budget. Give its cleanup
        // a fresh, bounded entry. A second overflow cannot reset it again.
        if (r.recover && r.delta > 0 && !task.recovery) {
          task.recovery = { frame, depth:frame.depth, mask:task.mask }
          frame.depth = 0
        } else if (r.recover && r.delta < 0 && task.recovery?.mask === task.mask+1) {
          frame.depth = task.recovery.depth
          task.recovery = null
        }
        continue
      }
      if (task.cancelled && !task.mask) { error = new Cancelled(); continue }
      if (r.op === 'checkpoint') continue
      if (r.op === 'foreign') {
        if (!real) { error = new Error('foreign call requires a real host'); continue }
        const controller = new AbortController()
        task.wait = {controller}
        foreignWaits++
        const finish = (value,failed) => {
          foreignWaits--
          if (controller.signal.aborted) enqueue(task,undefined,new Cancelled())
          else if (failed) enqueue(task,undefined,new Failure(tag('JsError',detail(value))))
          else enqueue(task,value)
          options.control.wake?.()
        }
        let returned
        try { returned = Reflect.apply(r.fn,undefined,[...r.inputs,controller.signal]) }
        catch (e) {
          task.wait = null
          foreignWaits--
          error = new Failure(tag('JsError',detail(e)))
          continue
        }
        // A synchronous adapter has no wait. Avoid assimilating arbitrary
        // records as thenables (including a getter named "then").
        try {
          Promise.prototype.then.call(returned,v=>finish(v,false),e=>finish(e,true))
        } catch {
          task.wait = null
          foreignWaits--
          value = returned
          continue
        }
        return
      }
      if (r.op === 'sleep') {
        task.wait = { hold:r.hold, timer:timer(r.ms,false,() =>
          enqueue(task,null,task.cancelled && !task.mask ? new Cancelled() : undefined)) }
        return
      }
      if (r.op === 'fork') {
        if (!r.branches.length) { value = []; continue }
        const group = { owner:task, request:r, next:0, children:new Set(), errors:[], values:[] }
        task.wait = { group }
        if (r.mode === 'timeout') group.deadline = timer(r.timeout,true,() => {
          group.expired = true
          for (const child of group.children) cancel(child)
        })
        launch(group)
        return
      }
      error = new Error('unknown scheduler operation')
    }
    complete(task,value,error)
  }
  while (!result) {
    if (head < ready.length) {
      const task = ready[head++]
      if (head === ready.length) { head = 0; ready.length = 0 }
      drive(task)
      continue
    }
    let first
    for (const t of timers) {
      if (!first || t.at < first.at || (t.at === first.at &&
          (t.deadline < first.deadline || (t.deadline === first.deadline && t.order < first.order)))) first = t
    }
    if (!first && foreignWaits) { yield Infinity; continue }
    if (!first) throw new Error('scheduler stalled')
    if (real && first.at > clock()) { yield first.at - clock(); continue }
    now = first.at
    timers.delete(first)
    first.fire()
  }
  if (defect) throw defect
  if (active || foreignWaits || timers.size || head < ready.length) throw new Error('scheduler leaked children, timers or continuations')
  if (result.error) throw result.error
  return result.value
}

export function run(fn,args = [],options = {}) {
  const loop = operation(fn,args,{ ...options,real:false })
  return loop.next().value
}

export async function runReal(fn,args = [],options = {}) {
  const control = {}
  const loop = operation(fn,args,{ ...options,real:true,control })
  const abort = () => { control.cancel?.(); control.wake?.() }
  options.signal?.addEventListener('abort',abort,{once:true})
  try {
    for (;;) {
      const step = loop.next()
      if (step.done) return step.value
      await new Promise(resolve => {
        const wake = () => {
          clearTimeout(timer)
          control.wake = null
          resolve()
        }
        const timer = setTimeout(wake,Math.min(2147483647,Math.ceil(step.value)))
        control.wake = wake
      })
    }
  } finally { options.signal?.removeEventListener('abort',abort) }
}

export class FailedClaim extends Error {}
export function* claim(env,mode,body,patterns,inequality) {
  const report = env.report
  report.claim++
  let value
  try { value = yield* body() }
  catch (e) {
    if (!(e instanceof Failure)) throw e
    if (mode === 'fails' && match(patterns,[e.value])) return null
    throw new FailedClaim('unexpected failure '+show(e.value))
  }
  if (mode === 'fails' || (mode === 'true' && value !== true))
    throw new FailedClaim('expected '+mode+', got '+show(value))
  if (inequality) report.unequal.push(inequality)
  return null
}
