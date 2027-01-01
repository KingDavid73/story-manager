import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFile, realpath, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { importedFolder, ImportError, importStory } from './scripts/storyImport.ts'
import { maxManuscriptBytes } from './src/splitManuscript.ts'

// https://vite.dev/config/
export default defineConfig({
  // Chapter files are loaded by the API. Watching the staging folder can lock
  // it on Windows and trigger a page reload in the middle of an import.
  server: { watch: { ignored: ['**/story-data/**'] } },
  plugins: [
    react(),
    {
      name: 'story-source-api',
      configureServer(server) {
        const storyRoot = path.resolve(server.config.root, 'story-data')
        const writes = new Map<string, Promise<void>>()
        // Imported books stay outside public/ and therefore outside static builds.
        const indexes = new Map([
          ['/story-data/project.json', 'project.json'],
          ['/story-data/current.json', 'current.json'],
        ])
        server.middlewares.use(async (request, response, next) => {
          const url = new URL(request.url ?? '/', 'http://localhost')
          const file = indexes.get(url.pathname)
          if (!file || request.method !== 'GET') return next()
          try {
            const data = await readFile(path.join(server.config.root, importedFolder, file))
            response.setHeader('Content-Type', 'application/json; charset=utf-8')
            response.setHeader('Cache-Control', 'no-store')
            response.end(data)
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return next()
            next(error)
          }
        })

        server.middlewares.use('/api/import', async (request, response) => {
          const fail = (status: number, message: string) => {
            response.statusCode = status
            response.end(message)
          }
          if (request.method !== 'POST') return fail(405, 'Method not allowed')
          if (request.headers.origin !== 'http://' + request.headers.host) return fail(403, 'Local imports only')
          if (!request.headers['content-type']?.startsWith('text/plain')) return fail(415, 'Expected plain text')
          const url = new URL(request.url ?? '/', 'http://localhost')
          const title = url.searchParams.get('title') ?? ''
          try {
            const chunks: Buffer[] = []
            let size = 0
            for await (const chunk of request) {
              size += chunk.length
              if (size > maxManuscriptBytes) return fail(413, 'Manuscripts must be 10 MB or smaller.')
              chunks.push(chunk)
            }
            const count = await importStory(server.config.root, title, Buffer.concat(chunks).toString('utf8'))
            response.setHeader('Content-Type', 'application/json')
            response.end(JSON.stringify({ count }))
          } catch (error) {
            if (error instanceof ImportError) return fail(409, error.message)
            fail(400, 'Could not import this manuscript. Check the chapter headings and file permissions.')
          }
        })
        const revision = (content: string) => `"${createHash('sha256').update(content).digest('hex')}"`

        async function readSource(file: string) {
          const [root, target] = await Promise.all([realpath(storyRoot), realpath(file)])
          if (!target.startsWith(root + path.sep) || path.extname(target).toLowerCase() !== '.md') {
            throw new Error('Invalid chapter path')
          }
          return { target, content: await readFile(target, 'utf8') }
        }

        function resolveChapterPath(url: string) {
          const requestUrl = new URL(url, 'http://localhost')
          const requestedPath = requestUrl.searchParams.get('path') ?? ''
          const resolvedPath = path.resolve(server.config.root, requestedPath)

          if (!resolvedPath.startsWith(storyRoot + path.sep) || path.extname(resolvedPath).toLowerCase() !== '.md') {
            return null
          }

          return resolvedPath
        }

        server.middlewares.use('/api/chapter-source', (request, response) => {
          const resolvedPath = resolveChapterPath(request.url ?? '')
          if (!resolvedPath) {
            response.statusCode = 400
            response.end('Invalid chapter path')
            return
          }

          if (request.method === 'GET') {
            void readSource(resolvedPath)
              .then(({ content }) => {
                response.setHeader('Content-Type', 'text/plain; charset=utf-8')
                response.setHeader('Cache-Control', 'no-store')
                response.setHeader('ETag', revision(content))
                response.end(content)
              })
              .catch(() => {
                response.statusCode = 404
                response.end('Chapter source not found')
              })
            return
          }

          if (request.method === 'POST') {
            if (request.headers.origin && request.headers.origin !== `http://${request.headers.host}`) {
              response.statusCode = 403
              response.end('Cross-origin writes are not allowed')
              return
            }
            let body = ''
            let tooLarge = false
            request.setEncoding('utf8')
            request.on('data', (chunk) => {
              if (tooLarge) return
              body += chunk
              if (Buffer.byteLength(body, 'utf8') > 1024 * 1024) {
                tooLarge = true
                body = ''
                response.statusCode = 413
                response.end('Chapter source exceeds 1 MB')
              }
            })
            request.on('end', () => {
              if (tooLarge || request.aborted) return
              const pending = (writes.get(resolvedPath) ?? Promise.resolve())
                .then(async () => {
                  const { target, content } = await readSource(resolvedPath)
                  if (request.headers['if-match'] && request.headers['if-match'] !== revision(content)) {
                    response.statusCode = 409
                    response.end('Chapter source changed on disk')
                    return
                  }
                  await writeFile(target, body, 'utf8')
                  response.setHeader('Content-Type', 'application/json')
                  response.setHeader('ETag', revision(body))
                  response.end(JSON.stringify({ ok: true }))
                })
                .catch(() => {
                  response.statusCode = 500
                  response.end('Unable to save chapter source')
                })
              writes.set(resolvedPath, pending)
              void pending.finally(() => {
                if (writes.get(resolvedPath) === pending) writes.delete(resolvedPath)
              })
            })
            return
          }

          response.statusCode = 405
          response.end('Method not allowed')
        })
      },
    },
  ],
})
