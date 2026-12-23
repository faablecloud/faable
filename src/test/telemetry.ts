import http from 'node:http'
import type { AddressInfo } from 'node:net'

// Where the tests point FAABLE_TELEMETRY_URL: it keeps what each report said
// (src/plugins/telemetry.ts).
export interface TelemetryReport {
  method: string
  body: Record<string, unknown>
}

export const telemetry_sink = async () => {
  const reports: TelemetryReport[] = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', d => (raw += d))
    req.on('end', () => {
      reports.push({ method: req.method ?? '', body: JSON.parse(raw) })
      res.writeHead(204).end()
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}/cli/telemetry`,
    reports,
    close: () => new Promise<void>(r => server.close(() => r()))
  }
}
