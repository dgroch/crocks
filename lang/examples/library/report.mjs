import { counts } from './generated/Tags.js'

for (const [word, count] of counts('Tea  pie\nTEA')) console.log(word, String(count))
