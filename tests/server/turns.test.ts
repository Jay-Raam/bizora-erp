import { expect, it } from "vitest"
import { takingTurns } from "@/server/graphql/turns"

/** Work that goes on until the test ends it. */
function openWork() {
  let finish!: (fails?: boolean) => void
  const done = new Promise<void>((resolve, reject) => {
    finish = (fails) => (fails ? reject(new Error("It failed")) : resolve())
  })
  return { done, finish }
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

it("lets only two heavy reports run at once, in the order they came", async () => {
  const jobs = Array.from({ length: 4 }, openWork)
  const started: number[] = []
  const results = jobs.map((job, index) =>
    takingTurns(async () => {
      started.push(index)
      await job.done
      return index
    }).catch((error: Error) => error.message)
  )
  await settle()
  expect(started).toEqual([0, 1])
  // Also one that fails makes room for the next.
  jobs[1].finish(true)
  await settle()
  expect(started).toEqual([0, 1, 2])
  for (const job of [jobs[0], jobs[2], jobs[3]]) job.finish()
  expect(await Promise.all(results)).toEqual([0, "It failed", 2, 3])
  expect(await takingTurns(async () => "free again")).toBe("free again")
})

it("sends people away when too many wait, so that nobody waits for minutes", async () => {
  const job = openWork()
  const all = Array.from({ length: 32 }, () => takingTurns(() => job.done))
  await expect(takingTurns(() => job.done)).rejects.toThrow(/Try again in a moment/)
  job.finish()
  await Promise.all(all)
})
