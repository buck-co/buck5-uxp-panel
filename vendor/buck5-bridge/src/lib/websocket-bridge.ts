/**
 * Websocket bridge implementations for Buck5.
 */

import type {
  BridgeCallback,
  BridgeWebSocket,
  ClientIdentity,
  Message,
  ResponseCallback,
  ServerCommand,
  ServerMessage,
} from './types.js';

/**
 * Establish a connection to the daemon and wait for the handshake
 *
 * @param appName - Name of your app
 * @param roomName - in Buck5 Frontend is the appWindow.label
 * @param onClose - execute when the connection is closed
 */
export const connectToDaemon = (
  appName: string,
  roomName: string,
  bridgeHost: string,
  onClose: () => void,
): BridgeWebSocket => {
  // connect to daemon over websocket
  const ws = new WebSocket(bridgeHost) as BridgeWebSocket;
  ws.roomState = 'NOT_READY';
  ws.callbacks = {};

  // Give the websocket some extra functionality
  ws.on = <Response = unknown>(
    message: string,
    callback: BridgeCallback<Response>,
  ) => {
    if (message in ws.callbacks) {
      console.warn(
        `A callback for ${message} already exists and will be overwritten.`,
      );
    }
    ws.callbacks[message] = callback as BridgeCallback;
  };

  ws.once = <Response = unknown>(
    message: string,
    callback: BridgeCallback<Response>,
    timeoutCallback?: () => void,
    timeout?: number,
  ) => {
    let timeoutHandle: NodeJS.Timeout;
    if (timeoutCallback) {
      timeoutHandle = setTimeout(() => {
        if (message in ws.callbacks) {
          delete ws.callbacks[message];
        }
        timeoutCallback();
      }, timeout || 5000);
    }
    // Wrap our message callback in a function that removes itself
    ws.on(message, (ws: BridgeWebSocket, payload?: Message<Response>) => {
      try {
        callback(ws, payload);
      } catch (e) {
        console.error('Callback failed:', e);
      } finally {
        // remove self from the callback stack
        delete ws.callbacks[message];
        if (timeoutHandle) {
          clearTimeout(timeoutHandle);
        }
      }
    });
  };

  ws.sendRequest = async <Response, Payload>(
    message: string,
    payload?: Payload,
    timeout = true,
    target_peer?: string,
  ): Promise<Message<Response>> => {
    const requestMessage = `${message}_request`;
    const responseMessage = `${message}_response`;
    return sendRequestAsync(
      ws,
      roomName,
      requestMessage,
      responseMessage,
      payload,
      timeout,
      target_peer,
    );
  };

  ws.onRequest = <Response, Payload>(
    message: string,
    callback: ResponseCallback<Response, Payload>,
  ): void => {
    const requestMessage = `${message}_request`;
    const responseMessage = `${message}_response`;

    ws.on(requestMessage, (ws: BridgeWebSocket, msg?: Message<Payload>) => {
      try {
        if (!msg) throw 'No message supplied';
        const result = callback(msg.payload);
        if (result instanceof Promise) {
          result.then((result) => {
            sendMessage(ws, roomName, responseMessage, result, msg.target_peer);
          });
        } else {
          sendMessage(ws, roomName, responseMessage, result, msg.target_peer);
        }
      } catch (e) {
        console.error(e);
      }
    });
  };

  ws.checkFeatures = async (features: string[]): Promise<string[]> => {
    return ws
      .sendRequest<{ missing: string[] }, { features: string[] }>(
        'check_features',
        {
          features: features,
        },
      )
      .then(({ payload }) => {
        return payload?.missing || [];
      });
  };

  //
  ws.onopen = async (_) => {
    console.debug('Connection Started');

    // Tell daemon what room to join and who we are
    ws.send(
      JSON.stringify({
        name: appName,
        room: roomName,
      } as ClientIdentity),
    );
  };

  ws.onmessage = waitForHandshake(ws, roomName);

  ws.onclose = (_e: CloseEvent) => {
    console.debug('Connection Closed');
    onClose();
  };

  ws.onerror = (e) => {
    console.error('Connection Error:', e);
  };

  // Room status callbacks
  ws.on('ROOM_READY', (ws) => {
    ws.roomState = 'READY';
  });
  ws.on('ROOM_NOT_READY', (ws) => {
    ws.roomState = 'NOT_READY';
  });
  ws.on('ROOM_FULL', (ws) => {
    ws.roomState = 'FULL';
  });
  ws.on('ROOM_EMPTY', (ws) => {
    ws.roomState = 'EMPTY';
  });
  // TODO: Room error callback

  // Shutdown callback
  ws.on('STOP', async (ws) => {
    ws.close();
  });

  // Callback to check if the receiving application has all the required callbacks
  ws.onRequest<{ missing: string[] }, { features: string[] }>(
    'check_features',
    (payload) => {
      if (!payload) return { missing: [] };

      // We can see if we registered all the features by checking the keys
      // in app.callbacks.
      const missing = payload.features.filter(
        (feature) => !(`${feature}_request` in ws.callbacks),
      );

      return {
        missing: missing,
      };
    },
  );

  return ws;
};

/**
 * Send a message with optional payload to the other clients
 *
 * @param roomName - in Buck5 Frontend is the appWindow.label
 * @param ws - WebSocket to send message on
 * @param message - Message to send
 * @param payload - Optional payload to send
 * @param target_peer - Optional peer to send the message to
 */
