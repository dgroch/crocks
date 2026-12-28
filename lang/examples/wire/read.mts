import { lines } from './out/Order.js'
import { decimalToString, unwrap } from './out/crk_runtime.js'

// Read the body as text before a JavaScript number can round the identifier.
const raw = '{"items":[{"id":9007199254740993,"price":12.34}]}'
const order = unwrap(lines(raw))
for (const item of order) console.log(item.id.toString(), decimalToString(item.price))
