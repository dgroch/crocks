// Compile-time regression checks. Run with tsc --strict --noEmit.
import { start, type $Host, type $Adapters } from './out/Prices.js'
import { none, real_js, some, toNullable, unwrap } from './out/crk_runtime.js'

const lookup: $Adapters['host:shop']['lookup'] = (sku, signal) => {
  const key: string = sku
  const cancelled: boolean = signal.aborted
  return cancelled ? none : some({ title: key, price: 250n, note: none })
}
const host: $Host = { shop: {lookup} }

async function contract() {
  const app = await start({Js:real_js},{host})
  const price: bigint | null = toNullable(unwrap(await app.quote('tea', 2)))
  // @ts-expect-error host method names are checked
  app.withHost({shop:{look_up:lookup}})
  // @ts-expect-error callback must return Maybe(Item)
  app.withHost({shop:{lookup:()=>42}})
  // @ts-expect-error a complete host at startup must supply every required method
  await start({Js:real_js},{host:{shop:{}}})
  // @ts-expect-error the service token is required
  await start({})
  // @ts-expect-error Int has no implicit string conversion
  await app.quote('tea', '2')
  await app.stop()
  return price
}
void contract
