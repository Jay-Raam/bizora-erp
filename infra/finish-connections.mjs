// Loaded before the web app starts, see keel-web@.service.
//
// A copy that is asked to stop waits until every connection is closed. Nginx uses a connection again
// and again while there is traffic, so one that was busy at that moment would never be closed, and
// the copy would be killed after 30 seconds. From then on each answer says that it is the last one.
import { subscribe } from "node:diagnostics_channel"

const underWay = new Set()
let stopping = false

const makeLast = (response) => {
  if (!response.headersSent) response.setHeader("Connection", "close")
}

subscribe("http.server.request.start", ({ response }) => {
  if (stopping) return makeLast(response)
  underWay.add(response)
  response.once("close", () => underWay.delete(response))
})

process.once("SIGTERM", () => {
  stopping = true
  underWay.forEach(makeLast)
})
