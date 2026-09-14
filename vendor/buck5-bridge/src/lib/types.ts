export type ServerMessage =
  | 'WELCOME'
  | 'GOODBYE'
  | 'STOP'
  | 'ROOM_FULL'
  | 'ROOM_EMPTY'
  | 'ROOM_READY'
  | 'ROOM_NOT_READY'
  | 'ROOM_ERROR';

/**
 * The potential states of the room
 */
export type RoomState = 'NOT_READY' | 'READY' | 'FULL' | 'EMPTY';

/**
 * The identity message sent to the server during the handshake
 */
export interface ClientIdentity {
  /**
   * The name of the application that is joining.
   */
  name: string;
  /**
   * The name of the room you like to join.
   */
  room: string;
}

/**
 * The message sent to the server to run a command.
 */
export interface ServerCommand {
  /**
   * Command to run
   */
  command: string;
  /**
   * Name of the room to run the command in
   */
  room: string;
}

/**
 * A generic message that can be sent to the server with a payload.
 */
export interface Message<T> {
  /**
   * The message identifier
   */
  message: string;
  /**
   * The target room to send this message in
   */
  room: string;
  /**
   * An optional peer name to send this message to.
   */
  target_peer?: string;
  /**
   * An optional payload to send.
   */
  payload?: T;
}

/**
 * A generic message that can be sent to the server with a simple type such as string or number.
 */
export interface SimpleResponse<T = boolean | number | string> {
  value: T;
}

/**
 * Allows us to send a request to launch other apps via the DCC
 */
export interface RunAppRequest {
  /**
   * Name of the tool/app to run.
   */
  appName: string;
  /**
   * Any options that should be passed to the app on startup.
   */
  options?: { [key: string]: unknown };
}

/**
 * A Callback function that is called when a message is received
 */
export type BridgeCallback<Payload = unknown> = (
  ws: BridgeWebSocket,
  message?: Message<Payload>,
) => void;
/**
 * A typed callback function that is called when a message is received
 */
export type ResponseCallback<Response, Payload> = (
  payload?: Payload,
) => Response;

/**
 * An extension of the WebSocket interface that hold extra callbacks and state
 */
export interface BridgeWebSocket extends WebSocket {
  /**
   * The current state of the room
   */
  roomState: RoomState;
  /**
   * List of callbacks that listen for messages. The keys are the message identifiers.
   */
  callbacks: {
    [key: string]: BridgeCallback;
  };

  /**
   * Listens for a message to be sent to the server
   *
   * @param message Message identifier to listen to
   * @param callback The callback to run when the message is received
   * @returns
   */
  on: <Response = unknown>(
    message: string,
    callback: BridgeCallback<Response>,
  ) => void;

  /**
   * Listens for a message to be sent to the server only once.
   *
   * @param message Message identifier to listen to
   * @param callback The callback to run when the message is received
   * @param timeoutCallback The callback to call when the timeout is reached
   * @param timeout The timeout in milliseconds (or undefined for no timeout)
   * @returns
   */
  once: <Response = unknown>(
    message: string,
    callback: BridgeCallback<Response>,
    timeoutCallback?: () => void,
    timeout?: number,
  ) => void;

  /**
   * Allows for sending a request to the daemon.
   *
   * @param message The message identifier without '-request' or '-response'
   * @param payload The message payload
   * @param timeout If true, the message will timeout after 5 seconds
   * @param target_peer Optionally a name for the target peer.
   * @returns A promise that resolves to the server's response
   */
  sendRequest: <Response = unknown, Payload = unknown>(
    message: string,
    payload?: Payload,
    timeout?: boolean,
    target_peer?: string,
  ) => Promise<Message<Response>>;

  /**
   * Allows for listening for a request from the daemon.
   *
   * This is a convenience method for the `on` method.
   *
   * @param message The message identifier without '-request' or '-response'
   * @param callback The callback to run when the message is received
   * @returns
   */
  onRequest: <Response = unknown, Payload = unknown>(
    message: string,
    callback: ResponseCallback<Response, Payload>,
  ) => void;

  /**
   * Checks if the receiving application has all the required features
   *
   * @param features An array of feature names
   * @returns An array of missing features
   */
  checkFeatures: (features: string[]) => Promise<string[]>;
}
