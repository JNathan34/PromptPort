export const fail = (status, message, retryAfter) => Object.assign(Error(message), { status, retryAfter });

function setting(env, name, fallback, min, max) {
  const value = env[name] || String(fallback);
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
    throw Error(`${name} must be a whole number from ${min} to ${max}.`);
  return Number(value);
}

// Hold only live HTTP requests. A disconnected client never keeps a place in line.
export function createQueue(env = process.env) {
  const concurrency = setting(env, 'PP_CONCURRENCY', 1, 1, 4);
  const capacity = setting(env, 'PP_QUEUE_SIZE', 8, 0, 32);
  const waitMs = setting(env, 'PP_QUEUE_TIMEOUT_MS', 30000, 1000, 120000);
  const running = new Set(),
    waiting = [];
  const stats = () => ({ active: running.size, waiting: waiting.length, concurrency, capacity, waitMs });
  let closed = false;

  function pump() {
    while (!closed && waiting.length && running.size < concurrency) {
      const job = waiting.shift();
      job.detach();
      running.add(job);
      job.resolve();
    }
  }

  async function run(controller, owner, work) {
    const { signal } = controller;
    signal.throwIfAborted();
    if (closed) throw fail(503, 'PromptPort is shutting down.', 5);
    if (running.size >= concurrency && waiting.length >= capacity)
      throw fail(429, 'The request queue is full. Try again shortly.', 3);

    const job = { controller, owner };
    await new Promise((resolve, reject) => {
      const abort = () => {
        job.detach();
        waiting.splice(waiting.indexOf(job), 1);
        reject(signal.reason);
      };
      const timer = setTimeout(
        () => controller.abort(fail(429, 'The request expired in the queue. Try again shortly.', 3)),
        waitMs
      );
      job.detach = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      };
      signal.addEventListener('abort', abort, { once: true });
      job.resolve = resolve;
      waiting.push(job);
      pump();
    });
    try {
      signal.throwIfAborted();
      return await work(signal);
    } finally {
      running.delete(job);
      pump();
    }
  }
  function cancel(match, reason) {
    for (const job of [...waiting, ...running]) if (match(job.owner)) job.controller.abort(reason);
  }
  function close() {
    closed = true;
    cancel(() => true, fail(503, 'PromptPort is shutting down.', 5));
  }
  const uses = (profile) => [...running, ...waiting].some((job) => job.owner.profile === profile);
  return { run, stats, cancel, close, uses };
}