export const sendMessage = async <Payload>(
  ws: BridgeWebSocket,
  roomName: string,
  message: string,
  payload?: Payload,
  target_peer?: string,
) => {
  const data: Message<Payload> = {
    message: message,
    room: roomName,
  };

  if (payload) {
    // Attach payload if it exists
    data.payload = payload;
  }

  if (target_peer) {
    data.target_peer = target_peer;
  }

  // Some timeout settings
  const maxTimeout = 30 * 1000; // 30 seconds
  const timer = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const timerTick = 500;
  let timeCounter = 0;

  while (ws.roomState !== 'READY') {
    console.debug('Waiting for room to become ready..');
    // Wait for room to be ready
    await timer(timerTick);
    timeCounter += timerTick;
    if (timeCounter >= maxTimeout) {
      console.error(
        'Timed out waiting for room to become ready. Message not sent.',
      );
      return;
    }
  }

  const jsonData = JSON.stringify(data);
  console.debug(`Sending message: ${jsonData}`);

  ws.send(jsonData);
};

/**
 * Send a message with optional payload to the other clients. This method
 * is using a Promise based approach to wait for the response.
 *
 * @param ws WebSocket connection
 * @param roomName Room name to send message to
 * @param requestMessage Request message name
 * @param responseMessage Response message name
 * @param payload The payload to send
 * @param timeout Whether to timeout or not. Default: true
 * @param target_peer Optional target peer name
 * @returns A Promise that resolves to the response
 */
const sendRequestAsync = async <Response, Payload>(
  ws: BridgeWebSocket,
  roomName: string,
  requestMessage: string,
  responseMessage: string,
  payload?: Payload,
  timeout = true,
  target_peer?: string,
): Promise<Message<Response>> => {
  await sendMessage(ws, roomName, requestMessage, payload, target_peer);

  // Listen for the response once
  return new Promise((resolve, reject) => {
    if (timeout) {
      ws.once<Response>(
        responseMessage,
        (_, response) => {
          if (response) resolve(response);
        },
        () => {
          reject(`Request '${requestMessage}' timed out..`);
        },
        5000,
      );
    } else {
      ws.once<Response>(responseMessage, (_, response) => {
        if (response) resolve(response);
      });
    }
  });
};

/**
 * Wait for welcome message from daemon
 *
 * @param ws - WebSocket to wait for handshake on
 * @param roomName - in Buck5 Frontend is the appWindow.label
 */
const waitForHandshake = (ws: BridgeWebSocket, roomName: string) => {
  return (e: MessageEvent) => {
    const data: ServerMessage = e.data;
    // Room is ready when we receive a welcome message
    if (data === 'WELCOME') {
      // Update callback to handle messages
      ws.onmessage = handleMessages(ws);
    } else if (data === 'GOODBYE') {
      console.log('Goodbye received, disconnecting from server.');
      ws.close();
    } else if (data === 'ROOM_FULL') {
      // Room is full, so we disconnect
      console.warn('Room is full');
      disconnectFromDaemon(ws, roomName)();
    } else if (data === 'ROOM_ERROR') {
      // There was an error joining the room
      console.error('Error joining room');
      disconnectFromDaemon(ws, roomName)();
    } else {
      console.warn(
        'Unexpected message received, Disconnecting from server.',
        data,
      );
      // Disconnect from daemon
      disconnectFromDaemon(ws, roomName);
    }
  };
};

/**
 * Disconnect from daemon
 *
 * @param ws - WebSocket to disconnect
 * @param roomName - in Buck5 Frontend is the appWindow.label
 * @param keepAlive - Keeps the room alive even if we disconnect.
 */
export const disconnectFromDaemon = (
  ws: BridgeWebSocket,
  roomName: string,
  keepAlive = false,
) => {
  // We return a callback so that we can try again if the connection is still connecting.
  return () => {
    if (ws !== undefined) console.log('Closing bridge', ws.url);
    if (ws.readyState === ws.CLOSED) {
      console.debug('Already closed');
      return true;
    }
    if (typeof ws !== 'undefined' && ws.readyState !== ws.OPEN) {
      console.debug("Still connecting.. Can't close");
      ws.onopen = disconnectFromDaemon(ws, roomName);
      return false;
    }
    if (!keepAlive) {
      ws.send(
        JSON.stringify({
          command: 'Finished',
          room: roomName,
        } as ServerCommand),
      );

      setTimeout(() => {
        if (typeof ws !== 'undefined' && ws.readyState !== ws.OPEN) {
          return;
        }
        console.log('Timeout reached, closing connection.');
        ws.close();
      }, 2000);
    } else {
      ws.close();
    }
    return true;
  };
};

/**
 * Handle messages coming from the server or other clients
 *
 * @param ws - WebSocket to handle messages for
 */
const handleMessages = (ws: BridgeWebSocket) => {
  return (e: MessageEvent) => {
    const data: string = e.data;
    try {
      const message: Message<unknown> = JSON.parse(e.data);
      // If parsing succeeds, we got a client message
      console.debug(`Client Message Received: ${e.data}`);

      // Read message and pass to callback
      if (message.message in ws.callbacks) {
        ws.callbacks[message.message](ws, message);
      }
    } catch (_) {
      console.debug(`Server Message Received: ${data}`);
      if (data in ws.callbacks) {
        // We got a built-in message, so we simply call a callback
        ws.callbacks[data](ws);
      }
    }
  };
};
