import { start, type $Host } from './out/Prices.js'
import { fromNullable, none, real_js, some, toNullable, unwrap, withApp } from './out/crk_runtime.js'

const host = {
  shop: {
    async lookup(sku, signal) {
      signal.throwIfAborted()
      return sku === 'tea' ? some({ title: 'Tea', price: 299, note: fromNullable('hot') }) : none
    }
  }
} satisfies $Host

export const prices = await withApp(start({Js: real_js}, {host}), async app => {
  const normal = toNullable(unwrap(await app.quote('tea', 2)))
  const promo = app.withHost({
    shop: { lookup: () => some({ title: 'Tea', price: 250n, note: none }) }
  })
  const discount = toNullable(unwrap(await promo.quote('tea', 2)))
  return [normal, discount]
})
console.log(...prices)
