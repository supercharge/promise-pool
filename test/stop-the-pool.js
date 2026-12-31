'use strict'

const { test } = require('uvu')
const { expect } = require('expect')
const { PromisePool } = require('../dist')

const pause = timeout => new Promise(resolve => setTimeout(resolve, timeout))

test('stops the pool from .process', async () => {
  const timeouts = [10, 20, 30, 40, 50]

  const { results } = await PromisePool
    .for(timeouts)
    .process(async (timeout, _, pool) => {
      if (timeout > 30) {
        return pool.stop()
      }

      await pause(timeout)
      return timeout
    })

  expect(results).toEqual([10, 20, 30])
})

test('stops the pool from .process without returning pool.stop', async () => {
  const timeouts = [10, 20, 30, 40, 50]

  const { results } = await PromisePool
    .for(timeouts)
    .process(async (timeout, _, pool) => {
      if (timeout === 30) {
        pool.stop()
      }

      await pause(timeout)
      return timeout
    })

  expect(results).toEqual([10, 20])
})

test('stops the pool from sync .handleError', async () => {
  const timeouts = [10, 20, 30, 40, 50]

  const { results } = await PromisePool
    .withConcurrency(2)
    .for(timeouts)
    .withConcurrency(2)
    .handleError((_, __, pool) => {
      return pool.stop()
    })
    .process(async timeout => {
      if (timeout > 30) {
        throw new Error('stop the pool')
      }

      await pause(timeout)
      return timeout
    })

  expect(results).toEqual([10, 20, 30])
})

test('stops the pool from async error handler', async () => {
  const timeouts = [10, 20, 30, 40, 50]

  const { results } = await PromisePool
    .for(timeouts)
    .withConcurrency(2)
    .handleError(async (_, __, pool) => {
      pool.stop()
    })
    .process(async (timeout) => {
      if (timeout < 30) {
        throw new Error('stop the pool')
      }

      await pause(timeout)
      return timeout
    })

  expect(results).toEqual([])
})

test('stops on time with async error handler', async () => {
  const timeouts = [50, 40, 30, 20, 10]

  const { results } = await PromisePool
    .for(timeouts)
    .withConcurrency(2)
    .useCorrespondingResults()
    .handleError(async (_, __, pool) => {
      pool.stop()
    })
    .process(async (timeout) => {
      if (timeout === 30) {
        throw new Error('stop the pool')
      }

      await pause(timeout)
      return timeout
    })

  expect(results).toEqual([
    50,
    40,
    PromisePool.failed,
    PromisePool.notRun,
    PromisePool.notRun
  ])
})

test('stops on time with timed stop call', async () => {
  const timeouts = [100, 200, 300]
  let processedSecond = false

  const { results } = await PromisePool
    .withConcurrency(1)
    .for(timeouts)
    .process(async (timeout, _, pool) => {
      // simulate user stopping pool after 50ms
      pause(50).then(() => pool.stop()).catch(() => {})

      if (timeout === 200) {
        processedSecond = true
      }
      // simulate load
      await pause(timeout)
      return timeout
    })

  // should only have finished the current task
  expect(results).toEqual([100])

  // should not have started the second task
  expect(processedSecond).toEqual(false)
})

for (const hook of ['onTaskStarted', 'onTaskFinished']) {
  test(`stops the pool from ${hook} and waits for active tasks`, async () => {
    const completed = []

    const { results, errors } = await PromisePool
      .for([1, 2, 3])
      .withConcurrency(2)
      .useCorrespondingResults()
      [hook]((item, pool) => {
        if (item === 2) pool.stop()
      })
      .process(async item => {
        await pause(item === 1 ? 20 : 10)
        completed.push(item)
        return item
      })

    expect(completed.sort()).toEqual([1, 2])
    expect(results).toEqual([1, 2, PromisePool.notRun])
    expect(errors).toEqual([])
  })

  test(`propagates ordinary errors from ${hook}`, async () => {
    const failure = new Error('progress callback failed')

    const processing = PromisePool
      .for([1])
      .withConcurrency(1)
      [hook](() => { throw failure })
      .process(item => item)

    await expect(processing).rejects.toBe(failure)
  })
}

test('closes an async iterator without pulling another item after stop', async () => {
  let closed = false

  async function * items () {
    try {
      yield 1
      throw new Error('unexpected pull after stop')
    } finally {
      closed = true
    }
  }

  const { results, errors } = await PromisePool
    .for(items())
    .withConcurrency(1)
    .onTaskFinished((_, pool) => pool.stop())
    .process(item => item)

  expect(closed).toBe(true)
  expect(results).toEqual([1])
  expect(errors).toEqual([])
})

test.run()
