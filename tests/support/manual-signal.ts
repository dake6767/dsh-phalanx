/** A one-shot handshake between an in-flight request and its test driver. */
export function manualSignal() {
  let resolve!: () => void
  const promise = new Promise<void>(done => {
    resolve = done
  })
  return { resolve, promise }
}
