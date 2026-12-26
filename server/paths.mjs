import { fileURLToPath } from 'node:url'
import { join, resolve } from 'node:path'
export const root=fileURLToPath(new URL('../',import.meta.url))
export const data=resolve(process.env.REVIEWLOOP_DATA || join(root,'.local'))
export const runtime=join(data,'session.json')
