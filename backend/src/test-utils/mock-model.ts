/**
 * Giả lập Query của Mongoose: mọi hàm chain (sort, limit, populate...) trả lại chính nó,
 * `await` sẽ nhận `result`.
 */
export function mockQuery<T>(result: T) {
  const q: Record<string, unknown> = {};
  for (const m of ['sort', 'skip', 'limit', 'select', 'populate', 'lean', 'exec']) {
    q[m] = jest.fn(() => q);
  }
  q.then = (resolve: (v: T) => unknown, reject?: (e: unknown) => unknown) =>
    Promise.resolve(result).then(resolve, reject);
  return q as unknown as Promise<T> & Record<string, jest.Mock>;
}

export const oid = (n: number) => n.toString(16).padStart(24, '0');
