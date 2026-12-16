import net from 'node:net'
import { WebSocket, createWebSocketStream } from 'ws'
import { CLOSE_REASON, REFUSED_REASON } from './connect_info'

// The bytes of `faable deploy databases connect` (D-31), apart from the
// command so it is tested without the CLI around it.

/** One local connection: a fresh ticket, a websocket, bytes both ways. */
export const bridge = async (
  socket: net.Socket,
  open: () => Promise<{ relay_url: string; ticket: string }>,
  onClose: (why: string | null) => void
) => {
  // Refused, errored and closed can all fire for one connection: report once.
  let reported = false
  const done = (why: string | null) => {
    if (reported) return
    reported = true
    onClose(why)
  }
  // The local client can go away before the websocket opens (a GUI probing
  // the port): without a listener that reset would crash the command.
  socket.on('error', () => socket.destroy())
  socket.pause()
  let t: { relay_url: string; ticket: string }
  try {
    t = await open()
  } catch (e) {
    socket.destroy()
    done(`could not get a ticket: ${(e as Error).message}`)
    return
  }
  const ws = new WebSocket(t.relay_url, {
    headers: { authorization: `Bearer ${t.ticket}` },
    handshakeTimeout: 15_000
  })
  ws.on('unexpected-response', (_req, res) => {
    socket.destroy()
    done(
      REFUSED_REASON[res.statusCode ?? 0] ?? `relay answered ${res.statusCode}`
    )
    ws.terminate()
  })
  ws.on('error', e => {
    socket.destroy()
    done(`relay unreachable: ${e.message}`)
  })
  ws.on('open', () => {
    const stream = createWebSocketStream(ws)
    socket.pipe(stream).pipe(socket)
    socket.resume()
    stream.on('error', () => socket.destroy())
    socket.on('close', () => ws.close())
  })
  ws.on('close', code => {
    socket.destroy()
    done(CLOSE_REASON[code] ?? null)
  })
}
