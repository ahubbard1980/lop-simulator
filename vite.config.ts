import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Dev only: lets the end-of-match video renderer (outro-render.html) save what
 * it renders into public/outro/. `POST /__outro/save?name=leylines-loop.mp4`
 * with the file as the body.
 */
function outroSave(): Plugin {
  return {
    name: 'outro-save',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__outro/save', (req, res) => {
        const name = new URL(req.url ?? '', 'http://x').searchParams.get('name') ?? ''
        if (req.method !== 'POST' || !/^[a-z0-9-]+\.(mp4|jpg)$/.test(name)) {
          res.statusCode = 400
          res.end('bad request')
          return
        }
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          const dir = fileURLToPath(new URL('./public/outro', import.meta.url))
          mkdirSync(dir, { recursive: true })
          const body = Buffer.concat(chunks)
          writeFileSync(resolve(dir, name), body)
          res.end(JSON.stringify({ name, bytes: body.length }))
        })
      })
    },
  }
}

/**
 * Dev only: lets the card sound audition page (scripts/cue-try/index.html) put
 * the take you choose into the game. `POST /__cue/pick?id=c160&take=1` copies
 * that take into public/audio/cards/ and notes the choice in its cards.json.
 */
function cuePick(): Plugin {
  return {
    name: 'cue-pick',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__cue/pick', (req, res) => {
        const q = new URL(req.url ?? '', 'http://x').searchParams
        const list = fileURLToPath(new URL('./scripts/cue-try/cards.json', import.meta.url))
        const cards = JSON.parse(readFileSync(list, 'utf8')) as { aff: string; id: string; kind: 'v' | 'e'; n: number; pick: number; chosen?: boolean }[]
        const card = cards.find((c) => c.id === q.get('id'))
        const take = Number(q.get('take'))
        if (req.method !== 'POST' || !card || !Number.isInteger(take) || take < 1 || take > card.n) {
          res.statusCode = 400
          res.end('bad request')
          return
        }
        try {
          // A card that speaks has two clips: the voice, and the sounds around it.
          for (const part of card.kind === 'v' ? ['-voice', '-fx'] : [''])
            copyFileSync(
              fileURLToPath(new URL(`./scripts/cue-try/${card.aff}/${card.id}-${card.kind}${take}${part}.aac`, import.meta.url)),
              fileURLToPath(new URL(`./public/audio/cards/${card.aff}/${card.id}${part}.aac`, import.meta.url)),
            )
          card.pick = take
          card.chosen = true
          writeFileSync(list, JSON.stringify(cards, null, 1))
          res.end(JSON.stringify({ id: card.id, take }))
        } catch (e) {
          res.statusCode = 500
          res.end(String(e))
        }
      })
    },
  }
}

/**
 * Lets browsers keep the game's sounds for good, yet play a replaced one
 * straight away. `virtual:sound-versions` is a short fingerprint of every file
 * in public/audio; the game asks for each with its own (`…mp3?v=1a2b3c`, see
 * src/audio/versions.ts), so a changed file has a new address. vercel.json
 * says anything asked for that way never changes. While developing it's empty:
 * sounds are fetched afresh.
 */
function soundVersions(): Plugin {
  const NAME = 'virtual:sound-versions'
  let building = false
  return {
    name: 'sound-versions',
    configResolved(config) {
      building = config.command === 'build'
    },
    resolveId: (id) => (id === NAME ? `\0${NAME}` : undefined),
    load(id) {
      if (id !== `\0${NAME}`) return
      const dir = fileURLToPath(new URL('./public/audio', import.meta.url))
      const versions: Record<string, string> = {}
      if (building)
        for (const f of readdirSync(dir, { recursive: true, withFileTypes: true })) {
          if (!f.isFile()) continue
          const path = resolve(f.parentPath, f.name)
          versions[path.slice(resolve(dir).length + 1).replace(/\\/g, '/')] = createHash('sha256').update(readFileSync(path)).digest('hex').slice(0, 6)
        }
      return `export default ${JSON.stringify(versions)}`
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), soundVersions(), outroSave(), cuePick()],
  server: {
    watch: {
      // "Web Design Elements" is a scratch folder of raw source assets
      // (not imported by the app — finished ornaments get copied into
      // public/ as needed), and dropping large freshly-generated images in
      // there has repeatedly crashed the dev server with an EBUSY error
      // when Vite's watcher tries to stat a file that's still mid-write.
      // It doesn't need to be watched at all.
      // public/outro gets the rendered end-of-match videos written into it
      // (Vite only learns of new files there on a restart).
      ignored: ['**/Web Design Elements/**', '**/public/outro/**'],
    },
  },
})
