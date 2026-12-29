import fs from 'node:fs'
import path from 'node:path'
import { filePattern } from './vault.mjs'
const exists = (file) => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile()
const directory = (file) =>
  fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory()
export function assetHandlers(handle) {
  const uploads = new Map()
  for (const op of ['putAsset', 'getAsset'])
    handle(op, ({ file, at, total, data }, { root }) => {
      const dir = path.join(root, 'assets')
      if (!filePattern.test(file) || !Number.isSafeInteger(at) || at < 0)
        throw Error('Asset')
      if (!fs.existsSync(dir) && op === 'putAsset') fs.mkdirSync(dir)
      if (!directory(dir)) throw Error('Unsafe assets')
      const dest = path.join(dir, file)
      if (op === 'getAsset') {
        if (!exists(dest) || fs.statSync(dest).size > 24e6) throw Error('Asset')
        const total = fs.statSync(dest).size
        if (at > total) throw Error('Offset')
        const part = Buffer.alloc(Math.min(98304, total - at))
        const fd = fs.openSync(dest, 'r')
        try {
          if (fs.readSync(fd, part, 0, part.length, at) !== part.length)
            throw Error('Asset changed')
        } finally {
          fs.closeSync(fd)
        }
        const type = file.split('.').pop()
        return {
          size: part.length,
          total,
          data: part.toString('base64'),
          mime: 'image/' + ({ svg: 'svg+xml', jpg: 'jpeg' }[type] || type),
        }
      }
      if (file.endsWith('.svg') || !Number.isSafeInteger(total) || total > 24e6)
        throw Error('Asset')
      const bytes = Buffer.from(data, 'base64')
      if (!at) uploads.set(dest, { parts: [], size: 0 })
      const prev = uploads.get(dest)
      if (prev?.size !== at || at + bytes.length > total) throw Error('Offset')
      prev.parts.push(bytes)
      prev.size += bytes.length
      if (prev.size === total) {
        uploads.delete(dest)
        fs.writeFileSync(dest, Buffer.concat(prev.parts), { flag: 'wx' })
      }
      return {}
    })
}
