import test from 'ava'
import net, { AddressInfo } from 'node:net'
import { WebSocketServer, createWebSocketStream } from 'ws'
import { bridge } from './connect_bridge'

// A stand-in relay: checks the bearer, then echoes the stream back (as if
// the database answered with what it got).
const fakeRelay = async (status = 0) => {
  const wss = new WebSocketServer({
    port: 0,
    verifyClient: (info, cb) =>
      status
        ? cb(false, status)
        : cb(info.req.headers.authorization === 'Bearer t1', 401)
  })
  wss.on('connection', ws => {
    const s = createWebSocketStream(ws)
    s.pipe(s)
  })
  await new Promise(r => wss.once('listening', r))
  return { wss, url: `ws://127.0.0.1:${(wss.address() as AddressInfo).port}` }
}

const through = async (relay_url: string) => {
  const reasons: Array<string | null> = []
  const server = net.createServer(s =>
    bridge(
      s,
      async () => ({ relay_url, ticket: 't1' }),
      why => reasons.push(why)
    )
  )
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  return { server, port, reasons }
}

test('a local connection goes through the relay and back', async t => {
  const relay = await fakeRelay()
  const local = await through(relay.url)
  const client = net.connect(local.port, '127.0.0.1')
  const got = await new Promise<string>(resolve => {
    client.on('data', d => resolve(d.toString()))
    client.write('SELECT 1')
  })
  t.is(got, 'SELECT 1')
  client.destroy()
  local.server.close()
  relay.wss.close()
})

test('a refusal is explained once and the local connection closes', async t => {
  const relay = await fakeRelay(429)
  const local = await through(relay.url)
  const client = net.connect(local.port, '127.0.0.1')
  await new Promise(r => client.on('close', r))
  await new Promise(r => setTimeout(r, 50))
  t.deepEqual(local.reasons, [
    'too many connections open through the tunnel at once'
  ])
  local.server.close()
  relay.wss.close()
})

test('no ticket: the local connection closes with the reason', async t => {
  const reasons: Array<string | null> = []
  const server = net.createServer(s =>
    bridge(
      s,
      async () => {
        throw new Error('plan_required')
      },
      why => reasons.push(why)
    )
  )
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const client = net.connect(
    (server.address() as AddressInfo).port,
    '127.0.0.1'
  )
  await new Promise(r => client.on('close', r))
  t.deepEqual(reasons, ['could not get a ticket: plan_required'])
  server.close()
})
