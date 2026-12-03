export function mockWebLocks(): void {
  const descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks')
  const queues = new Map<string, Promise<unknown>>()
  beforeAll(() =>
    Object.defineProperty(navigator, 'locks', {
      configurable: true,
      value: {
        request(name: string, options: unknown, callback?: (lock: { name: string }) => unknown): Promise<unknown> {
          const run = typeof options === 'function' ? options : callback
          const result = (queues.get(name) ?? Promise.resolve()).then(() => run?.({ name }))
          queues.set(
            name,
            result.catch(() => undefined),
          )
          return result
        },
      },
    }),
  )
  afterAll(() => {
    if (descriptor) Object.defineProperty(navigator, 'locks', descriptor)
    else Reflect.deleteProperty(navigator, 'locks')
  })
}
