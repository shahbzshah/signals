/**
 * Shared SSE client fan-out for the feeds: one Set of responses, one
 * `event:`/`data:` writer, one immediate status frame on connect.
 * `getStatus` is called per connect so the frame is always current.
 */
export function createFeedHub(getStatus) {
  const clients = new Set();

  function broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of clients) {
      try {
        client.write(payload);
      } catch {
        // A dead client is dropped on its close handler; ignore here.
      }
    }
  }

  function addClient(response) {
    clients.add(response);
    try {
      response.write(`event: status\ndata: ${JSON.stringify(getStatus())}\n\n`);
    } catch {
      clients.delete(response);
    }
  }

  function removeClient(response) {
    clients.delete(response);
  }

  return {
    broadcast,
    addClient,
    removeClient,
    get clientCount() {
      return clients.size;
    },
  };
}
