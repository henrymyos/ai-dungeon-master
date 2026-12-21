/**
 * A server-sent-events body whose work outlives its reader. When the player
 * disconnects, enqueue() throws, which used to abort the turn before the reply
 * was saved; here send() becomes a no-op and `run` finishes. Hand `finished`
 * to after() so the host keeps the function alive until then.
 */
export function sseStream(
  run: (send: (event: object) => void, gone: () => boolean) => Promise<void>,
): { body: ReadableStream<Uint8Array>; finished: Promise<void> } {
  const encoder = new TextEncoder();
  let gone = false;
  let finished!: Promise<void>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: object) => {
        if (!gone) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      finished = run(send, () => gone).finally(() => {
        if (!gone) controller.close();
      });
    },
    cancel() {
      gone = true;
    },
  });
  return { body, finished };
}
